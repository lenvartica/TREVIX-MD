import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const cli = join(projectRoot, 'src', 'cli', 'index.js');

function run(args, env, cwd) {
    return spawnSync(process.execPath, [cli, ...args], {
        cwd,
        env,
        encoding: 'utf8',
        timeout: 30_000
    });
}

test('CLI refuses to run without ADMIN_TOKEN', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'trevix-cli-'));
    try {
        const env = { ...process.env };
        delete env.DATABASE_URL;
        delete env.ADMIN_TOKEN;
        delete env.AUTH_ENCRYPTION_KEY;
        const result = run(['session:list'], env, dir);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /ADMIN_TOKEN is required/);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('CLI lists sessions and reports health', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'trevix-cli-'));
    const env = { ...process.env, STORAGE_DIR: join(dir, 'storage') };
    try {
        const list = run(['session:list'], env, dir);
        assert.equal(list.status, 0, list.stderr);
        assert.match(list.stdout, /\(no rows\)/);

        const health = run(['health'], env, dir);
        assert.equal(health.status, 0, health.stderr);
        assert.match(health.stdout, /"ok": true/);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('CLI requires explicit confirmation before deleting a session', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'trevix-cli-'));
    const env = { ...process.env, STORAGE_DIR: join(dir, 'storage') };
    try {
        const result = run(['session:remove', '--id=anything'], env, dir);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /without confirmation/);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('CLI rejects invalid session identifiers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'trevix-cli-'));
    const env = { ...process.env, STORAGE_DIR: join(dir, 'storage') };
    try {
        const result = run(['session:add', '--id=not valid'], env, dir);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /Invalid session id/);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
