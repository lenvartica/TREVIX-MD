export default {
    name: 'sticker',
    aliases: ['stick', 'stiker'],
    category: 'media',
    description: 'Convert an image into a WhatsApp sticker.',
    usage: '.sticker (reply to an image)',
    cooldown: 5,
    async handler(ctx) {
        let message = null;
        if (ctx.media?.type === 'image') {
            message = ctx.parsed.raw;
        } else if (ctx.parsed.quotedMessage?.imageMessage) {
            message = {
                key: {
                    remoteJid: ctx.chatJid,
                    fromMe: false,
                    id: ctx.parsed.quotedId,
                    participant: ctx.parsed.quotedParticipant
                },
                message: ctx.parsed.quotedMessage
            };
        }
        if (!message) {
            return ctx.reply('Reply to an image, or send an image with the caption `.sticker`.');
        }

        let buffer;
        try {
            buffer = await ctx.sock.downloadMediaMessage(message, 'buffer', {});
        } catch (error) {
            return ctx.reply(`❌ Could not download the image: ${error.message}`);
        }
        if (!buffer || buffer.length === 0) return ctx.reply('❌ The downloaded image was empty.');

        try {
            const { default: sharp } = await import('sharp');
            const webp = await sharp(buffer)
                .rotate()
                .resize(512, 512, {
                    fit: 'contain',
                    background: { r: 0, g: 0, b: 0, alpha: 0 }
                })
                .webp({ quality: 90 })
                .toBuffer();
            ctx.storage?.media?.validateSize?.(webp);
            await ctx.sendSticker(webp);
        } catch (error) {
            await ctx.reply(`❌ Failed to create the sticker: ${error.message}`);
        }
    }
};
