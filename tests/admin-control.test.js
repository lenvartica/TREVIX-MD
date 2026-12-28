import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { audit, controlData, setRule, loadRules } from '../src/web/admin-control.js';

const control = createRequire(import.meta.url)('../engine/lib/control.js');

test('command switches persist, apply and are audited', async () => {
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await db.query(readFileSync(new URL('../src/database/migrations/006_admin.sql', import.meta.url), 'utf8'));
    const app = { repository: { db } };
    await setRule(app, { id: 'ping', off: true });
    control.load({});
    await loadRules(db);
    assert.match(control.check('ping', '1', true), /turned off/);
    await setRule(app, { id: 'ping', cooldown: 30 });
    assert.equal(control.check('ping', '2', false), null);
    assert.match(control.check('ping', '2', false), /Wait/);
    await setRule(app, { id: 'ping' });
    await audit(db, 'rule', 'ping');
    const data = await controlData(app);
    assert.ok(data.commands.length > 100 && data.audit.length);
    await assert.rejects(setRule(app, { id: 'nope' }), /No such command/);
    await db.end();
});

test('users and groups are totalled from message counters', async () => {
    const { people } = await import('../src/web/admin-control.js');
    const value = { _since: 1, '2547111': { n: 4, name: 'Amina', last: 9 } };
    const app = { repository: { db: { query: async () => ({ rows: [{ session_id: 's1', key: 'msgcount:1@g.us', value }] }) } } };
    const data = await people(app);
    assert.equal(data.users[0].messages, 4);
    assert.equal(data.groups[0].members, 1);
});
