"use strict";
/** v1.2.0: fonts, live games, sticker packs, the join-in VCF and a few everyday tools. */
const crypto = require("crypto");
const fonts = require("../lib/fonts");
const hosting = require("../lib/hosting");
const links = require("../lib/links");
const changelog = require("../lib/changelog");
const U = require("../lib/util");
const { UserError, bold } = U;

const PACK_SIZE = 20;
const VCF_SIZE = 50;

const phoneJid = (e) => {
  const k = e.msg.key;
  return [k.participantAlt, k.participant, k.remoteJidAlt, k.remoteJid].find((j) => String(j).endsWith("@s.whatsapp.net"));
};
const needRepo = () => {
  if (!hosting.repo) throw new UserError("This needs the server database.");
  return hosting.repo;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function vcard({ name, phone }) {
  const safe = String(name).replace(/[\r\n;,\\]/g, " ").trim().slice(0, 60) || phone;
  return `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${safe} (TXD)\r\nTEL;TYPE=CELL;waid=${phone}:+${phone}\r\nEND:VCARD\r\n`;
}

async function exportGroup(e) {
  if (!e.isOwner && !(await e.admin())) throw new UserError("Only group admins can export the group contacts.");
  const meta = await e.group(true);
  const mine = new Set(e.botIds());
  const seen = new Map();
  let hidden = 0;
  for (const p of meta.participants) {
    if (e.pids(p).some((id) => mine.has(id))) continue;
    const jid = [p.phoneNumber, p.jid, p.id].map(String).find((j) => j.endsWith("@s.whatsapp.net"));
    if (!jid) hidden += 1;
    else seen.set(e.jidUser(jid), p.name || p.notify);
  }
  if (!seen.size) throw new UserError("WhatsApp is hiding every number in this group, so there is nothing to export.");
  const cards = [...seen].map(([phone, name], n) => vcard({ phone, name: name || `${meta.subject} ${n + 1}` }));
  await e.doc(Buffer.from(cards.join(""), "utf8"), `${String(meta.subject || "group").replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "group"}.vcf`, "text/vcard", {
    caption: `📇 ${seen.size} contacts from ${meta.subject}${hidden ? ` (${hidden} hidden by WhatsApp)` : ""}`,
  });
}

const sending = new Set();
/** Posts sealed packs to the bot's channel. The linked account must be an admin there. */
async function flushPacks(e) {
  if (sending.has(e.sid)) return 0;
  sending.add(e.sid);
  let done = 0;
  try {
    const repo = needRepo();
    const channel = await e.channelInfo();
    if (!channel?.jid) throw new Error("channel not found");
    const rows = await repo.unsentStickers(e.sid);
    const packs = new Map();
    for (const row of rows) packs.set(row.pack, [...(packs.get(row.pack) ?? []), row]);
    for (const [number, items] of packs) {
      const name = `꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ Pack #${number}`;
      const content = {
        stickerPack: {
          name,
          publisher: "꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂",
          cover: items[0].data,
          stickers: items.map((item) => ({ data: item.data })),
        },
      };
      try {
        await e.sendTo(channel.jid, content);
      } catch (error) {
        // Channels may refuse packs: deliver it to the owner's own chat instead.
        e.logger.warn({ error: error.message }, "Channel refused the sticker pack, sending it to the linked number");
        await e.sendTo(`${e.phone}@s.whatsapp.net`, content);
      }
      for (const item of items) await repo.markStickerSent(item.id);
      done += items.length;
      await sleep(Number(process.env.STICKER_DELAY_MS ?? 1500));
    }
  } finally {
    sending.delete(e.sid);
  }
  return done;
}

module.exports = ({ def, hooks }) => {
  hooks.push({
    name: "stickerCollect",
    priority: 90,
    async run(e) {
      if (!e.isGroup || !hosting.repo) return false;
      const listed = e.get("stickerGroups", []).includes(e.chat);
      if (!listed && (!e.get("stickerAll", true) || e.get("stickerOff", []).includes(e.chat))) return false;
      const node = e.unwrap(e.msg.message)?.stickerMessage;
      if (!node || node.isAvatar || Number(node.fileLength || 0) > 1024 * 1024) return false;
      if (!listed) {
        // Tell the group once before anything from it is saved.
        e.set("stickerGroups", [...e.get("stickerGroups", []), e.chat]);
        await e.reply(
          `🎴 Stickers sent here from now on are saved and posted in packs of ${PACK_SIZE} to the public channel:\n${links.CHANNEL_URL}\n\nAdmins can stop it with *${e.prefix}stickerpack off*.`,
        );
        return false;
      }
      // Collection runs in the background so replies stay quick.
      (async () => {
        const data = await e.download({ key: e.msg.key, message: e.msg.message });
        const hash = crypto.createHash("sha256").update(data).digest("hex");
        if (!(await hosting.repo.addSticker(e.sid, hash, data))) return;
        if (await hosting.repo.sealStickerPack(e.sid, PACK_SIZE)) await flushPacks(e);
      })().catch((error) => e.logger.warn({ error: error.message }, "Sticker collection failed"));
      return false;
    },
  });

  def(
    ["stickerpack", "packs"],
    { since: "1.2.0", cat: "sticker", group: true, public: true, usage: "stickerpack on|off|all|status|send", desc: "Let this group's stickers go into channel packs of 20." },
    async (e) => {
      const repo = needRepo();
      const action = (e.argv[0] || "status").toLowerCase();
      const groups = e.get("stickerGroups", []);
      if (action === "all") {
        if (!e.isOwner) throw new UserError("Owner only.");
        const on = (e.argv[1] || "on").toLowerCase() !== "off";
        e.set("stickerAll", on);
        if (!on) e.set("stickerGroups", []);
        return e.reply(
          on
            ? "🎴 Collecting from all groups. Each group gets one notice with its first sticker, and its admins can opt out."
            : "🎴 Sticker collection is now OFF in every group.",
        );
      }
      if (action === "on" || action === "off") {
        if (!e.isOwner && !(await e.admin())) throw new UserError("Only group admins can change this.");
        const next = groups.filter((j) => j !== e.chat);
        if (action === "on") next.push(e.chat);
        e.set("stickerGroups", next);
        const off = e.get("stickerOff", []).filter((j) => j !== e.chat);
        e.set("stickerOff", action === "off" ? [...off, e.chat] : off);
        return e.reply(
          action === "on"
            ? `🎴 Sticker packs are ON.\n\nStickers sent in this group from now on are saved and, every ${PACK_SIZE}, posted to the public channel:\n${links.CHANNEL_URL}\n\nAdmins can stop it with *${e.prefix}stickerpack off*.`
            : "🎴 Sticker packs are OFF for this group.",
        );
      }
      if (action === "send") {
        if (!e.isOwner) throw new UserError("Owner only.");
        const sent = await flushPacks(e).catch(() => {
          throw new UserError("Could not post to the channel. This WhatsApp must be a channel admin.");
        });
        return e.reply(`📢 Sent ${sent} stickers to the channel.`);
      }
      const c = await repo.stickerCounts(e.sid);
      return e.reply(
        `🎴 This group: ${bold(groups.includes(e.chat) ? "ON" : "OFF")}\n📦 Packs made: ${c.packs}\n⏳ Next pack: ${c.waiting}/${PACK_SIZE}\n📮 Waiting to post: ${c.unsent}`,
      );
    },
  );

  def(
    "vcf",
    { since: "1.2.0", cat: "community", public: true, usage: "vcf (in a group, admins) | vcf join [name] | leave | status", desc: `Save all group contacts as a VCF, or join a shared list released at ${VCF_SIZE}.` },
    async (e) => {
      if (e.isGroup && /^(|all|group|export)$/i.test(e.argv[0] || "")) return exportGroup(e);
      const repo = needRepo();
      const action = (e.argv[0] || "status").toLowerCase();
      const { round, members } = await repo.vcfRound(e.sid);
      const jid = phoneJid(e);
      const phone = jid ? jid.split(/[:@]/)[0] : null;
      if (action === "join") {
        if (!phone) throw new UserError("I cannot read your number here. Send this command to me in a private chat.");
        const name = e.argv.slice(1).join(" ") || e.name || phone;
        const full = members.length >= VCF_SIZE;
        const current = full ? round + 1 : round;
        await repo.vcfAdd(e.sid, current, phone, name.slice(0, 60));
        const list = (await repo.vcfRound(e.sid)).members;
        await e.reply(
          `✅ Added to VCF #${current} (${list.length}/${VCF_SIZE}).\nYour name and number will be shared with the other members when it fills. Leave before then with *${e.prefix}vcf leave*.`,
        );
        if (list.length < VCF_SIZE || e.get("vcfReleased") === current) return;
        e.set("vcfReleased", current);
        const file = Buffer.from(list.map(vcard).join(""), "utf8");
        for (const member of list) {
          await e
            .sendTo(`${member.phone}@s.whatsapp.net`, {
              document: file,
              mimetype: "text/vcard",
              fileName: `TrevixXD-VCF-${current}.vcf`,
              caption: `📇 VCF #${current} is full. Open the file to save all ${list.length} contacts.`,
            })
            .catch((error) => e.logger.warn({ error: error.message }, "VCF delivery failed"));
          await sleep(Number(process.env.VCF_DELAY_MS ?? 2000));
        }
        return;
      }
      if (action === "leave") {
        const removed = phone && members.length < VCF_SIZE && (await repo.vcfRemove(e.sid, round, phone));
        return e.reply(removed ? "👋 Removed from the list." : "You are not on the open list.");
      }
      const count = members.length >= VCF_SIZE ? 0 : members.length;
      return e.reply(`📇 VCF list: ${bold(`${count}/${VCF_SIZE}`)}\nJoin with *${e.prefix}vcf join YourName*. Only people who join are included.`);
    },
  );

  def(
    ["botfont", "setfont"],
    { since: "1.2.0", cat: "vars", usage: "botfont <name|number|off> [all]", desc: "Change the font the bot writes in." },
    async (e) => {
      if (!e.isOwner) throw new UserError("Only the owner can change the bot font.");
      const [name, scope] = e.argv.map((v) => v.toLowerCase());
      if (!name) {
        const rows = fonts.list().map((f) => `${f.n}. ${f.fn(f.label)}  (${f.id})`);
        return e.plain(`🔤 ${rows.join("\n")}\n\nUse *${e.prefix}botfont fraktur* for headings, *${e.prefix}botfont fraktur all* for every word, or *${e.prefix}botfont off*.`, { noFont: true });
      }
      const font = name === "off" ? null : fonts.find(name === "fraktur" ? "boldfraktur" : name);
      if (name !== "off" && !font) throw new UserError(`Unknown font. See the list with ${e.prefix}botfont`);
      e.update("vars", {}, (vars) => {
        vars.BOT_FONT = font ? font.id : "off";
        vars.BOT_FONT_SCOPE = scope === "all" ? "all" : "headings";
      });
      return e.reply(`✅ ${bold("Bot font")}: ${font ? font.fn(font.label) : "plain"}${scope === "all" ? " (all words)" : ""}`);
    },
  );

  def(["updates", "whatisnew"], { since: "1.2.0", cat: "bot", public: true, desc: "What changed in this version." }, async (e) => {
    const [latest] = changelog;
    return e.reply(`🚀 ${bold(`v${latest.version} — ${latest.title}`)}\n\n${latest.changes.map((c) => `◈ ${c}`).join("\n")}`);
  });

  def("daysuntil", { since: "1.2.0", cat: "tools", public: true, usage: "daysuntil 2027-01-01", desc: "Days left until a date." }, async (e) => {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(e.argv[0] || "");
    const target = m && Date.UTC(+m[1], +m[2] - 1, +m[3]);
    if (!m || new Date(target).toISOString().slice(0, 10) !== m[0]) throw new UserError(`Use ${e.prefix}daysuntil YYYY-MM-DD`);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: e.tz() });
    const days = Math.round((target - Date.parse(today)) / 86400000);
    return e.reply(days === 0 ? "📅 That is today!" : days > 0 ? `📅 ${days} day(s) to go.` : `📅 That was ${-days} day(s) ago.`);
  });

  def("fuelcost", { since: "1.2.0", cat: "tools", public: true, usage: "fuelcost <km> <km-per-litre> <price-per-litre>", desc: "Fuel needed and its cost for a trip." }, async (e) => {
    const [km, rate, price] = e.argv.map(Number);
    if (![km, rate, price].every((n) => Number.isFinite(n) && n > 0)) throw new UserError(`Example: ${e.prefix}fuelcost 120 12 180`);
    const litres = km / rate;
    return e.reply(`⛽ ${litres.toFixed(1)} litres\n💵 Cost: ${Math.ceil(litres * price).toLocaleString("en-US")}`);
  });
};
module.exports.vcard = vcard;
