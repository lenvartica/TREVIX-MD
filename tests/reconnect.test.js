import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ReconnectController } from '../src/bot/reconnect.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('delay grows exponentially and respects the maximum', () => {
    const controller = new ReconnectController({
        baseDelayMs: 1_000,
        maxDelayMs: 5_000,
        jitterRatio: 0,
        random: () => 0.5
    });
    assert.equal(controller.computeDelay(1), 1_000);
    assert.equal(controller.computeDelay(2), 2_000);
    assert.equal(controller.computeDelay(3), 4_000);
    assert.equal(controller.computeDelay(4), 5_000);
    assert.equal(controller.computeDelay(10), 5_000);
});

test('jitter stays inside the configured band', () => {
    const controller = new ReconnectController({
        baseDelayMs: 1_000,
        maxDelayMs: 10_000,
        jitterRatio: 0.2,
        random: () => 1
    });
    assert.equal(controller.computeDelay(2), 2_400);
    const low = new ReconnectController({
        baseDelayMs: 1_000,
        jitterRatio: 0.2,
        random: () => 0
    });
    assert.equal(low.computeDelay(2), 1_600);
});

test('schedule replaces the previous timer', async () => {
    const controller = new ReconnectController({ baseDelayMs: 20, maxDelayMs: 100, jitterRatio: 0 });
    let first = 0;
    let second = 0;
    controller.schedule(1, () => { first += 1; });
    controller.schedule(2, () => { second += 1; });
    assert.equal(controller.pending, true);
    await sleep(120);
    assert.equal(first, 0);
    assert.equal(second, 1);
    assert.equal(controller.pending, false);
});

test('attempts are capped and reset clears state', () => {
    const controller = new ReconnectController({
        baseDelayMs: 10,
        maxAttempts: 2,
        jitterRatio: 0
    });
    assert.notEqual(controller.schedule(1, () => {}), null);
    controller.cancel();
    assert.notEqual(controller.schedule(2, () => {}), null);
    controller.cancel();
    assert.equal(controller.schedule(3, () => {}), null);
    assert.equal(controller.exhausted, true);
    controller.reset();
    assert.equal(controller.exhausted, false);
    assert.equal(controller.attempt, 0);
    assert.equal(controller.pending, false);
});
