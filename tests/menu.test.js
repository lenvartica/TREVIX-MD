import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const commands = require('../engine/commands/index.js');

const run = async (argv = [], data = {}) => {
    const sent = [];
    await commands.registry.get('menu').run({
        var: () => undefined, argv, name: 'Test', senderNum: '1', OWNER_NAME: 'Owner',
        tz: () => 'Africa/Nairobi', rt: { started: Date.now() }, msg: {},
        get: (key, fallback) => data[key] ?? fallback, adContext: () => ({}),
        send: async (content) => sent.push(content), reply: async (text) => sent.push({ text })
    });
    return sent;
};

test('menu is one 16:9 picture message listing every command', async () => {
    const sent = await run();
    assert.equal(sent.length, 1);
    const { width, height } = await sharp(sent[0].image).metadata();
    assert.deepEqual([width, height], [960, 540]);
    const names = new Set([...commands.registry.values()].filter((c) => c.cat).map((c) => c.name));
    const lines = new Set(sent[0].caption.split('\n'));
    assert.deepEqual([...names].filter((name) => !lines.has(`│ ◈ .${name}`)), []);
});

test('disabled commands stay out and sections still open', async () => {
    const [full] = await run([], { disabled: ['restart'] });
    assert.ok(!full.caption.split('\n').includes('│ ◈ .restart'));
    for (const argv of [['list'], ['new'], ['cats'], ['1']]) assert.ok((await run(argv, {})).length === 1);
});
