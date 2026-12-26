#!/usr/bin/env node
/**
 * Static project verification:
 *  - package.json / package-lock.json consistency and pinned dependencies
 *  - every source file parses (node --check)
 *  - every import resolves to a real file or installed package
 *  - .env.example documents every required variable
 *  - render.yaml matches package.json scripts
 *  - command registry loads with valid metadata and all required commands
 *
 * Exit code 1 means the project is not deliverable.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const errors = [];
const warnings = [];

function readJson(path) {
    return JSON.parse(readFileSync(join(root, path), 'utf8'));
}

function walk(directory) {
    const results = [];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const full = join(directory, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules') continue;
            results.push(...walk(full));
        } else if (entry.isFile()) {
            results.push(full);
        }
    }
    return results;
}

// ---------------------------------------------------------------------------
// package.json / lockfile
// ---------------------------------------------------------------------------
const pkg = readJson('package.json');
if (pkg.type !== 'module') errors.push('package.json must declare "type": "module"');
if (!/^>=22/.test(pkg.engines?.node ?? '')) errors.push('engines.node must be >=22');
if (!pkg.scripts?.start) errors.push('package.json is missing the start script');
if (!pkg.scripts?.test) errors.push('package.json is missing the test script');

if (!existsSync(join(root, 'package-lock.json'))) {
    errors.push('package-lock.json is missing (run npm install)');
} else {
    const lock = readJson('package-lock.json');
    const lockRoot = lock.packages?.['']?.dependencies ?? {};
    for (const [name, version] of Object.entries(pkg.dependencies ?? {})) {
        if (lockRoot[name] !== version) {
            errors.push(`package-lock.json is out of sync for ${name}: ${lockRoot[name]} != ${version}`);
        }
        if (!existsSync(join(root, 'node_modules', name))) {
            errors.push(`node_modules/${name} is not installed`);
        }
    }
    for (const [name, version] of Object.entries(lockRoot)) {
        if (!(name in (pkg.dependencies ?? {}))) {
            warnings.push(`package-lock.json lists ${name} but package.json does not declare it`);
        }
    }
}

// ---------------------------------------------------------------------------
// Environment example
// ---------------------------------------------------------------------------
const envExample = readFileSync(join(root, '.env.example'), 'utf8');
const requiredEnv = [
    'NODE_ENV',
    'DATABASE_URL',
    'DATABASE_SSL',
    'APP_NAME',
    'LOG_LEVEL',
    'ADMIN_TOKEN',
    'AUTH_ENCRYPTION_KEY',
    'MAX_ACTIVE_SESSIONS',
    'AUTO_START_SESSIONS',
    'MESSAGE_DEDUPE_TTL_SECONDS',
    'MEDIA_MAX_AGE_DAYS',
    'LOG_RETENTION_DAYS',
    'BACKUP_RETENTION_COUNT',
    'CLEANUP_INTERVAL_HOURS',
    'MAX_MESSAGE_LENGTH',
    'STORAGE_DIR'
];
for (const key of requiredEnv) {
    if (!new RegExp(`^${key}=`, 'm').test(envExample)) errors.push(`.env.example is missing ${key}`);
}
if (existsSync(join(root, '.env'))) {
    warnings.push('.env exists locally; ensure it is never committed (see .gitignore)');
}

// ---------------------------------------------------------------------------
// Render configuration
// ---------------------------------------------------------------------------
const render = readFileSync(join(root, 'render.yaml'), 'utf8');
if (!render.includes('npm ci')) errors.push('render.yaml buildCommand must run npm ci');
if (!render.includes('npm start')) errors.push('render.yaml startCommand must run npm start');
if (!/type:\s*worker/.test(render)) errors.push('render.yaml must define a worker service');
if (!/numInstances:\s*1/.test(render)) errors.push('render.yaml must set numInstances: 1 to avoid duplicate session ownership');
if (!/mountPath:\s*\/var\/data/.test(render)) errors.push('render.yaml must mount the persistent disk at /var/data');
if (!/value:\s*\/var\/data/.test(render)) errors.push('STORAGE_DIR must point at the persistent disk');

// ---------------------------------------------------------------------------
// Syntax and import resolution
// ---------------------------------------------------------------------------
const sourceFiles = [...walk(join(root, 'src')), ...walk(join(root, 'scripts'))].filter(
    (file) => extname(file) === '.js' || extname(file) === '.mjs'
);
const importPattern = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const urlPattern = /new URL\(\s*['"](\.[^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g;

/** Remove comments while preserving strings, so JSDoc {@link import(...)} is ignored. */
function stripComments(source) {
    let output = '';
    let index = 0;
    let quote = null;
    while (index < source.length) {
        const char = source[index];
        const next = source[index + 1];
        if (quote) {
            output += char;
            if (char === '\\') {
                output += next ?? '';
                index += 2;
                continue;
            }
            if (char === quote) quote = null;
            index += 1;
            continue;
        }
        if (char === '"' || char === "'" || char === '`') {
            quote = char;
            output += char;
            index += 1;
            continue;
        }
        if (char === '/' && next === '/') {
            while (index < source.length && source[index] !== '\n') index += 1;
            continue;
        }
        if (char === '/' && next === '*') {
            index += 2;
            while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index += 1;
            index += 2;
            continue;
        }
        output += char;
        index += 1;
    }
    return output;
}

