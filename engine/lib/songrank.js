"use strict";
/** Picks the search result that really is the requested song, not a remix, mix or reaction. */
const VARIANTS = ["remix", "live", "cover", "karaoke", "instrumental", "slowed", "reverb", "sped", "nightcore",
  "reaction", "tutorial", "lesson", "mashup", "8d", "bass boosted", "teaser", "trailer", "shorts", "1 hour", "10 hours", "mix", "playlist", "full album"];

const words = (value) => String(value || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").match(/[\p{L}\p{N}]+/gu) || [];
const seconds = (duration) => (/^\d+(:\d+)+$/.test(duration || "") ? duration.split(":").reduce((t, p) => t * 60 + Number(p), 0) : 0);

function score(query, result, index) {
  const wanted = words(query).filter((w) => !["song", "audio", "by", "ft", "feat", "the"].includes(w));
  const title = ` ${words(result.title).join(" ")} `;
  const channel = ` ${words(result.channel).join(" ")} `;
  const haystack = title + channel;
  const found = wanted.filter((w) => haystack.includes(` ${w} `) || (w.length > 3 && haystack.includes(w))).length;
  let total = wanted.length ? (found / wanted.length) * 100 : 0;
  const asked = ` ${words(query).join(" ")} `;
  for (const variant of VARIANTS)
    if (title.includes(` ${variant} `) && !asked.includes(` ${variant} `)) total -= 30;
  if (/official (music )?(audio|video)|official/.test(title)) total += 12;
  if (/ topic $| vevo | official /.test(channel) || /vevo $/.test(channel)) total += 8;
  const length = seconds(result.duration);
  if (!length) total -= 60;
  else if (length < 60) total -= 40;
  else if (length > 600 && !/ (hour|hours|mix|album|playlist) /.test(asked)) total -= length > 1200 ? 70 : 30;
  return total - index * 2;
}

function pickSong(query, results) {
  return results.map((r, i) => [score(query, r, i), r]).sort((a, b) => b[0] - a[0])[0]?.[1] || null;
}

module.exports = { pickSong, score };
