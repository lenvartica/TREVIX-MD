import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CommandRegistry } from '../src/commands/registry.js';
import { parseCommand } from '../src/commands/parser.js';
import { checkPermission } from '../src/commands/permissions.js';
import { CooldownManager, RateLimiter } from '../src/commands/cooldown.js';
import { PermissionError } from '../src/utils/errors.js';
import { silentLogger } from './helpers.js';

test('parser detects prefix, name and quoted arguments', () => {
    const parsed = parseCommand({ text: '.calc 2 + "3 4"', prefixes: ['.'] });
    assert.equal(parsed.name, 'calc');
    assert.deepEqual(parsed.args, ['2', '+', '3 4']);
    assert.equal(parsed.rawArgs, '2 + "3 4"');
    assert.equal(parseCommand({ text: 'hello', prefixes: ['.'] }), null);
    assert.equal(parseCommand({ text: '.', prefixes: ['.'] }), null);
    assert.equal(parseCommand({ text: '.ping', prefixes: ['!'] }), null);
});

test('parser supports multi-character prefixes and bot mentions', () => {
    const parsed = parseCommand({ text: '!!ping now', prefixes: ['!', '!!'] });
    assert.equal(parsed.name, 'ping');
    const mentioned = parseCommand({
        text: '@254700000000 .ping',
        prefixes: ['.'],
        botJid: '254700000000@s.whatsapp.net'
    });
    assert.equal(mentioned.name, 'ping');
});

test('registry discovers valid modules and isolates failures', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'trevix-cmds-'));
    try {
        await writeFile(
            join(dir, 'a-valid.js'),
            `export default { name: 'validcmd', description: 'Valid command', category: 'general', handler() {} };`
        );
        await writeFile(
            join(dir, 'duplicate.js'),
            `export default { name: 'validcmd', description: 'Duplicate', handler() {} };`
        );
        await writeFile(
            join(dir, 'invalid.js'),
            `export default { name: 'Bad Name', description: 'Invalid', handler() {} };`
        );
        await writeFile(join(dir, 'broken.js'), `throw new Error('module boom');`);
        await writeFile(
            join(dir, 'aliasy.js'),
            `export default { name: 'aliasy', aliases: ['validcmd'], description: 'Alias conflict', handler() {} };`
        );

        const registry = await CommandRegistry.create({ logger: silentLogger, directories: [dir] });
        assert.ok(registry.has('validcmd'));
        assert.equal(registry.get('validcmd').description, 'Valid command');
        assert.equal(registry.commands.size, 1);
        assert.ok(registry.errors.length >= 3);
        assert.equal(registry.errors.some((error) => /Duplicate command name/.test(error.error)), true);
        assert.equal(registry.errors.some((error) => /Invalid command name/.test(error.error)), true);
        assert.equal(registry.errors.some((error) => /module boom/.test(error.error)), true);
        assert.equal(registry.errors.some((error) => /Duplicate command alias/.test(error.error)), true);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('permission checks enforce owner and group-admin levels', async () => {
    const owner = {
        isGroup: false,
        isOwner: async () => true,
        isGroupAdmin: async () => false
    };
    const user = {
        isGroup: false,
        isOwner: async () => false,
        isGroupAdmin: async () => false
    };
    const groupAdmin = {
        isGroup: true,
        isOwner: async () => false,
        isGroupAdmin: async () => true
    };

    assert.equal(await checkPermission({ permission: 'user' }, user), true);
    assert.equal(await checkPermission({ permission: 'owner' }, owner), true);
    await assert.rejects(() => checkPermission({ permission: 'owner' }, user), PermissionError);
    await assert.rejects(() => checkPermission({ permission: 'admin' }, user), /inside a group/);
    assert.equal(await checkPermission({ permission: 'admin' }, groupAdmin), true);
});

test('cooldown manager enforces per-user windows', () => {
    let now = 0;
    const cooldowns = new CooldownManager({ defaultCooldownSeconds: 2, clock: () => now });
    const input = { sessionId: 's', commandName: 'ping', senderJid: 'u' };
    assert.equal(cooldowns.consume(input).allowed, true);
    now = 1_000;
    const blocked = cooldowns.consume(input);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remainingMs, 1_000);
    now = 2_000;
    assert.equal(cooldowns.consume(input).allowed, true);
    cooldowns.clear();
    assert.equal(cooldowns.consume(input).allowed, true);
});

test('rate limiter uses a sliding window', () => {
    let now = 0;
    const limiter = new RateLimiter({ max: 2, windowMs: 1_000, clock: () => now });
    assert.equal(limiter.consume('user').allowed, true);
    assert.equal(limiter.consume('user').allowed, true);
    const blocked = limiter.consume('user');
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remainingMs, 1_000);
    now = 1_001;
    assert.equal(limiter.consume('user').allowed, true);
});
