import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createTestDatabase } from './helpers.js';

const require = createRequire(import.meta.url);
const { pickSong } = require('../engine/lib/songrank.js');
const { applyFont } = require('../engine/lib/textstyle.js');

test('song search prefers the real track', () => {
    const results = [
        { title: 'Calm Down Remix 1 Hour Mix', channel: 'Mixes', duration: '1:02:00' },
        { title: 'Rema - Calm Down (Official Music Video)', channel: 'Rema', duration: '3:59' },
        { title: 'Calm Down reaction', channel: 'Someone', duration: '8:10' }
    ];
    assert.equal(pickSong('rema calm down', results), results[1]);
    assert.equal(pickSong('calm down remix 1 hour mix', results), results[0]);
});

test('font conversion leaves links, commands and the owner name alone', () => {
    const text = 'Hello 𝗕𝗼𝗹𝗱 .menu https://example.com/a ♛ 𝔖𝐢𝐫 𝔇𝐞𝐜𝐚𝐧 ♛';
    const out = applyFont(text, 'boldfraktur', { all: true, protect: ['♛ 𝔖𝐢𝐫 𝔇𝐞𝐜𝐚𝐧 ♛'] });
    assert.match(out, /\.menu https:\/\/example\.com\/a ♛ 𝔖𝐢𝐫 𝔇𝐞𝐜𝐚𝐧 ♛$/);
    assert.ok(out.startsWith('𝕳𝖊𝖑𝖑𝖔 𝕭𝖔𝖑𝖉'));
    assert.equal(applyFont(text, 'off'), text.replace('𝗕𝗼𝗹𝗱', '𝐁𝐨𝐥𝐝'));
});

test('stickers are de-duplicated and sealed in packs of 20', async () => {
    const { database, repository } = await createTestDatabase();
    try {
        await database.query('TRUNCATE sticker_items');
        for (let i = 0; i < 21; i++) assert.equal(await repository.addSticker('s', `h${i}`, Buffer.from([i])), true);
        assert.equal(await repository.addSticker('s', 'h0', Buffer.from([0])), false);
        assert.equal(await repository.sealStickerPack('s', 20), 1);
        assert.equal(await repository.sealStickerPack('s', 20), null);
        const rows = await repository.unsentStickers('s');
        assert.equal(rows.length, 20);
        await repository.markStickerSent(rows[0].id);
        assert.deepEqual(await repository.stickerCounts('s'), { waiting: 1, packs: 1, unsent: 1 });
    } finally {
        await database.close();
    }
});
