import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const commands = require('../engine/commands/index.js');
const { sendNavigation } = require('../engine/lib/navigation.js');

test('buttons use command ids the message pipeline already runs', async () => {
    const sent = [];
    const context = { var: () => undefined, prefix: '.', sendInteractive: async (c) => sent.push(c) };
    await sendNavigation(context, 'ping');
    const ids = sent[0].buttons.map((b) => JSON.parse(b.buttonParamsJson).id);
    assert.deepEqual(ids, ['cmd:menu', 'cmd:ping', 'cmd:menu toggles', 'cmd:fork']);
    for (const name of ['ping', 'alive', 'repo', 'owner']) assert.ok(commands.registry.get(name).navigation, name);
});

test('a failing button never breaks the command, and buttons can be off', async () => {
    let calls = 0;
    const sendInteractive = async () => { calls++; throw new Error('unsupported'); };
    await sendNavigation({ var: () => undefined, sendInteractive }, 'ping');
    await sendNavigation({ var: () => 'off', sendInteractive }, 'ping');
    assert.equal(calls, 1);
});

test('buttons travel on the reply itself, as one message', async () => {
    const { runWithButtons } = require('../engine/lib/navigation.js');
    const texts = [], cards = [];
    const context = {
        var: () => undefined, prefix: '.', frame: (text) => `[${text}]`,
        reply: async (text) => texts.push(text), send: async (c) => texts.push(c.text),
        sendInteractive: async (c) => cards.push(c)
    };
    await runWithButtons(context, 'ping', (e) => e.reply('Pong'), []);
    assert.deepEqual(texts, []);
    assert.equal(cards.length, 1);
    assert.equal(cards[0].body, '[Pong]');
    assert.equal(cards[0].buttons.length, 4);

    cards.length = 0;
    await runWithButtons(context, 'alive', (e) => e.sendInteractive({ body: 'own', buttons: [] }), []);
    assert.equal(cards.length, 1, 'no second button message');

    context.sendInteractive = async () => { throw new Error('unsupported'); };
    await runWithButtons(context, 'ping', (e) => e.reply('Pong'), []);
    assert.deepEqual(texts, ['Pong'], 'falls back to the plain reply');
});

test('history slots: rates, gaps and the public uptime strip', async () => {
    const { bucketSamples, uptimeStrip } = await import('../src/monitoring/history.js');
    const now = Date.UTC(2026, 0, 2, 12, 14);
    const row = (minutesAgo) => ({ at: new Date(now - minutesAgo * 60_000), seconds: 300, connected: 2, sessions: 2, memory_mb: 100, messages: 10, commands: 1 });
    const slots = bucketSamples([row(40), row(1)], { hours: 1, slotMinutes: 15, now });
    assert.deepEqual(slots.map((s) => s.data?.messages ?? null), [null, 120, null, 120]);
    const strip = uptimeStrip([row(40), row(1)], now);
    assert.equal(strip.length, 96);
    assert.equal(strip[0], 'none');
    assert.ok(strip.includes('down'));
    assert.equal(strip.at(-1), 'up');
});