for (const file of sourceFiles) {
    try {
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (error) {
        errors.push(`Syntax error in ${file}: ${String(error.stderr).split('\n')[0]}`);
        continue;
    }
    const content = stripComments(readFileSync(file, 'utf8'));
    const specifiers = [];
    for (const match of content.matchAll(importPattern)) {
        specifiers.push(match[1] ?? match[2]);
    }
    for (const match of content.matchAll(urlPattern)) {
        specifiers.push(match[1]);
    }
    for (const specifier of specifiers) {
        if (!specifier || specifier.includes('${')) continue;
        if (specifier.startsWith('.')) {
            const target = resolve(dirname(file), specifier);
            const candidates = [target, `${target}.js`, join(target, 'index.js')];
            if (!candidates.some((candidate) => existsSync(candidate))) {
                errors.push(`Unresolved import "${specifier}" in ${file}`);
            }
        } else if (specifier.startsWith('node:') || builtinModules.includes(specifier)) {
            // builtin
        } else if (existsSync(join(root, 'node_modules', specifier))) {
            // installed dependency
        } else {
            errors.push(`Undeclared or missing package "${specifier}" in ${file}`);
        }
    }
}

// ---------------------------------------------------------------------------
// Command registry
// ---------------------------------------------------------------------------
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://localhost:5432/trevix_check';
process.env.ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? 'check-only-admin-token-123456';
process.env.AUTH_ENCRYPTION_KEY = process.env.AUTH_ENCRYPTION_KEY ?? 'a'.repeat(64);
process.env.STORAGE_DIR = process.env.STORAGE_DIR ?? join(root, 'storage');

const requiredCommands = [
    'menu', 'help', 'ping', 'alive', 'runtime', 'profile', 'owner', 'info', 'botinfo', 'version',
    'register', 'unregister', 'rank', 'leaderboard', 'daily', 'balance',
    'groupinfo', 'tagall', 'hidetag', 'kick', 'add', 'promote', 'demote', 'mute', 'unmute',
    'welcome', 'goodbye', 'antilink', 'antispam', 'antibadword',
    'calc', 'translate', 'shortlink', 'weather', 'define', 'time', 'qr', 'sticker', 'toimage',
    'restart', 'shutdown', 'sessions', 'sessioninfo', 'maintenance', 'broadcast', 'setprefix',
    'block', 'unblock', 'setowner', 'stats'
];

const { createCommandRegistry } = await import(pathToFileURL(join(root, 'src/commands/registry.js')).href);
const silentLogger = { debug() {}, info() {}, warn() {}, error() {}, fatal() {} };
const registry = await createCommandRegistry({ logger: silentLogger });
for (const failure of registry.errors) {
    errors.push(`Command module failed: ${failure.file}: ${failure.error}`);
}
for (const name of requiredCommands) {
    if (!registry.has(name)) errors.push(`Required command is missing: ${name}`);
}
if (registry.commands.size !== requiredCommands.length) {
    warnings.push(
        `Registry contains ${registry.commands.size} commands; ${requiredCommands.length} required names are present`
    );
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
for (const warning of warnings) {
    // eslint-disable-next-line no-console
    console.warn(`WARN  ${warning}`);
}
if (errors.length > 0) {
    for (const error of errors) {
        // eslint-disable-next-line no-console
        console.error(`ERROR ${error}`);
    }
    // eslint-disable-next-line no-console
    console.error(`\n${errors.length} problem(s) found.`);
    process.exit(1);
}

// eslint-disable-next-line no-console
console.log(
    `OK  ${sourceFiles.length} files parsed, ${registry.commands.size} commands registered, dependencies and deployment config verified.`
);
