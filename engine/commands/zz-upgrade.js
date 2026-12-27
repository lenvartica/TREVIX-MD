/* (c) 𝔇𝔢𝔠𝔞𝔫 𝔎𝔬𝔫𝔫𝔢𝔠𝔱 - Lenny. All rights reserved. */
"use strict";
/** Fork buttons, bot setup panel, copy button, approve all and add-from-VCF. */
const { UserError, bold } = require("../lib/util");
const OFFICIAL = require("../lib/repo");

const MAX_ADD = 100;
const BATCH = 5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const buttonsOn = (e) => String(e.var("BUTTON_MENUS") ?? "on").toLowerCase() !== "off";
const button = (name, params) => ({ name, buttonParamsJson: JSON.stringify(params) });

/** Numbers in a vCard file. Numbers without a country code cannot be added, so they are counted. */
function vcfNumbers(text) {
  const numbers = new Set();
  let skipped = 0;
  for (const card of String(text).replace(/\r?\n[ \t]/g, "").split(/END:VCARD/i)) {
    for (const [, params, value] of card.matchAll(/^(?:[\w-]+\.)?TEL([^:\r\n]*):(.+)$/gim)) {
      const waid = /waid=(\d+)/i.exec(params)?.[1];
      const raw = value.trim().replace(/^tel:/i, "");
      let digits = waid || raw.replace(/\D/g, "");
      if (!waid && raw.startsWith("00")) digits = digits.slice(2);
      else if (!waid && !raw.startsWith("+") && digits.startsWith("0")) digits = "";
      if (digits.length >= 8 && digits.length <= 15) numbers.add(digits);
      else skipped += 1;
    }
  }
  return { numbers: [...numbers], skipped };
}

async function quotedVcf(e) {
  const q = e.quoted?.message && e.unwrap(e.quoted.message);
  if (q?.contactMessage) return q.contactMessage.vcard;
  if (q?.contactsArrayMessage) return q.contactsArrayMessage.contacts.map((c) => c.vcard).join("\n");
  const doc = q?.documentMessage;
  if (doc && (/vcard/i.test(doc.mimetype || "") || /\.vcf$/i.test(doc.fileName || ""))) {
    if (Number(doc.fileLength || 0) > 2 * 1024 * 1024) throw new UserError("That VCF is larger than 2 MB.");
    return (await e.media())?.buffer?.toString("utf8");
  }
  return null;
}

