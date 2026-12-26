/**
 * Socket event wiring.
 *
 * Every listener is registered through `attachSocketEvents` and removed by the
 * returned `detach()` so a reconnecting or stopping session never leaks
 * handlers onto a dead socket.
 */

export function attachSocketEvents({ session, socket, manager, logger, config, repository, metrics }) {
    const registrations = [];

    const register = (event, handler) => {
        socket.ev.on(event, handler);
        registrations.push([event, handler]);
    };

    const safe = (label, handler) => async (...args) => {
        try {
            await handler(...args);
        } catch (error) {
            logger.error({ err: error, sessionId: session.id, event: label }, 'Socket event handler failed');
            metrics?.increment('event.handler_failed', 1, { sessionId: session.id, event: label });
        }
    };

    register('connection.update', safe('connection.update', async (update) => {
        manager.engine?.onConnection(session, update);
        await manager.handleConnectionUpdate(session, update);
    }));

    register('creds.update', safe('creds.update', async (creds) => {
        if (!session.authStore) return;
        await session.authStore.saveCreds();
        if (creds?.me?.id && !session.phone) {
            session.phone = creds.me.id.split('@')[0];
            await repository.setSessionPhone(session.id, session.phone).catch(() => {});
        }
        metrics?.increment('auth.creds_saved', 1, { sessionId: session.id });
    }));

    const detachEngine = manager.engine?.attach(session, socket);

    const detach = () => {
        detachEngine?.();
        for (const [event, handler] of registrations) {
            try {
                socket.ev.off(event, handler);
            } catch {
                /* socket already torn down */
            }
        }
        registrations.length = 0;
    };

    return detach;
}
