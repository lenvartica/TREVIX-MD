/** Command switches, system health, database overview and audit log for the admin panel. */
import { createRequire } from 'node:module';
import { loadavg } from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { PairingError } from './pairing-service.js';

const require = createRequire(import.meta.url);
const control = require('../../engine/lib/control.js');
const lag = monitorEventLoopDelay();
lag.enable();

export const loadRules = async (db) => control.load((await db.query('SELECT rules FROM admin_rules WHERE id = 1')).rows[0]?.rules);
export const audit = (db, action, target) => db.query('INSERT INTO admin_audit (action, target) VALUES ($1, $2)', [action, String(target).slice(0, 100)]);

export async function controlData(app) {
    const { db } = app.repository;
    const { registry } = require('../../engine/commands');
    const started = Date.now();
    const size = (await db.query('SELECT pg_database_size(current_database()) AS bytes')).rows[0];
    const latency = Date.now() - started;
    const tables = (await db.query('SELECT relname AS name, n_live_tup AS rows FROM pg_stat_user_tables ORDER BY relname')).rows;
    return {
        health: {
            node: process.version,
            load: loadavg()[0].toFixed(2),
            memoryMb: Math.round(process.memoryUsage().rss / 1048576),
            loopLagMs: Math.round(lag.mean / 1e6) || 0,
            databaseMs: latency,
            databaseMb: Math.round(size.bytes / 1048576)
        },
        tables,
        commands: [...new Set(registry.values())].map((c) => ({ name: c.name, cat: c.cat, ...control.rules()[c.name] })).sort((a, b) => a.name.localeCompare(b.name)),
        audit: (await db.query('SELECT at, action, target FROM admin_audit ORDER BY id DESC LIMIT 50')).rows
    };
}

export async function setRule(app, { id, off, cooldown }) {
    const { registry } = require('../../engine/commands');
    const command = registry.get(String(id));
    const seconds = Number(cooldown || 0);
    if (!command) throw new PairingError('No such command.', 404);
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > 3600) throw new PairingError('Cooldown must be 0 to 3600 seconds.');
    control.set(command.name, off === true, seconds);
    await app.repository.db.query('INSERT INTO admin_rules (id, rules) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET rules = EXCLUDED.rules', [JSON.stringify(control.rules())]);
}
