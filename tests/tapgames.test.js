import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const commands = require('../engine/commands/index.js');

test('a reaction edits the same board message', async () => {
    const sent = [];
    const api = {
        chat: '254700000001@s.whatsapp.net',
        rt: { sent: new Set() },
        msg: { key: { fromMe: false, remoteJid: '254700000001@s.whatsapp.net' } },
        jidUser: (jid) => jid.split('@')[0],
        sock: { sendMessage: async (jid, content) => (sent.push(content), { key: { id: `m${sent.length}` } }) }
    };
    await commands.registry.get('tap').run(api);
    const { run } = commands.events.find((event) => event.name === 'messages.reaction' && event.run.name === 'onReaction');
    const key = { id: 'm1', remoteJid: api.chat, fromMe: true };
    const react = (text) => run(api, [{ key, reaction: { text, key: api.msg.key } }]);
    await react('😂');
    await react('👍');
    await react('');
    assert.ok(sent.length >= 2);
    assert.match(sent[1].text, /2048/);
    assert.equal(sent[1].edit, key);
});

test('every game survives random taps', () => {
    const { _test } = require('../engine/commands/tapgames.js');
    const emojis = ['👍', '😢', '😮', '😂', '❤️', '🙏', '5️⃣'];
    for (const menu of ['👍', '❤️', '😂', '😮', '😢', '🙏']) {
        const session = { owner: 'a' };
        for (let i = 0; i < 2000; i++) {
            _test.tap(session, i === 0 || !session.game ? menu : emojis[Math.floor(Math.random() * 7)], 'a');
            assert.ok(_test.render(session).length < 4000);
        }
    }
});
