/* (c) 𝔇𝔢𝔠𝔞𝔫 𝔎𝔬𝔫𝔫𝔢𝔠𝔱 - Lenny. All rights reserved. */
"use strict";
/** Custom thumbnail, daily open/close, slow mode, activity tags and a group button panel. */
const sharp = require("sharp");
const { UserError, bold } = require("../lib/util");

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const WINDOW_MIN = 10;

const clock = (timezone, now) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
};
const minutes = (value) => {
  const [, h, m] = TIME.exec(value);
  return Number(h) * 60 + Number(m);
};

async function runGroupHours(e, now = new Date()) {
  const all = e.get("groupHours", {});
  const { day, minute } = clock(e.tz(), now);
  for (const [chat, hours] of Object.entries(all)) {
    for (const [kind, setting, message] of [
      ["open", "not_announcement", "🔓 The group is now open."],
      ["close", "announcement", "🔒 The group is now closed. Only admins can send messages."],
    ]) {
      if (!hours[kind]) continue;
      const late = (minute - minutes(hours[kind]) + 1440) % 1440;
      const done = `${day} ${hours[kind]}`;
      if (late >= WINDOW_MIN || hours[`${kind}Done`] === done) continue;
      try {
        await e.sock.groupSettingUpdate(chat, setting);
        e.update("groupHours", {}, (saved) => {
          if (saved[chat]) saved[chat][`${kind}Done`] = done;
        });
        await e.sendTo(chat, { text: message });
      } catch (error) {
        e.logger?.warn?.({ command: `${kind}time`, error: error?.message }, "Scheduled group change failed");
      }
    }
  }
}

/** Members who are not admins and not the bot, split by whether they wrote in the last N days. */
async function byActivity(e, days) {
  const meta = await e.group(true);
  const counts = e.store.ref(e.sid, "msgcount:" + e.chat, {});
  const since = Date.now() - days * 864e5;
  const mine = e.botIds();
  const active = [];
  const silent = [];
  for (const p of meta.participants) {
    const ids = e.pids(p);
    if (ids.some((id) => mine.includes(id))) continue;
    const seen = ids.map((id) => counts[id]?.last).find(Boolean);
    (seen >= since ? active : silent).push(p);
  }
  return { active, silent, tracked: counts._since };
}

