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
        ref: (s, k, d) => (data.has(k) ? data.get(k) : (data.set(k, d), d)),
        touch() {},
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
        createCallLink: async () => 'tok',
        rejectCall: async (id) => calls.push(['reject-call', id]),
        profilePictureUrl: async () => null,
        groupSettingUpdate: async () => {},
        groupParticipantsUpdate: async (jid, list, action) => (calls.push([action, list]), list.map((j) => ({ jid: j, status: '200' }))),
        groupRequestParticipantsList: async () => Array.from({ length: 60 }, (_, i) => ({ jid: `2547${i}@s.whatsapp.net` })),
        groupRequestParticipantsUpdate: async (jid, list, action) => calls.push([action, list])
    };
    const bot = createBot({ baileys, store, logger: log });
    const entry = { sessionId: 's1', phone: ME, socket, rt: bot.newRuntime() };
    bot.attach(entry);
    const emit = async (message, from_ = {}) => {
        const from = sent.length;
        await listeners['messages.upsert'][0]({
            type: 'notify',
            messages: [{ key: { remoteJid: GROUP, id: `in${(n += 1)}`, fromMe: true, ...from_ }, message, messageTimestamp: Math.floor(Date.now() / 1000) }]
        });
        return sent.slice(from).map((s) => s.content);
    };
    const say = (text, quoted) => emit(quoted ? { extendedTextMessage: { text, contextInfo: { stanzaId: 'q', participant: `${ME}@s.whatsapp.net`, quotedMessage: quoted } } } : { conversation: text });
    const tap = (id) => emit({ interactiveResponseMessage: { nativeFlowResponseMessage: { name: 'quick_reply', paramsJson: JSON.stringify({ id }) } } });
    const event = async (name, data) => {
        const from = sent.length;
        for (const fn of listeners[name] || []) await fn(data);
        return sent.slice(from).map((s) => s.content);
    };
    return { say, tap, emit, event, calls, store };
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

test('slow mode, daily hours, activity tags, thumbnail and group panel', async () => {
    const h = harness();
    const [panel] = (await h.say('.gpanel')).filter((c) => c.interactive);
    for (const id of ids([panel])) assert.ok(commands.registry.has(id.slice(4).split(' ')[0]), id);

    await h.say('.slowmode 30');
    const other = (text) => h.emit({ conversation: text }, { participant: '254711111111@s.whatsapp.net', fromMe: false });
    await other('one');
    const second = await other('two');
    assert.ok(second.some((c) => c.delete), 'second message is deleted');

    assert.match(json(await h.say('.tagactive')), /@111/);
    assert.match(json(await h.say('.topmembers')), /Top chatters|254711111111|111/);

    await h.say('.opentime 06:00');
    await h.say('.closetime 22:00');
    const done = [];
    const api = {
        tz: () => 'Africa/Nairobi',
        get: (k, d) => h.store.get(null, k, d),
        update: (k, d, fn) => h.store.update(null, k, d, fn),
        sock: { groupSettingUpdate: async (chat, s) => done.push(s) },
        sendTo: async () => {}
    };
    const { runGroupHours } = require('../engine/commands/zz-upgrade2.js');
    for (const iso of ['2026-12-27T19:00:05Z', '2026-12-27T19:00:40Z', '2026-12-28T03:02:00Z', '2026-12-28T12:00:00Z']) await runGroupHours(api, new Date(iso));
    assert.deepEqual(done, ['announcement', 'not_announcement']);

    const sharp = require('sharp');
    const picture = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#f00' } }).png().toBuffer();
    h.store.set(null, 'thumb', picture.toString('base64'));
    const ping = (await h.say('.ping')).find((c) => c.interactive);
    assert.equal(ping.interactive.header.image.length, picture.length);
    await h.say('.setthumb reset');
    assert.equal(h.store.get(null, 'thumb'), undefined);
});

test('vv opens a quoted view-once that has its media key, and explains a missing one only once', async () => {
    const h = harness();
    const empty = { viewOnceMessageV2: { message: { imageMessage: { viewOnce: true } } } };
    assert.match(json(await h.say('.vv', empty)), /can't open this one/);
    for (const command of ['.vv', '.vv2']) {
        const again = await h.say(command, empty);
        assert.doesNotMatch(json(again), /can't open/);
        assert.ok(again.some((c) => c.react?.text === '❌'));
    }
    // Stand in for the network download: a reply that carries the key is sent on.
    const fake = createBot({ baileys: { ...baileys, downloadMediaMessage: async () => Buffer.from('photo') }, store: h.store, logger: log });
    const out = [];
    let listener;
    const entry = {
        sessionId: 's2', phone: ME, rt: fake.newRuntime(),
        socket: { user: { id: `${ME}@s.whatsapp.net` }, ev: { on: (n, fn) => n === 'messages.upsert' && (listener ||= fn) }, sendMessage: async (j, c) => (out.push(c), { key: { id: `o${out.length}` } }) }
    };
    fake.attach(entry);
    for (const [i, command] of ['.vv', '.vv2'].entries()) {
        await listener({ type: 'notify', messages: [{ key: { remoteJid: GROUP, id: `v${i}`, fromMe: true }, messageTimestamp: Math.floor(Date.now() / 1000), message: { extendedTextMessage: { text: command, contextInfo: { stanzaId: `q${i}`, participant: '254711111111@s.whatsapp.net', quotedMessage: { viewOnceMessageV2: { message: { imageMessage: { viewOnce: true, mediaKey: Buffer.alloc(32), directPath: '/x' } } } } } } } }] });
    }
    assert.equal(out.filter((c) => c.image).length, 2);
});

test('listed features: call link, timer, welcome, goodbye, anticall, help, view-once notice', async () => {
    const h = harness();
    assert.match(json(await h.say('.gccall')), /call\.whatsapp\.com\/voice\/tok/);
    await h.say('.grouptimer 6:00 22:00');
    assert.equal(h.store.get(null, 'groupHours')[GROUP].open, '06:00');
    await h.say('.welcome on');
    await h.say('.goodbye on');
    assert.match(json(await h.say('.welcometest')), /Friends|@254700000000/);
    const joined = { id: GROUP, action: 'add', participants: [{ id: '333@lid' }] };
    assert.match(json(await h.event('group-participants.update', joined)), /@333/);
    assert.match(json(await h.event('group-participants.update', { ...joined, action: 'remove' })), /@333/);
    await h.say('.call on');
    await h.event('call', [{ status: 'offer', id: 'c1', from: '999@lid' }]);
    assert.deepEqual(h.calls.pop(), ['reject-call', 'c1']);
    for (const topic of ['.help autobio', '.menu', '.help antigcstatus']) assert.doesNotMatch(json(await h.say(topic)), /failed|went wrong|unknown/i, topic);
    await h.say('.antiviewonce on');
    const notice = await h.event('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: GROUP, id: 'vo1', isViewOnce: true, participant: '254711111111@s.whatsapp.net' }, messageTimestamp: Math.floor(Date.now() / 1000) }] });
    assert.match(json(notice), /view-once message arrived/);
});
