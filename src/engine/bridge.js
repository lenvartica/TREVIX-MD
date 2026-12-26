/**
 * Connects the ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ command engine (engine/) to the hosting layer:
 * settings are stored in PostgreSQL and every WhatsApp session gets the engine
 * attached to its socket.
 */

import { createRequire } from 'node:module';
import * as baileysModule from '@whiskeysockets/baileys';

const require = createRequire(import.meta.url);

/** Adapts the engine's table-style storage requests to PostgreSQL. */
export function createStoreRequest(repository) {
    const eq = (value) => String(value ?? '').replace(/^eq\./, '');
    return async (table, { method = 'GET', query = {}, body } = {}) => {
        if (table !== 'tanda_data') return [];
        if (method === 'GET') return repository.getEngineData(eq(query.session_id));
        if (method === 'POST') {
            for (const row of [].concat(body)) await repository.setEngineData(row.session_id, row.key, row.value);
            return [];
        }
        if (method === 'DELETE') {
            await repository.deleteEngineData(eq(query.session_id), query.key ? eq(query.key) : null);
        }
        return [];
    };
}

function loadBaileys() {
    const names = [
        'initAuthCreds', 'BufferJSON', 'Browsers', 'DisconnectReason', 'downloadMediaMessage',
        'generateWAMessageContent', 'generateWAMessageFromContent', 'proto', 'makeCacheableSignalKeyStore'
    ];
    const picked = Object.fromEntries(names.map((name) => [name, baileysModule[name] ?? baileysModule.default?.[name]]));
    return { ...picked, makeWASocket: baileysModule.makeWASocket };
}

const digits = (jid) => String(jid ?? '').split(/[:@]/)[0];

export function createEngine({ repository, logger, waVersion = async () => undefined }) {
    // Branding must be set before the engine modules read it.
    process.env.BOT_NAME ||= '꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂';
    process.env.OWNER_NAME ||= '♛ 𝔖𝐢𝐫 𝔇𝐞𝐜𝐚𝐧 ♛';
    process.env.COMPANY_NAME ||= '𝔇𝔢𝔠𝔞𝔫 𝔎𝔬𝔫𝔫𝔢𝔠𝔱';

    const { createBot, adContext } = require('../../engine/lib/bot.js');
    const { Store } = require('../../engine/lib/store.js');
    const { encodeSession, decodeSession } = require('../../engine/lib/session.js');
    const { createPairing } = require('../../engine/lib/pairer.js');
    const { CHANNEL_URL, GROUP_URL } = require('../../engine/lib/links.js');
    const commands = require('../../engine/commands/index.js');
    const engineVersion = require('../../engine/package.json').version;
    const hosting = require('../../engine/lib/hosting.js');
    hosting.stats = () => repository.engineStats();
    hosting.repo = repository;

    const baileys = loadBaileys();
    const store = new Store(createStoreRequest(repository), logger);
    const pairNumber = async (phone) =>
        createPairing({ B: baileys, logger: logger.child({ module: 'pair' }, { level: 'silent' }), phone, version: await waVersion() });
    const bot = createBot({ baileys, store, logger, pairNumber });
    /** @type {Map<string, object>} */
    const entries = new Map();

    const ticker = setInterval(() => {
        bot.tick(entries).catch((error) => logger.error({ err: error }, 'Engine tick failed'));
    }, 5_000);
    ticker.unref?.();

    async function sendWelcome(entry, session) {
        if (store.get(session.id, 'welcomed')) return;
        const api = entry.api;
        const creds = session.authStore.creds;
        const to = `${entry.phone}@s.whatsapp.net`;
        const prefix = api.var('PREFIX');
        const sessionId = encodeSession(baileys, creds, {});
        const text = `┏❒ 👑 ✦ 𝐓𝐑𝐄𝐕𝐈𝐗 𝐗𝐃 ✦ 👑 ❒
   "Welcome to a smarter WhatsApp experience."
┃
┃ 👋 Hᴇʟʟᴏ: ${String(entry.socket.user?.name || creds.me?.name || 'there').trim()}
┃ 🆔 Usᴇʀ: ${entry.phone}
┃
┃ ⚡ Prefix: ${prefix}
┃ 📌 Version: ${engineVersion}
┃ 🤖 Mode: ${String(api.var('MODE')).toUpperCase()}
┃
┃ Type ${prefix}menu to explore commands.
┃ Type ${prefix}doctor if anything misbehaves.
┃
┃ 📢 Channel: ${CHANNEL_URL}
┃ 👥 Group: ${GROUP_URL}
┃
┃ 🔐 Your SESSION ID is in the next
┃ message. Never share it: anyone who
┃ has it controls this WhatsApp.
┃
╭━━〔 ⚜️ A MESSAGE FROM THE FOUNDER 〕
│ ${process.env.OWNER_NAME} welcomes you
│ to the ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ community.
│ Thank you for choosing our bot.
╰━━━━━━━━━━━━━━━━━━
┗❒ ❤️ POWERED BY 𝔇𝔢𝔠𝔞𝔫 𝔎𝔬𝔫𝔫𝔢𝔠𝔱`;
        await api.sendTo(to, { text, contextInfo: adContext(true) });
        // Sent raw: the engine's footer would corrupt the copied ID.
        const sent = await entry.socket.sendMessage(to, { text: sessionId });
        if (sent?.key?.id) entry.rt.sent.add(sent.key.id);
        store.set(session.id, 'welcomed', true);
        await store.flush(session.id);
    }

    return {
        commandCount: new Set(commands.registry.values()).size,
        store,
        entries,
        pairNumber,
        setLinker(link) {
            hosting.link = link;
        },
        decodeSession: (value) => decodeSession(baileys, value),

        async prepare(sessionId) {
            await store.load(sessionId);
        },

        cachedGroup(sessionId, jid) {
            return entries.get(sessionId)?.rt.groupCache.get(jid)?.meta;
        },

        attach(session, socket) {
            const previous = entries.get(session.id);
            if (previous) previous.stale = true;
            const entry = {
                sessionId: session.id,
                phone: digits(session.authStore?.creds?.me?.id ?? socket.user?.id),
                socket,
                rt: previous?.rt ?? bot.newRuntime(),
                connected: false,
                stale: false
            };
            entries.set(session.id, entry);
            // prepare() already loaded the settings; this only builds the command API.
            bot.prepare(entry).catch((error) => logger.warn({ err: error }, 'Engine preparation failed'));
            bot.attach(entry);
            return () => {
                entry.stale = true;
                entry.connected = false;
            };
        },

        onConnection(session, update) {
            const entry = entries.get(session.id);
            if (!entry) return;
            if (update.connection === 'close') entry.connected = false;
            if (update.connection !== 'open') return;
            entry.connected = true;
            entry.connectedAt = Date.now();
            entry.phone = digits(session.authStore?.creds?.me?.id ?? entry.socket.user?.id);
            // Resolve the channel header now so the first command does not wait for it.
            entry.api?.channelInfo().catch(() => {});
            sendWelcome(entry, session).catch((error) =>
                logger.warn({ err: error, sessionId: session.id }, 'Could not send the welcome message')
            );
        },

        async purge(sessionId) {
            const entry = entries.get(sessionId);
            if (entry) entry.stale = true;
            entries.delete(sessionId);
            await store.purge(sessionId);
        },

        async shutdown() {
            clearInterval(ticker);
            await store.flushAll();
        }
    };
}
