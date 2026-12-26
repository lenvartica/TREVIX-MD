"use strict";
const { GROUP_URL } = require("../lib/links");

module.exports = ({ def }) => {
  def(
    ["trevixgroup", "wagroup"],
    { cat: "community", public: true, desc: "Join the official WhatsApp group." },
    async (e) => {
      await e.reply(`👥 *꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ COMMUNITY GROUP*\n\n🔗 ${GROUP_URL}\n\n📢 Channel: ${e.CHANNEL_URL}`, {
        title: "Community",
      });
    },
  );
};
