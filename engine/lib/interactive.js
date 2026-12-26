/* (c) 𝔇𝔢𝔠𝔞𝔫 𝔎𝔬𝔫𝔫𝔢𝔠𝔱 - Lenny. All rights reserved. */
"use strict";
var d = Object.defineProperty;
var o = (e, t) => d(e, "name", { value: t, configurable: !0 });
const MAX_ROWS = 10;
async function sendMenu(e, { body: t, title: s, rows: n, image }) {
  if (!Array.isArray(n) || !n.length) throw new Error("sendMenu needs at least one row.");
  if (n.length > 10) throw new Error("sendMenu supports at most 10 rows.");
  if (String(e.var?.("BUTTON_MENUS") ?? "on").toLowerCase() === "off" || typeof e.sendInteractive != "function")
    return sendFallback(e, { body: t, rows: n });
  // Numbers stay as a fallback for WhatsApp versions that do not draw buttons.
  const hint = n.map((row, i) => `${i + 1} ${row.title}`).join("  •  ");
  const buttons = n.map((row) => ({
    name: "quick_reply",
    buttonParamsJson: JSON.stringify({ display_text: String(row.title).slice(0, 24), id: row.id }),
  }));
  try {
    const sent = await e.sendInteractive({ body: `${t}\n\n_Tap a button, or reply with a number:_\n${hint}`, title: s, buttons, image });
    if (!sent?.key?.id) throw new Error("Interactive menu was not accepted by this session.");
    return "interactive";
  } catch (error) {
    e.logger?.warn?.({ command: "music", error: error?.message }, "Buttons failed; using a numbered menu.");
    return sendFallback(e, { body: t, rows: n });
  }
}
o(sendMenu, "sendMenu");
async function sendFallback(e, { body: t, rows: s }) {
  const l = s.map((n, r) => `*${r + 1}.* ${n.title}${n.description ? ` — ${n.description}` : ""}`).join(`
`);
  return (
    await e.reply(`${t}

${l}

Reply with the number of your choice.`),
    "fallback"
  );
}
o(sendFallback, "sendFallback");
async function sendButtons(e, { body: t, title: s, buttons: l }) {
  const n = (l || []).slice(0, 4),
    r = e.prefix || ".",
    c = o(
      () =>
        e.reply(
          `${t}

${n.map(
  (a) =>
    `▫️ *${r}${a.cmd.split(" ")[0]}*${a.cmd.includes(" ") ? " " + a.cmd.split(" ").slice(1).join(" ") : ""} — ${a.label}`,
).join(`
`)}`,
          { title: s },
        ),
      "fallback",
    );
  if (
    !n.length ||
    String(e.var?.("BUTTON_MENUS") ?? "on").toLowerCase() === "off" ||
    typeof e.sendInteractive != "function"
  )
    return await c(), "fallback";
  try {
    if (
      !(
        await e.sendInteractive({
          body: e.frame ? e.frame(t, s) : t,
          buttons: n.map((i) => ({
            name: "quick_reply",
            buttonParamsJson: JSON.stringify({ display_text: String(i.label).slice(0, 24), id: "cmd:" + i.cmd }),
          })),
        })
      )?.key?.id
    )
      throw new Error("Buttons were not accepted by this session.");
    return "interactive";
  } catch (a) {
    return (
      e.logger?.warn?.(
        { event: "buttons_fallback", error: a?.message },
        "Button message failed — sent plain text instead.",
      ),
      await c(),
      "fallback"
    );
  }
}
o(sendButtons, "sendButtons"), (module.exports = { sendMenu, sendButtons, MAX_ROWS: 10 });
