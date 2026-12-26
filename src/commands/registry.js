/**
 * Automatic command discovery and registration.
 *
 * Modules are discovered recursively from the command directories. A module
 * that fails to load or fails metadata validation is recorded and skipped; it
 * never prevents the rest of the registry (or the worker) from starting.
 */

import { readdir } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
const VALID_PERMISSIONS = new Set(['user', 'admin', 'owner']);
const VALID_CATEGORIES = new Set(['general', 'user', 'group', 'utility', 'media', 'owner']);

export const COMMAND_DIRECTORIES = [
    fileURLToPath(new URL('./general', import.meta.url)),
    fileURLToPath(new URL('./user', import.meta.url)),
    fileURLToPath(new URL('./group', import.meta.url)),
    fileURLToPath(new URL('./utility', import.meta.url)),
    fileURLToPath(new URL('./media', import.meta.url)),
    fileURLToPath(new URL('./owner', import.meta.url))
];

async function walk(directory) {
    const results = [];
    let entries = [];
    try {
        entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
        if (error?.code === 'ENOENT') return results;
        throw error;
    }
    for (const entry of entries) {
        const full = join(directory, entry.name);
        if (entry.isDirectory()) {
            results.push(...(await walk(full)));
        } else if (entry.isFile() && extname(entry.name) === '.js') {
            results.push(full);
        }
    }
    return results.sort();
}

export class CommandRegistry {
    constructor({ logger } = {}) {
        this.logger = logger;
        /** @type {Map<string, object>} */
        this.commands = new Map();
        /** @type {Map<string, string>} */
        this.aliases = new Map();
        /** @type {Array<{file: string, error: string}>} */
        this.errors = [];
        /** @type {Map<string, object>} */
        this.byCategory = new Map();
    }

    static async create(options) {
        const registry = new CommandRegistry(options);
        await registry.load(options?.directories ?? COMMAND_DIRECTORIES);
        return registry;
    }

    async load(directories = COMMAND_DIRECTORIES) {
        for (const directory of directories) {
            const files = await walk(directory);
            for (const file of files) {
                await this.loadFile(file);
            }
        }
        return this;
    }

    async loadFile(file) {
        try {
            const imported = await import(pathToFileURL(file).href);
            const command = imported.default ?? imported.command;
            this.register(command, file);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.errors.push({ file, error: message });
            this.logger?.error({ err: error, file }, 'Command module failed to load');
        }
    }

    validate(command, source = 'unknown') {
        if (!command || typeof command !== 'object') {
            throw new Error('Command module must export an object');
        }
        if (typeof command.name !== 'string' || !NAME_PATTERN.test(command.name)) {
            throw new Error(`Invalid command name "${command.name}" (lowercase letters, digits, dash; max 32)`);
        }
        if (typeof command.description !== 'string' || command.description.trim().length === 0) {
            throw new Error('Command description is required');
        }
        if (typeof command.handler !== 'function') {
            throw new Error('Command handler must be a function');
        }
        if (command.category && !VALID_CATEGORIES.has(command.category)) {
            throw new Error(`Invalid category "${command.category}"`);
        }
        if (command.permission && !VALID_PERMISSIONS.has(command.permission)) {
            throw new Error(`Invalid permission "${command.permission}"`);
        }
        if (command.aliases !== undefined && !Array.isArray(command.aliases)) {
            throw new Error('aliases must be an array');
        }
        if (command.cooldown !== undefined) {
            if (typeof command.cooldown !== 'number' || command.cooldown < 0 || !Number.isFinite(command.cooldown)) {
                throw new Error('cooldown must be a non-negative number of seconds');
            }
        }
        if (!command.category) command.category = 'general';
        if (!command.permission) command.permission = 'user';
        if (!command.aliases) command.aliases = [];
        if (!command.usage) command.usage = `.${command.name}`;
        if (!command.groupOnly) command.groupOnly = false;
        return { ...command, source };
    }

    register(command, source = 'unknown') {
        const normalized = this.validate(command, source);

        if (this.commands.has(normalized.name)) {
            const existing = this.commands.get(normalized.name);
            const message = `Duplicate command name "${normalized.name}" (${existing.source} vs ${source})`;
            this.errors.push({ file: source, error: message });
            this.logger?.warn({ command: normalized.name, source }, message);
            return false;
        }
        for (const alias of normalized.aliases) {
            if (this.aliases.has(alias) || this.commands.has(alias)) {
                const message = `Duplicate command alias "${alias}" (${source})`;
                this.errors.push({ file: source, error: message });
                this.logger?.warn({ alias, source }, message);
                return false;
            }
        }

        this.commands.set(normalized.name, normalized);
        for (const alias of normalized.aliases) {
            this.aliases.set(alias, normalized.name);
        }
        if (!this.byCategory.has(normalized.category)) this.byCategory.set(normalized.category, []);
        this.byCategory.get(normalized.category).push(normalized);
        this.logger?.debug(
            { command: normalized.name, category: normalized.category, aliases: normalized.aliases },
            'Command registered'
        );
        return true;
    }

    get(name) {
        const key = String(name ?? '').toLowerCase();
        if (this.commands.has(key)) return this.commands.get(key);
        const alias = this.aliases.get(key);
        return alias ? this.commands.get(alias) ?? null : null;
    }

    has(name) {
        return this.get(name) !== null;
    }

    list({ category = null, enabled = true } = {}) {
        const all = [...this.commands.values()];
        const filtered = category ? all.filter((command) => command.category === category) : all;
        return filtered.filter((command) => !enabled || command.enabled !== false).sort((a, b) => a.name.localeCompare(b.name));
    }

    categories() {
        return [...this.byCategory.keys()].sort();
    }

    stats() {
        return {
            commands: this.commands.size,
            aliases: this.aliases.size,
            categories: [...this.byCategory.entries()].map(([category, commands]) => ({
                category,
                count: commands.length
            })),
            errors: this.errors
        };
    }
}

export async function createCommandRegistry(options = {}) {
    return CommandRegistry.create({ logger: options.logger, directories: options.directories });
}

export const commandsDirectory = dirname(fileURLToPath(import.meta.url));
