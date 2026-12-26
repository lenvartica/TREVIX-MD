/* (c) 𝔇𝔢𝔠𝔞𝔫 𝔎𝔬𝔫𝔫𝔢𝔠𝔱 - Lenny. All rights reserved. */
"use strict";
module.exports = ({ def }) => {
  const number = (jid) => String(jid || "").split("@")[0].split(":")[0];
  def("walink", { cat: "tools", usage: "walink <number> [message]", desc: "Make a click-to-chat link." }, async (e) => {
    const [first = "", ...rest] = e.argv;
    const phone = first.replace(/\D/g, "");
    if (phone.length < 8) return e.reply("Give a number with country code, e.g. .walink 254712345678 Hello");
    const text = rest.join(" ");
    await e.reply(`https://wa.me/${phone}${text ? `?text=${encodeURIComponent(text)}` : ""}`);
  });
  def("groupage", { cat: "group", usage: "groupage", desc: "When this group was created." }, async (e) => {
    if (!e.isGroup) return e.reply("Use this in a group.");
    const meta = await e.sock.groupMetadata(e.chat);
    const days = Math.floor((Date.now() / 1000 - meta.creation) / 86400);
    await e.reply(`📅 *${meta.subject}* was created on ${new Date(meta.creation * 1000).toDateString()} (${days} days ago).`);
  });
  def("picksomeone", { cat: "group", usage: "picksomeone [reason]", desc: "Pick a random group member." }, async (e) => {
    if (!e.isGroup) return e.reply("Use this in a group.");
    const { participants } = await e.sock.groupMetadata(e.chat);
    const id = participants[Math.floor(Math.random() * participants.length)].id;
    await e.send({ text: `🎯 ${e.args || "Picked"}: @${number(id)}`, mentions: [id] });
  });
};
