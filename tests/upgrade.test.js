import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

process.env.VCF_ADD_DELAY_MS = '0';
const require = createRequire(import.meta.url);
const baileys = require('@whiskeysockets/baileys');
const { createBot } = require('../engine/lib/bot.js');
const commands = require('../engine/commands');

const GROUP = '1203@g.us';
const ME = '254700000000';
const log = { info() {}, warn: (...a) => process.env.DBG && console.log(a), error: (...a) => process.env.DBG && console.log(a), debug() {}, child() { return this; } };

function harness() {
    const data = new Map();
    const store = {
        get: (s, k, d) => (data.has(k) ? data.get(k) : d),
        set: (s, k, v) => (data.set(k, v), v),
        del: (s, k) => data.delete(k),
        keys: () => [...data.keys()],
        update: (s, k, d, fn) => {
            const v = data.has(k) ? data.get(k) : d;
            const out = fn(v) ?? v;
            data.set(k, out);
            return out;
        }
    };
    store.set(null, 'vars', { CHANNEL_JID: '1@newsletter' });
    const sent = [];
    const calls = [];
    let n = 0;
    const listeners = {};
    const socket = {
        user: { id: `${ME}@s.whatsapp.net` },
        ev: { on: (name, fn) => (listeners[name] ||= []).push(fn) },
        sendMessage: async (jid, content) => (sent.push({ jid, content }), { key: { id: `out${(n += 1)}` } }),
        sendPresenceUpdate: async () => {},
        groupMetadata: async () => ({
            subject: 'Friends',
            participants: [
                { id: `${ME}@s.whatsapp.net`, admin: 'admin' },
                { id: '111@lid', phoneNumber: '254711111111@s.whatsapp.net' },
                { id: '222@lid' }
            ]
        }),
        groupParticipantsUpdate: async (jid, list, action) => (calls.push([action, list]), list.map((j) => ({ jid: j, status: '200' }))),
        groupRequestParticipantsList: async () => Array.from({ length: 60 }, (_, i) => ({ jid: `2547${i}@s.whatsapp.net` })),
        groupRequestParticipantsUpdate: async (jid, list, action) => calls.push([action, list])
    };
    const bot = createBot({ baileys, store, logger: log });
    const entry = { sessionId: 's1', phone: ME, socket, rt: bot.newRuntime() };
    bot.attach(entry);
    const emit = async (message) => {
        const from = sent.length;
        await listeners['messages.upsert'][0]({
            type: 'notify',
            messages: [{ key: { remoteJid: GROUP, id: `in${(n += 1)}`, fromMe: true }, message, messageTimestamp: Math.floor(Date.now() / 1000) }]
        });
        return sent.slice(from).map((s) => s.content);
    };
    const say = (text, quoted) => emit(quoted ? { extendedTextMessage: { text, contextInfo: { stanzaId: 'q', participant: `${ME}@s.whatsapp.net`, quotedMessage: quoted } } } : { conversation: text });
    const tap = (id) => emit({ interactiveResponseMessage: { nativeFlowResponseMessage: { name: 'quick_reply', paramsJson: JSON.stringify({ id }) } } });
    return { say, tap, emit, calls, store };
}

const json = (out) => JSON.stringify(out, (k, v) => (v?.type === 'Buffer' ? '<bin>' : v));
const ids = (out) =>
    out.flatMap((c) => (c.interactive?.nativeFlow.buttons ?? []).flatMap((b) => {
        const p = JSON.parse(b.buttonParamsJson);
        return p.sections ? p.sections.flatMap((s) => s.rows.map((r) => r.id)) : p.id ? [p.id] : [];
    }));

test('every button id leads to a command that answers', async () => {
    const h = harness();
    const queue = ['cmd:ping', 'cmd:menu', 'cmd:menu toggles', 'cmd:botsettings', 'cmd:fork'];
    const done = new Set();
    while (queue.length) {
        const id = queue.shift();
        // Prefix and mode are changed separately below; flipping buttons off would hide the rest.
        if (done.has(id) || /setprefix|mode |setvar|toggle /.test(id)) continue;
        done.add(id);
        assert.ok(commands.registry.has(id.slice(4).split(' ')[0]), `unknown command in ${id}`);
        const out = await h.tap(id);
        assert.ok(out.length, `${id} did not reply`);
        assert.doesNotMatch(json(out), /Command failed|went wrong/i, id);
        queue.push(...ids(out));
    }
    assert.ok(done.size > 10);
});

test('switch buttons change settings, and ping has thumbnail, card and buttons', async () => {
    const h = harness();
    const ping = (await h.say('.ping')).find((c) => c.interactive);
    assert.ok(ping.interactive.header.image);
    assert.deepEqual(ids([ping]), ['cmd:menu', 'cmd:ping', 'cmd:menu toggles', 'cmd:fork']);
    await h.tap('cmd:setvar THUMBNAIL:off');
    assert.equal((await h.say('.ping')).find((c) => c.interactive).interactive.header, undefined);
    await h.tap('cmd:mode private');
    assert.equal(h.store.get(null, 'vars').MODE, 'private');
    await h.emit({ listResponseMessage: { singleSelectReply: { selectedRowId: 'cmd:mode public' } } });
    assert.equal(h.store.get(null, 'vars').MODE, 'public');
});

test('prefix can be removed and restored', async () => {
    const h = harness();
    await h.tap('cmd:setprefix none');
    assert.ok((await h.say('ping')).length);
    assert.ok((await h.say('.ping')).length);
    assert.equal((await h.say('hello there')).length, 0);
    assert.ok((await h.tap('cmd:menu')).length);
    await h.say('setprefix !!');
    assert.equal(h.store.get(null, 'vars').PREFIX, '!!');
    assert.ok((await h.say('!!ping')).length);
    assert.equal((await h.say('ping')).length, 0);
});

test('vcf export, add from vcf, approve all, reject all, copy', async () => {
    const h = harness();
    const exported = await h.say('.vcf');
    const doc = exported.find((c) => c.document);
    assert.ok(doc, json(exported));
    assert.equal(doc.fileName, 'Friends.vcf');
    assert.match(doc.document.toString(), /\+254711111111/);
    const vcard = 'BEGIN:VCARD\nTEL;waid=254722222222:+254 722 222222\nEND:VCARD\nBEGIN:VCARD\nTEL:0712345678\nEND:VCARD\nBEGIN:VCARD\nitem1.TEL:+254 711 111111\nEND:VCARD';
    const out = json(await h.say('.addvcf', { contactMessage: { vcard } }));
    assert.match(out, /Added: 1/);
    assert.deepEqual(h.calls.pop(), ['add', ['254722222222@s.whatsapp.net']]);
    await h.say('.add', { contactMessage: { vcard } });
    assert.equal(h.calls.pop()[0], 'add');
    await h.say('.approveall');
    assert.deepEqual(h.calls.splice(0).map(([a, l]) => [a, l.length]), [['approve', 50], ['approve', 10]]);
    await h.say('.rejectall');
    assert.equal(h.calls.pop()[0], 'reject');
    assert.match(json(await h.say('.copy <h1>Hi</h1>')), /cta_copy/);
});
