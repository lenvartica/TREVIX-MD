"use strict";
/** Re-draws bot text in the chosen Unicode font. Links, commands, mentions and code stay as they are. */
const fonts = require("./fonts");

const BOLD_RANGES = [
  [0x1d5d4, "A"], [0x1d5ee, "a"], // sans bold (labels)
  [0x1d400, "A"], [0x1d41a, "a"], // serif bold (header)
];
function unbold(char) {
  const code = char.codePointAt(0);
  for (const [start, first] of BOLD_RANGES)
    if (code >= start && code < start + 26) return String.fromCharCode(first.charCodeAt(0) + code - start);
  return char;
}
const BOLD_RUN = /[\u{1D5D4}-\u{1D607}\u{1D400}-\u{1D433}]+/gu;
const KEEP = /(https?:\/\/\S+|```[\s\S]*?```|`[^`\n]*`|@\S+|(?<![\p{L}\p{N}])[.!\/#]\w+|[A-Z]+XD~\S+)/gu;

const SANS_BOLD = /[\u{1D5D4}-\u{1D607}]+/gu;
const serifBold = (char) => {
  const code = char.codePointAt(0);
  return String.fromCodePoint(code < 0x1d5ee ? code - 0x1d5d4 + 0x1d400 : code - 0x1d5ee + 0x1d41a);
};
const NAME = /(?:TREVIX|𝗧𝗥𝗘𝗩𝗜𝗫|𝐓𝐑𝐄𝐕𝐈𝐗) (?:XD|𝗫𝗗|𝐗𝐃)/gu;
const brand = (text) => text.replace(NAME, "𝕿𝕽𝕰𝖁𝕴𝖃 𝖃𝕯");

function styleById(id) {
  const list = typeof fonts.list === "function" ? fonts.list() : [];
  return list.find((font) => font.id === id || String(font.n) === String(id));
}

function applyFont(text, id, { all = false, protect = [] } = {}) {
  if (typeof text !== "string") return text;
  text = brand(text);
  const font = id && id !== "off" && styleById(id);
  // Default look: command titles in serif bold, the bot's name in bold fraktur.
  if (!font) return text.replace(SANS_BOLD, (run) => [...run].map(serifBold).join(""));
  const convert = (piece) => {
    let out = piece.replace(BOLD_RUN, (run) => font.fn([...run].map(unbold).join("")));
    if (all) out = out.split(KEEP).map((part, i) => (i % 2 ? part : part.replace(/[A-Za-z]+/g, (w) => font.fn(w)))).join("");
    return out;
  };
  // The owner's name keeps its own lettering.
  const names = protect.filter(Boolean);
  if (!names.length) return convert(text);
  const escaped = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return text.split(new RegExp(`(${escaped.join("|")})`, "gu")).map((part, i) => (i % 2 ? part : convert(part))).join("");
}

module.exports = { applyFont, styleById };
