import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { MessageHandler } from '../src/bot/message-handler.js';
import { Metrics } from '../src/monitoring/metrics.js';
import { testConfig, createMemoryRepository, silentLogger } from './helpers.js';

function makeMessage(id, { text = 'hello', fromMe = false, remoteJid = '254700000001@s.whatsapp.net' } = {}) {
    return {
        key: { remoteJid, fromMe, id, participant: remoteJid.endsWith('@g.us') ? '254700000009@s.whatsapp.net' : undefined },
        message: { conversation: text },
        pushName: 'Ada'
    };
}

function createHandler({ repository = createMemoryRepository(), moderation = { inspect: async () => ({ action: 'none' }) } } = {}) {
    const calls = [];
    const executor = { execute: async (input) => { calls.push(input); return { handled: true }; } };
    const handler = new MessageHandler({
        config: testConfig(),
        logger: silentLogger,
        repository,
        executor,
        moderation,
        metrics: new Metrics({ logger: silentLogger })
    });
    return { handler, executor, calls, repository };
}

function session(id = 'session-a') {
    return { id, socket: { user: { id: '254700000000@s.whatsapp.net' } } };
}

test('processes a message once and deduplicates repeated IDs', async () => {
    const { handler, calls } = createHandler();
    const msg = makeMessage('MSG-1');
    await handler.handleUpsert({ session: session(), messages: [msg], type: 'notify' });
    await handler.handleUpsert({ session: session(), messages: [msg], type: 'notify' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].parsed.text, 'hello');
});

test('the same message ID is isolated per session', async () => {
    const { handler, calls } = createHandler();
    const msg = makeMessage('MSG-SHARED');
    await handler.handleUpsert({ session: session('a'), messages: [msg], type: 'notify' });
    await handler.handleUpsert({ session: session('b'), messages: [msg], type: 'notify' });
    assert.equal(calls.length, 2);
});

test('database-level deduplication wins', async () => {
    const repository = createMemoryRepository();
    repository.recordMessageEvent = async () => false;
    const { handler, calls } = createHandler({ repository });
    await handler.handleUpsert({ session: session(), messages: [makeMessage('MSG-DB')], type: 'notify' });
    assert.equal(calls.length, 0);
});

test('blocked users and own messages are ignored', async () => {
    const repository = createMemoryRepository();
    repository.isBlocked = async () => true;
    const { handler, calls } = createHandler({ repository });
    await handler.handleUpsert({ session: session(), messages: [makeMessage('MSG-BLOCKED')], type: 'notify' });
    assert.equal(calls.length, 0);

    const second = createHandler();
    await second.handler.handleUpsert({
        session: session(),
        messages: [makeMessage('MSG-OWN', { fromMe: true })],
        type: 'notify'
    });
    assert.equal(second.calls.length, 0);
});

test('malformed messages and non-notify batches never throw', async () => {
    const { handler, calls } = createHandler();
    await handler.handleUpsert({ session: session(), messages: [null, {}, { key: {} }], type: 'notify' });
    await handler.handleUpsert({ session: session(), messages: [makeMessage('MSG-APPEND')], type: 'append' });
    assert.equal(calls.length, 0);
});

test('moderated messages do not reach the command engine', async () => {
    const { handler, calls } = createHandler({ moderation: { inspect: async () => ({ action: 'deleted', reason: 'antilink' }) } });
    await handler.handleUpsert({ session: session(), messages: [makeMessage('MSG-LINK')], type: 'notify' });
    assert.equal(calls.length, 0);
});
