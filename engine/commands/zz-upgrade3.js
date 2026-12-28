/* (c) 𝔇𝔢𝔠𝔞𝔫 𝔎𝔬𝔫𝔫𝔢𝔠𝔱 - Lenny. All rights reserved. */
"use strict";
/** Group call link, one-line group timer and welcome preview. */
const { UserError } = require("../lib/util");

const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;

module.exports = ({ def, alias }) => {
  alias("antigstatus", "antigcstatus");

  def(["gccall", "groupcall"], { cat: "group", group: true, admin: true, usage: "gccall [video]", desc: "Post a call link and mention everyone." }, async (e) => {
    if (!e.cooldown(300, `gccall:${e.chat}`)) throw new UserError("A call link was posted here in the last 5 minutes.");
    const type = /^video$/i.test(e.argv[0] || "") ? "video" : "audio";
    const token = await e.sock.createCallLink(type);
    if (!token) throw new UserError("WhatsApp did not return a call link. Try again later.");
    const meta = await e.group(true);
    return e.send({
      text: `📞 Group ${type} call. Tap to join:\nhttps://call.whatsapp.com/${type === "video" ? "video" : "voice"}/${token}`,
      mentions: meta.participants.map((p) => p.id),
      noFrame: true,
    });
  });

  def("grouptimer", { cat: "group", group: true, admin: true, botAdmin: true, usage: "grouptimer <open> <close> | off", desc: "Open and close the group daily, e.g. grouptimer 06:00 22:00." }, async (e) => {
    const [open = "", close = ""] = e.argv;
    const off = /^off$/i.test(open);
    if (open && !off && !(TIME.test(open) && TIME.test(close) && open !== close))
      throw new UserError(`Use *${e.prefix}grouptimer 06:00 22:00* or *${e.prefix}grouptimer off*`);
    if (open)
      e.update("groupHours", {}, (saved) => {
        if (off) delete saved[e.chat];
        else saved[e.chat] = { open: open.padStart(5, "0"), close: close.padStart(5, "0") };
      });
    const hours = e.get("groupHours", {})[e.chat];
    return e.reply(hours ? `🔓 Opens: ${hours.open || "not set"}\n🔒 Closes: ${hours.close || "not set"}\nTimezone: ${e.tz()}` : "The group timer is off.", { title: "Group timer" });
  });

  def(["welcometest", "testwelcome"], { cat: "group", group: true, admin: true, desc: "Preview this group's welcome message." }, async (e) => {
    const saved = e.get(`welcome:${e.chat}`, null);
    if (!saved?.text) throw new UserError(`Set one first with *${e.prefix}welcome*`);
    const meta = await e.group(true);
    const text = saved.text
      .replace(/\{user\}/g, `@${e.jidUser(e.sender)}`)
      .replace(/\{group\}/g, meta.subject || "the group")
      .replace(/\{count\}/g, String(meta.participants.length))
      .replace(/\{desc\}/g, meta.desc || "");
    return e.send({ text: `${text}${saved.on ? "" : "\n\n(Welcome is currently off.)"}`, mentions: [e.sender], noFrame: true });
  });
};
