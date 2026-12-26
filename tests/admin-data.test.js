import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdmin } from '../src/web/admin.js';
import { createTestDatabase } from './helpers.js';

test('admin can list, view and delete stickers and read logs', async () => {
    const { database, repository } = await createTestDatabase();
    const app = { repository };
    const admin = createAdmin({ password: () => 'x' });
    try {
        await repository.addSticker('admin-test', 'h1', Buffer.from('webp'));
        const [row] = (await admin.data(app, 'stickers')).stickers;
        assert.equal(String(await admin.sticker(app, row.id)), 'webp');
        await admin.action(app, { action: 'deleteSticker', id: row.id });
        await assert.rejects(admin.sticker(app, row.id));
        assert.ok(Array.isArray((await admin.data(app, 'logs')).logs));
        assert.ok(Array.isArray((await admin.data(app, 'contacts')).contacts));
    } finally {
        await database.close();
    }
});
