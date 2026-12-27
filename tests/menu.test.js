import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const commands = require('../engine/commands/index.js');

test('menu is one text message listing every command', async () => {
    const sent = [];
    await commands.registry.get('menu').run({
        var: () => undefined, argv: [], name: 'Test', senderNum: '1', OWNER_NAME: 'Owner',
        tz: () => 'Africa/Nairobi', rt: { started: Date.now() }, msg: {},
        get: (key, fallback) => fallback, send: async (content) => sent.push(content)
    });
    assert.equal(sent.length, 1);
    const lines = new Set(sent[0].text.split('\n'));
    const names = new Set([...commands.registry.values()].filter((c) => c.cat).map((c) => c.name));
    assert.deepEqual([...names].filter((name) => !lines.has(`│ ◈ .${name}`)), []);
});