module.exports = ({ def, hooks, tickers, registry, alias }) => {
  tickers.push({ name: "groupHours", run: (e) => runGroupHours(e) });

  hooks.push({
    name: "slowmode",
    priority: -4,
    async run(e) {
      if (!e.isGroup || e.fromMe || e.isOwner || !e.fresh) return false;
      if (["protocolMessage", "reactionMessage", "pollUpdateMessage"].includes(e.type)) return false;
      const seconds = (e.get("slowmode", {}) || {})[e.chat];
      if (!seconds) return false;
      const last = (e.rt.slow ||= new Map());
      const id = `${e.chat}|${e.senderNum}`;
      if (Date.now() - (last.get(id) || 0) >= seconds * 1000) {
        last.set(id, Date.now());
        return false;
      }
      if ((await e.admin()) || !(await e.botAdmin())) return false;
      await e.sock.sendMessage(e.chat, { delete: e.key }).catch(() => {});
      return true;
    },
  });

  const admin = { cat: "group", group: true, admin: true };
  const powers = { ...admin, botAdmin: true };

  for (const kind of ["open", "close"]) {
    def(`${kind}time`, { ...powers, usage: `${kind}time HH:MM | off`, desc: `${kind === "open" ? "Open" : "Close"} the group at the same time every day.` }, async (e) => {
      const value = (e.argv[0] || "").toLowerCase();
      const current = e.get("groupHours", {})[e.chat] || {};
      if (!value) return e.reply(`Opens: ${current.open || "not set"}\nCloses: ${current.close || "not set"}\nTimezone: ${e.tz()}`, { title: "Group hours" });
      if (value !== "off" && !TIME.test(value)) throw new UserError(`Use 24-hour time, for example *${e.prefix}${kind}time ${kind === "open" ? "06:00" : "22:00"}*`);
      e.update("groupHours", {}, (saved) => {
        const group = (saved[e.chat] ||= {});
        if (value === "off") delete group[kind];
        else group[kind] = value.padStart(5, "0");
      });
      return e.reply(value === "off" ? `Daily ${kind} is off.` : `✅ The group will ${kind} daily at ${bold(value.padStart(5, "0"))} (${e.tz()}).`, { title: "Group hours" });
    });
  }

  def("slowmode", { ...powers, usage: "slowmode <seconds> | off", desc: "Delete messages that members send too quickly." }, async (e) => {
    const value = (e.argv[0] || "").toLowerCase();
    const current = e.get("slowmode", {})[e.chat];
    if (!value) return e.reply(`Slow mode is ${current ? `${current}s` : "off"}.`, { title: "Slow mode" });
    const seconds = value === "off" ? 0 : Number(value);
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > 3600 || (seconds && seconds < 5)) throw new UserError("Use 5 to 3600 seconds, or *off*.");
    e.update("slowmode", {}, (saved) => {
      if (seconds) saved[e.chat] = seconds;
      else delete saved[e.chat];
    });
    return e.reply(seconds ? `🐢 Members can send one message every ${seconds}s. Admins are not limited.` : "Slow mode is off.", { title: "Slow mode" });
  });

  def(["setthumb", "setthumbnail"], { cat: "vars", owner: true, usage: "setthumb (reply to a picture) | setthumb reset", desc: "Change the picture above button replies." }, async (e) => {
    if (/^reset$/i.test(e.argv[0] || "")) {
      e.del("thumb");
      return e.reply("✅ Default thumbnail restored.", { title: "Thumbnail" });
    }
    const media = await e.needMedia("image", `Reply to a picture with *${e.prefix}setthumb*`);
    const image = await sharp(media.buffer).resize(800, 420, { fit: "contain", background: "#000" }).flatten({ background: "#000" }).jpeg({ quality: 80 }).toBuffer();
    e.set("thumb", image.toString("base64"));
    return e.reply(`✅ Thumbnail changed. Send *${e.prefix}ping* to see it.`, { title: "Thumbnail" });
  });

  for (const [name, key, label] of [
    ["tagactive", "active", "Active"],
    ["tagsilent", "silent", "Silent"],
  ]) {
    def(name, { ...admin, usage: `${name} [days]`, desc: `Mention members who ${key === "active" ? "wrote" : "have not written"} in the last N days (default 7).` }, async (e) => {
      const days = Math.min(Math.max(Number(e.argv[0]) || 7, 1), 365);
      const result = await byActivity(e, days);
      if (!result.tracked) return e.reply("I have not counted any messages here yet.");
      const list = result[key].slice(0, 200);
      if (!list.length) return e.reply(`No ${label.toLowerCase()} members found.`);
      return e.send({
        text: `📣 ${label} members (${days} days), counted since ${new Date(result.tracked).toDateString()}\n\n${list.map((p) => `@${e.jidUser(p.id)}`).join(" ")}`,
        mentions: list.map((p) => p.id),
        noFrame: true,
      });
    });
  }

  def(["gpanel", "grouppanel"], { ...admin, desc: "Buttons for common group actions." }, async (e) => {
    const rows = [
      ["🔓 Open group", "open"],
      ["🔒 Close group", "close"],
      ["🏆 Top members", "topmembers"],
      ["😴 Inactive list", "inactive"],
      ["🐢 Slow mode 30s", "slowmode 30"],
      ["🐇 Slow mode off", "slowmode off"],
      ["📥 Join requests", "approve list"],
      ["📇 Save contacts", "vcf"],
      ["🛡️ Guards", "menu toggles"],
    ].filter(([, command]) => registry.has(command.split(" ")[0]));
    if (String(e.var("BUTTON_MENUS") ?? "on").toLowerCase() === "off") return e.reply(rows.map(([title, command]) => `${title}: ${e.prefix}${command}`).join("\n"), { title: "Group panel" });
    return e.sendInteractive({
      body: e.frame("Pick an action for this group.", "🧰 Group panel"),
      buttons: [{ name: "single_select", buttonParamsJson: JSON.stringify({ title: "🧰 Actions", sections: [{ title: "Group", rows: rows.map(([title, command]) => ({ title, id: `cmd:${command}` })) }] }) }],
    });
  });

  alias("msgs", "topmembers");
  def("kickinactive", { ...powers, usage: "kickinactive [days]", desc: "Remove members silent for N days (default 7), 20 per run." }, async (e) => {
    const context = Object.create(e);
    context.argv = ["kick", e.argv[0] || "7"];
    context.args = context.argv.join(" ");
    return registry.get("inactive").run(context);
  });
};
module.exports.runGroupHours = runGroupHours;
