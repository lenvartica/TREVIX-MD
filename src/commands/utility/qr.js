export default {
    name: 'qr',
    aliases: ['qrcode', 'makeqr'],
    category: 'utility',
    description: 'Generate a QR code image from text or a URL.',
    usage: '.qr https://example.com',
    cooldown: 5,
    async handler(ctx) {
        const text = ctx.rawArgs.trim();
        if (!text) return ctx.reply('Usage: `.qr <text or URL>`');
        if (text.length > 1_000) return ctx.reply('Text is too long for a QR code (max 1000 characters).');
        try {
            const { default: QRCode } = await import('qrcode');
            const buffer = await QRCode.toBuffer(text, {
                type: 'png',
                width: 512,
                margin: 2,
                errorCorrectionLevel: 'M',
                color: { dark: '#000000', light: '#FFFFFF' }
            });
            await ctx.sendImage(buffer, `🔳 QR code for:\n${text.slice(0, 200)}`);
        } catch (error) {
            await ctx.reply(`❌ Failed to generate QR code: ${error.message}`);
        }
    }
};
