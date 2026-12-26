import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    parseIncomingMessage,
    extractText,
    getQuotedMessage,
    getMediaDescriptor
} from '../src/bot/message-parser.js';

const key = (overrides = {}) => ({
    remoteJid: '254700000001@s.whatsapp.net',
    fromMe: false,
    id: 'MSG-1',
    ...overrides
});

test('parses plain text', () => {
    const parsed = parseIncomingMessage({ key: key(), message: { conversation: 'hello' }, pushName: 'Ada' });
    assert.equal(parsed.text, 'hello');
    assert.equal(parsed.senderJid, '254700000001@s.whatsapp.net');
    assert.equal(parsed.isGroup, false);
    assert.equal(parsed.messageType, 'conversation');
});

test('parses extended text, captions and interactive responses', () => {
    assert.equal(extractText({ extendedTextMessage: { text: 'hi' } }), 'hi');
    assert.equal(extractText({ imageMessage: { caption: 'pic' } }), 'pic');
    assert.equal(extractText({ videoMessage: { caption: 'vid' } }), 'vid');
    assert.equal(extractText({ documentMessage: { caption: 'doc' } }), 'doc');
    assert.equal(extractText({ buttonResponseMessage: { selectedButtonId: 'btn', selectedDisplayText: 'Yes' } }), 'Yes');
    assert.equal(extractText({ listResponseMessage: { title: 'Choice' } }), 'Choice');
    assert.equal(extractText({ templateButtonReplyMessage: { selectedDisplayText: 'Go' } }), 'Go');
});

test('detects group messages and participants', () => {
    const parsed = parseIncomingMessage({
        key: key({ remoteJid: '120363000000000001@g.us', participant: '254700000002@s.whatsapp.net' }),
        message: { conversation: 'group hi' }
    });
    assert.equal(parsed.isGroup, true);
    assert.equal(parsed.senderJid, '254700000002@s.whatsapp.net');
    assert.equal(parsed.chatJid, '120363000000000001@g.us');
});

test('ignores own messages, status broadcasts and newsletters', () => {
    assert.equal(parseIncomingMessage({ key: key({ fromMe: true }), message: { conversation: 'x' } }), null);
    assert.equal(parseIncomingMessage({ key: key({ remoteJid: 'status@broadcast' }), message: { conversation: 'x' } }), null);
    assert.equal(
        parseIncomingMessage({ key: key({ remoteJid: '123@newsletter' }), message: { conversation: 'x' } }),
        null
    );
});

test('returns null for malformed messages', () => {
    assert.equal(parseIncomingMessage(null), null);
    assert.equal(parseIncomingMessage({}), null);
    assert.equal(parseIncomingMessage({ key: {} }), null);
    assert.equal(parseIncomingMessage({ key: key(), message: null }), null);
});

test('extracts quoted messages and mentions', () => {
    const quoted = { conversation: 'original' };
    const message = {
        key: key(),
        message: {
            extendedTextMessage: {
                text: 'reply',
                contextInfo: {
                    stanzaId: 'Q-1',
                    participant: '254700000009@s.whatsapp.net',
                    quotedMessage: quoted,
                    mentionedJid: ['254700000010@s.whatsapp.net']
                }
            }
        }
    };
    const parsed = parseIncomingMessage(message);
    assert.equal(parsed.quotedId, 'Q-1');
    assert.equal(parsed.quotedParticipant, '254700000009@s.whatsapp.net');
    assert.deepEqual(parsed.mentions, ['254700000010@s.whatsapp.net']);
    assert.equal(getQuotedMessage(message.message).conversation, 'original');
});

test('extracts media descriptors', () => {
    const image = getMediaDescriptor({ imageMessage: { mimetype: 'image/png' } });
    assert.equal(image.type, 'image');
    assert.equal(image.mimetype, 'image/png');
    const sticker = getMediaDescriptor({ stickerMessage: { mimetype: 'image/webp' } });
    assert.equal(sticker.type, 'sticker');
    assert.equal(getMediaDescriptor({ conversation: 'x' }), null);
});
