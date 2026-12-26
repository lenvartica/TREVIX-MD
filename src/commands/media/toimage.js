export default {
    name: 'toimage',
    aliases: ['img', 'unstick'],
    category: 'media',
    description: 'Convert a sticker into an image.',
    usage: '.toimage (reply to a sticker)',
    cooldown: 5,
    async handler(ctx) {
        let message = null;
        if (ctx.media?.type === 'sticker') {
            message = ctx.parsed.raw;
        } else if (ctx.parsed.quotedMessage?.stickerMessage) {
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
            return ctx.reply('Reply to a sticker, or send a sticker with the caption `.toimage`.');
        }

        let buffer;
        try {
            buffer = await ctx.sock.downloadMediaMessage(message, 'buffer', {});
        } catch (error) {
            return ctx.reply(`❌ Could not download the sticker: ${error.message}`);
        }
        if (!buffer || buffer.length === 0) return ctx.reply('❌ The downloaded sticker was empty.');

        try {
            const { default: sharp } = await import('sharp');
            const jpeg = await sharp(buffer).jpeg({ quality: 90 }).toBuffer();
            ctx.storage?.media?.validateSize?.(jpeg);
            await ctx.sendImage(jpeg, '🖼️ Sticker converted to image');
        } catch (error) {
            await ctx.reply(`❌ Failed to convert the sticker: ${error.message}`);
        }
    }
};