module.exports = ({ def, registry }) => {
  def(["addvcf", "vcfadd"], { cat: "group", group: true, admin: true, botAdmin: true, usage: "addvcf (reply to a .vcf file or contact)", desc: "Add the people in a VCF to this group." }, async (e) => {
    const text = await quotedVcf(e);
    if (!text) throw new UserError(`Reply to a .vcf file or a shared contact with *${e.prefix}addvcf*`);
    const { numbers, skipped } = vcfNumbers(text);
    const meta = await e.group(true);
    const present = new Set(meta.participants.flatMap((p) => e.pids(p)));
    for (const id of e.botIds()) present.add(id);
    const fresh = numbers.filter((n) => !present.has(n));
    const todo = fresh.slice(0, MAX_ADD);
    if (!todo.length) return e.reply(numbers.length ? "Everyone in that file is already here." : "No numbers with a country code were found in that file.", { title: "Add from VCF" });
    await e.react("⏳");
    const count = { added: 0, already: 0, invited: 0, failed: 0 };
    let code = null;
    let stopped = "";
    for (let k = 0; k < todo.length && !stopped; k += BATCH) {
      if (k) await sleep(Number(process.env.VCF_ADD_DELAY_MS ?? 4000));
      let results;
      try {
        results = await e.sock.groupParticipantsUpdate(e.chat, todo.slice(k, k + BATCH).map((n) => `${n}@s.whatsapp.net`), "add");
      } catch (error) {
        stopped = `\n⚠️ WhatsApp stopped the run: ${error.message}. Try again later.`;
        break;
      }
      for (const r of results) {
        const status = String(r.status);
        if (status === "200") count.added += 1;
        else if (status === "409") count.already += 1;
        else if ((status === "403" || status === "408") && r.jid) {
          try {
            code ||= await e.sock.groupInviteCode(e.chat);
            await e.sendTo(r.jid, { text: `You're invited to join ${meta.subject}: https://chat.whatsapp.com/${code}` });
            count.invited += 1;
          } catch {
            count.failed += 1;
          }
        } else count.failed += 1;
      }
    }
    const left = fresh.length - todo.length;
    await e.reply(
      `✅ Added: ${count.added}\n📩 Invite link sent: ${count.invited}\nℹ️ Already here: ${numbers.length - fresh.length + count.already}\n❌ Failed: ${count.failed}` +
        (skipped ? `\n⏭️ Skipped (no country code): ${skipped}` : "") +
        (left ? `\n📋 ${left} left over (limit ${MAX_ADD} per run, to lower the ban risk).` : "") +
        stopped,
      { title: "Add from VCF" },
    );
  });

  def("approveall", { cat: "group", group: true, admin: true, botAdmin: true, desc: "Approve every pending join request." }, async (e) => {
    const context = Object.create(e);
    context.argv = ["all"];
    context.args = "all";
    return registry.get("approve").run(context);
  });

  def(["fork", "forkbot"], { cat: "bot", public: true, desc: "Buttons to fork and star the bot." }, async (e) => {
    const body = `🍴 ${bold("Fork " + e.BOT_NAME)}\nMake your own copy, then deploy it.\n\n🔗 ${OFFICIAL.REPO_URL || e.CHANNEL_URL}\n\nSend *${e.prefix}menu* for the main menu.`;
    if (OFFICIAL.REPO && buttonsOn(e)) {
      try {
        // WhatsApp will not draw link buttons mixed with quick replies, so only links here.
        return await e.sendInteractive({
          body,
          buttons: [
            button("cta_url", { display_text: "🍴 Fork", url: OFFICIAL.FORK_URL }),
            button("cta_url", { display_text: "⭐ Star", url: OFFICIAL.STAR_URL }),
            button("cta_copy", { display_text: "📋 Copy repo link", copy_code: OFFICIAL.REPO_URL }),
          ],
        });
      } catch (error) {
        e.logger.warn({ error: error.message }, "Fork buttons failed");
      }
    }
    return e.reply(body);
  });

  def(["botsettings", "botsetup", "control"], { cat: "vars", owner: true, core: true, desc: "Tap-to-change panel for the bot's settings." }, async (e) => {
    const p = e.prefix;
    const state = (key) => (String(e.var(key) ?? "on").toLowerCase() === "off" ? "off" : "on");
    const flip = (key, label, note = "") => ({ title: `${state(key) === "on" ? "✅" : "❌"} ${label}`, description: `Tap to turn ${state(key) === "on" ? "off" : "on"}${note}`, id: `cmd:setvar ${key}:${state(key) === "on" ? "off" : "on"}` });
    const body = `Prefix: ${bold(p || "none")}\nMode: ${bold(String(e.var("MODE")))}\nButtons: ${state("BUTTON_MENUS")}\nThumbnail: ${state("THUMBNAIL")}\nChannel card: ${state("REPLY_IMAGE")}\nChannel forward: ${state("CHANNEL_FORWARD")}`;
    if (!buttonsOn(e)) return e.reply(`${body}\n\nTurn buttons back on with *${p}setvar BUTTON_MENUS:on*`, { title: "Bot setup" });
    const sections = [
      { title: "Prefix", rows: [".", "!", "#", "/", "none"].map((v) => ({ title: v === "none" ? "No prefix" : `Prefix ${v}`, id: `cmd:setprefix ${v}` })) },
      { title: "Mode", rows: [{ title: "🌍 Public", id: "cmd:mode public" }, { title: "🔒 Private", id: "cmd:mode private" }] },
      { title: "Look", rows: [flip("THUMBNAIL", "Thumbnail"), flip("REPLY_IMAGE", "Channel card"), flip("CHANNEL_FORWARD", "Channel forward"), flip("BUTTON_MENUS", "Buttons", ` (undo: setvar BUTTON_MENUS:on)`)] },
      { title: "More", rows: [{ title: "⚙️ Feature switches", id: "cmd:menu toggles" }, { title: "🍴 Fork", id: "cmd:fork" }, { title: "🏠 Main Menu", id: "cmd:menu" }] },
    ];
    return e.sendInteractive({ body: e.frame(body, "🛠️ Bot setup"), buttons: [button("single_select", { title: "🛠️ Change", sections })] });
  });

  def("copy", { cat: "tools", public: true, usage: "copy <text> (or reply)", desc: "Put text behind a Copy button." }, async (e) => {
    const text = String(e.input()).trim();
    if (!text) throw new UserError(`Send *${e.prefix}copy your text* or reply to a message.`);
    if (buttonsOn(e)) {
      try {
        return await e.sendInteractive({ body: text, image: false, buttons: [button("cta_copy", { display_text: "📋 Copy", copy_code: text })] });
      } catch (error) {
        e.logger.warn({ error: error.message }, "Copy button failed");
      }
    }
    return e.plain(text);
  });
};
module.exports.vcfNumbers = vcfNumbers;
