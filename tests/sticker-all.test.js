import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const commands = require('../engine/commands/index.js');
const hosting = require('../engine/lib/hosting.js');

test('collect-all warns a group before saving, and respects opt out', async () => {
    const data = { stickerAll: true };
    const replies = [];
    let saved = 0;
    hosting.repo = { addSticker: async () => (saved++, false) };
    const e = {
        isGroup: true,
        chat: 'g@g.us',
        prefix: '.',
        msg: { key: {}, message: { stickerMessage: {} } },
        unwrap: (m) => m,
        get: (key, fallback) => data[key] ?? fallback,
        set: (key, value) => (data[key] = value),
        reply: async (text) => replies.push(text),
        download: async () => Buffer.from('x'),
        logger: { warn() {} }
    };
    const hook = commands.hooks.find((h) => h.name === 'stickerCollect');
    await hook.run(e);
    assert.equal(replies.length, 1);
    assert.equal(saved, 0);
    await hook.run(e);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(saved, 1);
    data.stickerGroups = [];
    data.stickerOff = ['g@g.us'];
    await hook.run(e);
    assert.equal(saved, 1);
});
