/**
 * Minimal HTTP listener so the worker can run as a Render Web Service.
 * Exposes liveness only: no session, account or database details.
 */

import { createServer } from 'node:http';

export async function startWebServer({ port, logger, host = '0.0.0.0' }) {
    const server = createServer((req, res) => {
        const path = (req.url ?? '/').split('?')[0];
        const known = path === '/' || path === '/healthz';
        res.writeHead(known ? 200 : 404, {
            'content-type': 'text/plain; charset=utf-8',
            'cache-control': 'no-store'
        });
        res.end(known ? 'ok\n' : 'not found\n');
    });

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
            server.off('error', reject);
            resolve();
        });
    });

    server.on('error', (error) => logger.error({ err: error }, 'HTTP server error'));
    logger.info({ port: server.address().port }, 'HTTP health server listening');
    return server;
}
