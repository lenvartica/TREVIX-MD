/* (c) 𝔇𝔢𝔠𝔞𝔫 𝔎𝔬𝔫𝔫𝔢𝔠𝔱 - Lenny. All rights reserved. */
"use strict";
var i = Object.defineProperty;
var n = (o, t) => i(o, "name", { value: t, configurable: !0 });
const fs = require("fs"),
  path = require("path"),
  registry = new Map(),
  categories = new Map(),
  hooks = [],
  events = [],
  tickers = [];
function def(o, t, s) {
  typeof t == "function" && ((s = t), (t = {})), (o = [].concat(o).map((a) => a.toLowerCase()));
  const r = { ...t, names: o, name: o[0], run: s };
  for (const a of o) {
    if (registry.has(a)) throw new Error(`Duplicate command name: ${a}`);
    registry.set(a, r);
  }
  const e = r.cat || "misc";
  categories.has(e) || categories.set(e, []), categories.get(e).push(r);
}
n(def, "def");
function alias(o, ...t) {
  const s = registry.get(o);
  if (!s) throw new Error(`alias target missing: ${o}`);
  for (const r of t.map((e) => e.toLowerCase())) {
    if (registry.has(r)) throw new Error(`Duplicate command name: ${r}`);
    registry.set(r, s), s.names.push(r);
  }
}
n(alias, "alias");
const api = { def, alias, registry, hooks, events, tickers },
  files = fs
    .readdirSync(__dirname)
    .filter((o) => o.endsWith(".js") && o !== "index.js")
    .sort();
for (const o of files) require(path.join(__dirname, o))(api);
hooks.sort((o, t) => (o.priority || 0) - (t.priority || 0));
const CATEGORY_ORDER = [
    "ai",
    "audio",
    "autoreply",
    "bot",
    "budget",
    "community",
    "developer",
    "document",
    "download",
    "editor",
    "game",
    "group",
    "logia",
    "media",
    "misc",
    "personal",
    "plugin",
    "schedule",
    "search",
    "sports",
    "stats",
    "sticker",
    "textmaker",
    "tools",
    "user",
    "vars",
    "video",
    "whatsapp",
  ],
  commandHooks = Array.isArray(hooks) ? hooks : [],
  commandEvents = Array.isArray(events) ? events : [],
  commandTickers = Array.isArray(tickers) ? tickers : [];
module.exports = {
  registry,
  categories,
  hooks: commandHooks,
  events: commandEvents,
  tickers: commandTickers,
  CATEGORY_ORDER,
};

// Retired text, money, date and number tools (with their aliases).
for (const name of "wordcount textcase slug lorem mock clap uwu leet piglatin nato acronym initials charcount sortlines uniquelines reverselines numberlines extractemails extracturls extractnumbers anagram palindrome urlparse loan savings compound splitbill vat tip discount percent percentchange roi margin breakeven age daysbetween dateadd workdays weeknum dayofweek leapyear sleepcalc generation birthstone zodiac roman numwords prime baseconv temp convert hexcolor ipcalc".split(" ")) {
  const command = registry.get(name);
  if (!command) continue;
  for (const [alias, other] of registry) if (other === command) registry.delete(alias);
  for (const [category, list] of categories) {
    const at = list.indexOf(command);
    if (at >= 0) list.splice(at, 1);
    if (!list.length) categories.delete(category);
  }
}

require("../lib/navigation").attach(registry);
