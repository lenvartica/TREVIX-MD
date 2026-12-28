"use strict";
/** Server-wide command switches set from the admin panel. */
let rules = {};
const used = new Map();
module.exports = {
  load: (saved) => { rules = saved || {}; },
  rules: () => rules,
  set(name, off, cooldown) {
    if (off || cooldown) rules[name] = { off: !!off, cooldown };
    else delete rules[name];
  },
  // A message when the command may not run now, otherwise null. Owners skip the cooldown only.
  check(name, user, isOwner) {
    const rule = rules[name];
    if (!rule) return null;
    if (rule.off) return "🚧 This command is turned off by the administrator.";
    if (!rule.cooldown || isOwner) return null;
    const key = `${name}|${user}`;
    const wait = Math.ceil(((used.get(key) || 0) + rule.cooldown * 1000 - Date.now()) / 1000);
    if (wait > 0) return `⏳ Wait ${wait}s before using this again.`;
    used.set(key, Date.now());
    if (used.size > 5000) used.delete(used.keys().next().value);
    return null;
  },
};
