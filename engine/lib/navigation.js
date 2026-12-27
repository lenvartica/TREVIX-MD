/* (c) DECAN KONNECT - Lenny. All rights reserved. */
"use strict";
// Navigation buttons. Ids are "cmd:<command>", so a tap runs through the normal
// pipeline and permissions, cooldowns and session routing are checked again.
const NAVIGATION = {
  ping: ["menu", "refresh"],
  alive: ["menu", "refresh"],
  repo: ["menu", "refresh"],
  info: ["menu", "refresh"],
  uptime: ["menu", "refresh"],
  system: ["menu", "refresh"],
  owner: ["menu"],
  about: ["menu"],
  help: ["menu"],
};

const button = (label, command) => ({
  name: "quick_reply",
  buttonParamsJson: JSON.stringify({ display_text: label, id: `cmd:${command}` }),
});

async function sendNavigation(t, name, actions = NAVIGATION[name], extra = []) {
  if (!actions) return;
  if (String(t.var?.("BUTTON_MENUS") ?? "on").toLowerCase() === "off" || typeof t.sendInteractive != "function") return;
  const buttons = actions.map((a) => (a === "refresh" ? button("🔄 Refresh", name) : button("🏠 Main Menu", "menu")));
  try {
    // The text stays useful on phones that do not draw buttons.
    await t.sendInteractive({ body: `🏠 Send *${t.prefix || "."}menu* for the main menu`, buttons: [...extra, ...buttons] });
  } catch (error) {
    t.logger?.warn?.({ command: name, error: error?.message }, "Navigation buttons failed");
  }
}

// Adds the buttons after a command's own reply. A failed command gets none.
function attach(registry) {
  for (const name of Object.keys(NAVIGATION)) {
    const command = registry.get(name);
    if (!command || command.navigation) continue;
    const run = command.run;
    command.navigation = true;
    command.run = async (t, ...rest) => {
      const result = await run(t, ...rest);
      await sendNavigation(t, command.name, NAVIGATION[name]);
      return result;
    };
  }
}

module.exports = { NAVIGATION, attach, sendNavigation };
