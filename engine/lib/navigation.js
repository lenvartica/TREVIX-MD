/* (c) DECAN KONNECT - Lenny. All rights reserved. */
"use strict";
// Navigation buttons. Ids are "cmd:<command>", so a tap runs through the normal
// pipeline and permissions, cooldowns and session routing are checked again.
const NAVIGATION = {
  ping: ["menu", "refresh", "settings", "fork"],
  alive: ["menu", "refresh", "settings", "fork"],
  repo: ["menu", "refresh", "settings", "fork"],
  info: ["menu", "refresh", "settings", "fork"],
  uptime: ["menu", "refresh", "settings", "fork"],
  system: ["menu", "refresh", "settings", "fork"],
  owner: ["menu", "fork"],
  help: ["menu"],
};

const button = (label, command) => ({
  name: "quick_reply",
  buttonParamsJson: JSON.stringify({ display_text: label, id: `cmd:${command}` }),
});

const enabled = (t) =>
  String(t.var?.("BUTTON_MENUS") ?? "on").toLowerCase() !== "off" && typeof t.sendInteractive == "function";

const toButtons = (name, actions) =>
  actions.map((a) =>
    a === "refresh"
      ? button("🔄 Refresh", name)
      : a === "settings"
        ? button("⚙️ Settings", "menu toggles")
        : a === "fork"
          ? button("🍴 Fork", "fork")
          : button("🏠 Main Menu", "menu"),
  );

// A separate button message, only for replies that cannot carry buttons (e.g. a contact card).
async function sendNavigation(t, name, actions = NAVIGATION[name]) {
  if (!actions || !enabled(t)) return;
  try {
    await t.sendInteractive({ body: `🏠 Send *${t.prefix ?? "."}menu* for the main menu`, buttons: toButtons(name, actions), image: false });
  } catch (error) {
    t.logger?.warn?.({ command: name, error: error?.message }, "Navigation buttons failed");
  }
}

// Runs a command and puts the buttons on its own last reply, as one message.
// The reply is held back until the command finishes. A failed command gets no buttons.
async function runWithButtons(t, name, run, rest) {
  if (!enabled(t)) return run(t, ...rest);
  let held = null,
    hasButtons = false;
  const flush = async () => {
    const h = held;
    held = null;
    if (h) await h.plain();
  };
  const hold = async (next) => {
    await flush();
    held = next;
  };
  const context = Object.create(t);
  context.reply = (text, opts = {}) =>
    hold({ body: () => (t.frame ? t.frame(text, opts.title) : text), plain: () => t.reply(text, opts) });
  context.send = (content = {}, opts) => {
    // Edits and media are delivered untouched.
    if (typeof content.text != "string" || content.edit) return t.send(content, opts);
    return hold({
      body: () => (content.noFrame || !t.frame ? content.text : t.frame(content.text, content.title)),
      plain: () => t.send(content, opts),
    });
  };
  context.sendInteractive = async (message) => {
    const sent = await t.sendInteractive(message);
    hasButtons = true;
    return sent;
  };

  let result;
  try {
    result = await run(context, ...rest);
  } catch (error) {
    await flush();
    throw error;
  }
  if (hasButtons) await flush();
  else if (held) {
    try {
      await t.sendInteractive({ body: held.body(), buttons: toButtons(name, NAVIGATION[name]) });
    } catch (error) {
      t.logger?.warn?.({ command: name, error: error?.message }, "Navigation buttons failed");
      await held.plain();
    }
  } else await sendNavigation(t, name);
  return result;
}

function attach(registry) {
  for (const key of Object.keys(NAVIGATION)) {
    const command = registry.get(key);
    if (!command || command.navigation) continue;
    const run = command.run;
    command.navigation = true;
    // "info", "uptime" and "system" are aliases, so look the buttons up by the key they are listed under.
    command.run = (t, ...rest) => runWithButtons(t, NAVIGATION[command.name] ? command.name : key, run, rest);
  }
}

module.exports = { NAVIGATION, attach, sendNavigation, runWithButtons };
