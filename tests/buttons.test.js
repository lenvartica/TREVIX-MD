// Drives real messages and button taps through the engine.
import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as baileys from '@whiskeysockets/baileys';
import { silentLogger } from './helpers.js';

const require = createRequire(import.meta.url);
const U = require('../engine/lib/util.js');
const music = require('../engine/lib/music.js');
const { createBot } = require('../engine/lib/bot.js');
const { Store } = require('../engine/lib/store.js');

test('one frame, pictures, settings list, song buttons and the copy button', async () => {
    U.getJson = async () => { throw new Error('offline'); };
    U.ytSearch = async () => [{ id: 'a', title: 'Rema - Calm Down', channel: 'Rema', duration: '3:59', url: 'https://youtu.be/a', thumb: 'x' }];
    U.http = async () => Buffer.from('img');
    music.getAudio = async () => ({ buffer: Buffer.from('a'), ext: 'mp3', title: 't' });
    const sent = [], handlers = [];
    const socket = {
        user: { id: '254700000000:1@s.whatsapp.net' },
        ev: { on: (name, handler) => name === 'messages.upsert' && handlers.push(handler), off() {} },
        sendMessage: async (jid, content, options) => { content.options = options; sent.push(content); return { key: { id: `S${sent.length}`, remoteJid: jid } }; }
    };
    const bot = createBot({ baileys, store: new Store(async () => [], silentLogger), logger: silentLogger, pairNumber: async () => ({ code: 'ABCD1234', done: Promise.resolve() }) });
    const entry = { sessionId: 's', phone: '254700000000', socket, rt: bot.newRuntime(), connected: true };
    bot.attach(entry);
    let id = 0;
    const deliver = async (message) => {
        sent.length = 0;
        const msg = { key: { remoteJid: '254700000000@s.whatsapp.net', fromMe: true, id: `M${++id}` }, message, messageTimestamp: Math.floor(Date.now() / 1000) };
        for (const handler of handlers) await handler({ type: 'notify', messages: [msg] });
        return sent.filter((c) => c.interactive).map((c) => c.interactive);
    };
    const say = (text) => deliver({ conversation: text });
    const tap = (buttonId) => deliver({ interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: buttonId }) } } });
    const list = (card) => JSON.parse(card.nativeFlow.buttons[0].buttonParamsJson).sections.flatMap((s) => s.rows);

    const [repo] = await say('.repo');
    assert.equal(repo.body.match(/┏❒/g).length, 1);
    assert.equal(repo.header?.image, undefined, 'no full-size picture');
    assert.equal(sent.at(-1).options.quoted.message.locationMessage.name.length > 0, true, 'channel card on buttons');

    // The card is on every kind of reply, comes from the bot's own number, and is never a link thumbnail.
    for (const command of ['.ping', '.menu', '.owner', '.support', '.version']) {
        await say(command);
        for (const content of sent.filter((c) => !c.react)) {
            assert.equal(content.options?.quoted?.key.participant, '254700000000@s.whatsapp.net', command);
            assert.equal(content.contextInfo?.externalAdReply, undefined, command);
        }
        assert.ok(sent.filter((c) => c.react).every((c) => !c.options?.quoted), 'reactions are left alone');
    }

    for (const command of ['.ping', '.alive', '.help']) {
        const cards = await say(command);
        assert.equal(cards.length, 1, command);
        assert.ok(cards[0].nativeFlow.buttons.some((b) => b.buttonParamsJson.includes('cmd:menu toggles')), `${command} has Settings`);
    }

    const [menu] = await say('.menu');
    assert.equal(list(menu)[0].id, 'cmd:menu toggles');
    const [settings] = await tap('cmd:menu toggles');
    const row = list(settings).find((r) => r.id === 'cmd:toggle autoreadmessages');
    assert.match(row.title, /❌/);
    const [after] = await tap(row.id);
    assert.match(list(after).find((r) => r.id === row.id).title, /✅/, 'the switch flipped');

    const [song] = await say('.play calm down');
    const choice = JSON.parse(song.nativeFlow.buttons[0].buttonParamsJson);
    await tap(choice.id);
    assert.ok(sent.some((c) => c.audio), 'tapping Audio sends the song');

    const [pair] = await say('.pair 254711111111');
    assert.deepEqual(JSON.parse(pair.nativeFlow.buttons[0].buttonParamsJson).copy_code, 'ABCD1234');

    // Every tappable command id points at a real command.
    const commands = require('../engine/commands/index.js');
    for (const card of [repo, menu, settings]) {
        for (const match of JSON.stringify(card).matchAll(/cmd:([a-z0-9]+)/g)) assert.ok(commands.registry.get(match[1]), match[1]);
    }
});
