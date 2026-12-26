import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { generateWAMessageContent } from '@whiskeysockets/baileys';

test('20 stickers build into one real WhatsApp sticker pack', async () => {
    const stickers = [];
    for (let i = 0; i < 20; i++) {
        const data = await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: i * 12, g: 80, b: 200, alpha: 1 } } })
            .webp()
            .toBuffer();
        stickers.push({ data });
    }
    const message = await generateWAMessageContent(
        { stickerPack: { name: '꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ Pack #1', publisher: '꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂', cover: stickers[0].data, stickers } },
        { upload: async () => ({ directPath: '/fake', mediaUrl: 'https://example.invalid' }) }
    );
    assert.equal(message.stickerPackMessage.stickers.length, 20);
});
