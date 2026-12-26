/** CLI session administration. No secrets are ever printed. */

import { maskPhone, optionalOption, printTable, requireOption, validateSessionId } from './args.js';
import { runAuthFlow } from './pairing.js';

export async function addSession({ config, logger, repository, options }) {
    const id = validateSessionId(requireOption(options, 'id'));
    const phone = optionalOption(options, 'phone');
    const method = optionalOption(options, 'method');
    const label = optionalOption(options, 'label', id);

    if (method && !['qr', 'pair'].includes(method)) {
        throw new Error(`Invalid --method "${method}" (use qr or pair)`);
    }
    const resolvedMethod = method ?? (phone ? 'pair' : 'qr');
    if (resolvedMethod === 'pair' && !phone) {
        throw new Error('--phone is required for pairing-code authentication (or use --method=qr)');
    }

    const session = await repository.createSession({
        id,
        label,
        phone: phone ? phone.replace(/\D/g, '') : null,
        authMethod: resolvedMethod
    });
    logger.info({ sessionId: id, method: resolvedMethod }, 'Session registered; starting authentication');

    try {
        const result = await runAuthFlow({
            config,
            logger,
            repository,
            sessionId: id,
            phone,
            method: resolvedMethod
        });
        const accountPhone = result.account ? result.account.split('@')[0] : null;
        if (accountPhone) await repository.setSessionPhone(id, accountPhone);
        await repository.setSessionStatus(id, 'registered', { lastError: '', reconnectAttempts: 0 });
        if (result.alreadyRegistered) {
            logger.info({ sessionId: id }, 'Session already authenticated; credentials reused');
        } else {
            logger.info(
                { sessionId: id, account: maskPhone(accountPhone) },
                'Authentication completed; credentials persisted in PostgreSQL'
            );
        }
        console.log(`\n✔ Session "${id}" is ready (method: ${resolvedMethod}).`);
        console.log('  Start or restart the worker to connect it: npm start');
        return { id, method: resolvedMethod, accountPhone, alreadyRegistered: result.alreadyRegistered };
    } catch (error) {
        await repository
            .setSessionStatus(id, 'error', { lastError: error instanceof Error ? error.message : String(error) })
            .catch(() => {});
        throw error;
    }
}

export async function listSessions({ repository }) {
    const sessions = await repository.listSessions();
    const rows = [];
    for (const session of sessions) {
        const statistics = await repository.getStatistics(session.id).catch(() => null);
        rows.push({
            id: session.id,
            label: session.label,
            enabled: session.enabled ? 'yes' : 'no',
            status: session.status,
            auth: session.auth_method,
            phone: session.phone ? maskPhone(session.phone) : '-',
            owner: session.owner_instance ?? '-',
            messages: statistics?.messages_processed ?? 0,
            lastSeen: session.last_seen_at ? new Date(session.last_seen_at).toISOString() : '-'
        });
    }
    printTable(rows, [
        { key: 'id' },
        { key: 'label' },
        { key: 'enabled' },
        { key: 'status' },
        { key: 'auth' },
        { key: 'phone' },
        { key: 'owner' },
        { key: 'messages' },
        { key: 'lastSeen' }
    ]);
    return rows;
}

export async function removeSession({ repository, options }) {
    const id = validateSessionId(requireOption(options, 'id'));
    if (options.yes !== true && options.yes !== 'true') {
        throw new Error(
            `Refusing to remove session "${id}" without confirmation. Re-run with --yes. ` +
                'This permanently deletes its credentials, Signal keys and data.'
        );
    }
    const session = await repository.getSession(id);
    if (!session) throw new Error(`Session "${id}" does not exist`);
    const removed = await repository.deleteSession(id);
    if (!removed) throw new Error(`Session "${id}" could not be removed`);
    console.log(`✔ Session "${id}" removed (credentials, Signal keys and data deleted).`);
    return { id, removed: true };
}

export async function setSessionEnabled({ repository, options, enabled }) {
    const id = validateSessionId(requireOption(options, 'id'));
    const session = await repository.getSession(id);
    if (!session) throw new Error(`Session "${id}" does not exist`);
    const updated = await repository.setSessionEnabled(id, enabled);
    if (!updated) throw new Error(`Session "${id}" could not be updated`);
    console.log(
        `✔ Session "${id}" is now ${enabled ? 'enabled' : 'disabled'}.\n` +
            `  The worker reconciles sessions every 30 seconds; it will ${enabled ? 'connect' : 'disconnect'} it automatically.`
    );
    return updated;
}

export async function sessionInfo({ repository, options }) {
    const id = validateSessionId(requireOption(options, 'id'));
    const session = await repository.getSession(id);
    if (!session) throw new Error(`Session "${id}" does not exist`);
    const statistics = await repository.getStatistics(id).catch(() => null);
    const signalKeys = await repository.countSignalKeys(id);
    const owners = await repository.getOwners(id);
    const prefix = await repository.getPrefix(id, '.');
    const settings = await repository.listSettings(id);
    const payload = {
        id: session.id,
        label: session.label,
        enabled: session.enabled,
        status: session.status,
        authMethod: session.auth_method,
        phone: session.phone ? maskPhone(session.phone) : null,
        lastSeenAt: session.last_seen_at,
        lastError: session.last_error,
        reconnectAttempts: session.reconnect_attempts,
        ownerInstance: session.owner_instance,
        leaseExpiresAt: session.lease_expires_at,
        createdAt: session.created_at,
        updatedAt: session.updated_at,
        prefix,
        owners: owners.map((owner) => owner.split('@')[0]),
        signalKeys,
        settings: settings.map((entry) => entry.key),
        statistics
    };
    console.log(JSON.stringify(payload, null, 2));
    return payload;
}

export async function migrate({ database, logger }) {
    const { runMigrations } = await import('../database/migrator.js');
    const results = await runMigrations(database, { logger });
    for (const result of results) {
        console.log(`${result.status.padEnd(15)} ${result.file}`);
    }
    return results;
}

export async function maintenance({ config, logger, repository, logStream = null }) {
    const { StorageManager } = await import('../storage/manager.js');
    const storage = new StorageManager({ config, logger, repository, logStream });
    await storage.init();
    const cleanup = await storage.maintenance({ reason: 'cli' });
    let backup = null;
    if (config.backup.enabled) {
        backup = await storage.createBackup({ reason: 'cli' });
    }
    await storage.close();
    console.log(JSON.stringify({ cleanup, backup }, null, 2));
    return { cleanup, backup };
}

export async function backup({ config, logger, repository, logStream = null }) {
    const { StorageManager } = await import('../storage/manager.js');
    const storage = new StorageManager({ config, logger, repository, logStream });
    await storage.init();
    const result = await storage.createBackup({ reason: 'cli' });
    await storage.close();
    console.log(JSON.stringify(result, null, 2));
    return result;
}

export async function health({ database, config, storage = null }) {
    const report = await database.health();
    const payload = {
        app: config.appName,
        version: config.version,
        node: process.version,
        database: report,
        memory: {
            rssMb: Math.round((process.memoryUsage().rss / 1_048_576) * 10) / 10,
            limitMb: config.memoryLimitMb
        },
        storage: storage ? await storage.usage().catch(() => null) : null
    };
    console.log(JSON.stringify(payload, null, 2));
    return payload;
}
