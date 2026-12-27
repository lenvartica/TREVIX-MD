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
    assert.deepEqual(ids, ['cmd:menu', 'cmd:ping']);
    for (const name of ['ping', 'alive', 'repo', 'owner']) assert.ok(commands.registry.get(name).navigation, name);
});

test('a failing button never breaks the command, and buttons can be off', async () => {
    let calls = 0;
    const sendInteractive = async () => { calls++; throw new Error('unsupported'); };
    await sendNavigation({ var: () => undefined, sendInteractive }, 'ping');
    await sendNavigation({ var: () => 'off', sendInteractive }, 'ping');
    assert.equal(calls, 1);
});
