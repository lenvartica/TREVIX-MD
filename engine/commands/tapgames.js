/* (c) 𝔇𝔢𝔠𝔞𝔫 𝔎𝔬𝔫𝔫𝔢𝔠𝔱 - Lenny. All rights reserved. */
"use strict";
// Tap games: one board message, edited in place, controlled by reacting to it.

const CONTROLS = {
  "👍": "up", "⬆": "up", "😢": "down", "⬇": "down", "😮": "left", "⬅": "left",
  "😂": "right", "➡": "right", "❤": "ok", "🙏": "alt",
};
const MOVES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const PAD = "👍 up  😢 down  😮 left  😂 right";
const EDIT_WINDOW = 14 * 6e4; // WhatsApp only allows edits for about 15 minutes.
const IDLE = 60 * 6e4;
const rand = (n) => Math.floor(Math.random() * n);
const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const range = (n) => Array.from({ length: n }, (_, i) => i);
const rows = (w, h, cell) => range(h).map((y) => range(w).map((x) => cell(y * w + x, x, y)).join("")).join("\n");
const moveCursor = (s, dir, w, h = w) => {
  const [dx, dy] = MOVES[dir];
  const x = ((s.cur % w) + dx + w) % w;
  const y = (Math.floor(s.cur / w) + dy + h) % h;
  s.cur = y * w + x;
};

const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
const winner = (b) => LINES.map(([a, c, d]) => b[a] && b[a] === b[c] && b[a] === b[d] && b[a]).find(Boolean);
function botCell(b) {
  const free = range(9).filter((i) => !b[i]);
  for (const mark of ["O", "X"])
    for (const i of free) if (winner(b.map((v, j) => (j === i ? mark : v)))) return i;
  return free.includes(4) ? 4 : free[rand(free.length)];
}

function slide(line) {
  const v = line.filter(Boolean);
  let gain = 0;
  for (let i = 0; i < v.length - 1; i++)
    if (v[i] === v[i + 1]) {
      v[i] *= 2;
      gain += v[i];
      v.splice(i + 1, 1);
    }
  while (v.length < 4) v.push(0);
  return [v, gain];
}
function spawnTile(b) {
  const free = range(16).filter((i) => !b[i]);
  if (free.length) b[free[rand(free.length)]] = Math.random() < 0.9 ? 2 : 4;
}
function slideBoard(s, dir) {
  const before = s.board.join();
  for (let n = 0; n < 4; n++) {
    let idx = range(4).map((k) => (dir === "left" || dir === "right" ? n * 4 + k : k * 4 + n));
    if (dir === "right" || dir === "down") idx = idx.reverse();
    const [line, gain] = slide(idx.map((i) => s.board[i]));
    idx.forEach((i, k) => (s.board[i] = line[k]));
    s.score += gain;
  }
  if (s.board.join() !== before) spawnTile(s.board);
  const stuck = s.board.every((v, i) => v && (i % 4 === 3 || v !== s.board[i + 1]) && v !== s.board[i + 4]);
  if (stuck) s.over = "No moves left";
}

const around = (i, w) =>
  [-1, 0, 1]
    .flatMap((dy) => [-1, 0, 1].map((dx) => [(i % w) + dx, Math.floor(i / w) + dy]))
    .filter(([x, y]) => x >= 0 && y >= 0 && x < w && y < w)
    .map(([x, y]) => y * w + x);

const NUM = ["⬜", "1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣"];

const GAMES = {
  ttt: {
    name: "⭕ Tic-Tac-Toe",
    init: () => ({ board: Array(9).fill(""), cur: 4, turn: "X", guest: null }),
    help: (s) => `${PAD}\n❤️ place (or react 1️⃣-9️⃣)${s.guest ? "" : "\nGroup: a friend reacts 🙏 to play as ⭕"}`,
    play(s, act, who) {
      if (act === "alt") {
        if (!s.guest && who !== s.owner && s.board.filter(Boolean).length <= 1) s.guest = who;
        return;
      }
      if (who !== (s.turn === "X" || !s.guest ? s.owner : s.guest)) return;
      if (MOVES[act]) return moveCursor(s, act, 3);
      const i = typeof act === "number" ? act : s.cur;
      if (act !== "ok" && typeof act !== "number") return;
      if (s.board[i]) return;
      const place = (cell, mark) => {
        s.board[cell] = mark;
        if (winner(s.board)) s.over = `${mark === "X" ? "❌" : "⭕"} wins!`;
        else if (s.board.every(Boolean)) s.over = "Draw";
      };
      place(i, s.turn);
      if (s.over) return;
      if (s.guest) s.turn = s.turn === "X" ? "O" : "X";
      else place(botCell(s.board), "O");
    },
    view: (s) =>
      rows(3, 3, (i) => (s.board[i] === "X" ? "❌" : s.board[i] === "O" ? "⭕" : i === s.cur && !s.over ? "🟨" : NUM[i + 1])) +
      (s.over ? "" : `\nTurn: ${s.turn === "X" ? "❌" : "⭕"}  (🟨 or a marked square is your cursor at ${s.cur + 1})`),
  },
  snake: {
    name: "🐍 Snake",
    init: () => ({ snake: [30, 29], food: 33, dir: "right", score: 0 }),
    help: () => `${PAD}\nEach tap moves one step`,
    play(s, act) {
      if (!MOVES[act]) return;
      const [dx, dy] = MOVES[act];
      const x = (s.snake[0] % 8) + dx;
      const y = Math.floor(s.snake[0] / 8) + dy;
      const head = y * 8 + x;
      if (head === s.snake[1]) return;
      const eats = head === s.food;
      if (!eats) s.snake.pop();
      if (x < 0 || y < 0 || x > 7 || y > 7 || s.snake.includes(head)) return void (s.over = "Crashed");
      s.snake.unshift(head);
      if (!eats) return;
      s.score++;
      const free = range(64).filter((i) => !s.snake.includes(i));
      if (!free.length) return void (s.over = "You filled the board!");
      s.food = free[rand(free.length)];
    },
    view: (s) =>
      rows(8, 8, (i) => (i === s.snake[0] ? "🟢" : s.snake.includes(i) ? "🟩" : i === s.food ? "🍎" : "⬛")) +
      `\nScore: ${s.score}`,
  },
  g2048: {
    name: "🧮 2048",
    init() {
      const s = { board: Array(16).fill(0), score: 0 };
      spawnTile(s.board);
      spawnTile(s.board);
      return s;
    },
    help: () => PAD,
    play: (s, act) => void (MOVES[act] && slideBoard(s, act)),
    view: (s) =>
      "```\n" +
      range(4).map((y) => s.board.slice(y * 4, y * 4 + 4).map((v) => String(v || "·").padStart(5)).join("")).join("\n\n") +
      "\n```\nScore: " + s.score,
  },
  memory: {
    name: "🧠 Memory",
    init: () => ({ cards: shuffle(["🍎","🍌","🍇","🍉","🍓","🍍","🥝","🍒"].flatMap((c) => [c, c])), open: [], done: new Set(), cur: 0, tries: 0 }),
    help: () => `${PAD}\n❤️ flip`,
    play(s, act) {
      if (s.open.length === 2) s.open = [];
      if (MOVES[act]) return moveCursor(s, act, 4);
      if (act !== "ok" || s.done.has(s.cur) || s.open.includes(s.cur)) return;
      s.open.push(s.cur);
      if (s.open.length < 2) return;
      s.tries++;
      const [a, b] = s.open;
      if (s.cards[a] === s.cards[b]) {
        s.done.add(a).add(b);
        s.open = [];
        if (s.done.size === 16) s.over = `Solved in ${s.tries} tries`;
      }
    },
    view(s) {
      const face = (i) => (s.done.has(i) || s.open.includes(i) ? s.cards[i] : "❓");
      return rows(4, 4, (i) => (i === s.cur ? `[${face(i)}]` : ` ${face(i)} `)) + `\nTries: ${s.tries}`;
    },
  },
  mines: {
    name: "💣 Minesweeper",
    init: () => ({ mines: new Set(), open: new Set(), flags: new Set(), cur: 24 }),
    help: () => `${PAD}\n❤️ dig  🙏 flag`,
    play(s, act) {
      if (MOVES[act]) return moveCursor(s, act, 7);
      const i = s.cur;
      if (s.open.has(i)) return;
      if (act === "alt") return void (s.flags.delete(i) || s.flags.add(i));
      if (act !== "ok" || s.flags.has(i)) return;
      // Mines are placed after the first dig, so it is always safe.
      while (s.mines.size < 7) {
        const m = rand(49);
        if (!around(i, 7).includes(m)) s.mines.add(m);
      }
      if (s.mines.has(i)) return void (s.over = "Boom!");
      const queue = [i];
      while (queue.length) {
        const n = queue.pop();
        if (s.open.has(n)) continue;
        s.open.add(n);
        s.flags.delete(n);
        if (!around(n, 7).some((k) => s.mines.has(k))) queue.push(...around(n, 7));
      }
      if (s.open.size === 42) s.over = "Field cleared!";
    },
    view: (s) =>
      rows(7, 7, (i) => {
        if (s.over && s.mines.has(i)) return "💣";
        if (i === s.cur && !s.over) return "🟨";
        if (s.flags.has(i)) return "🚩";
        if (!s.open.has(i)) return "⬜";
        const n = around(i, 7).filter((k) => s.mines.has(k)).length;
        return n ? NUM[n] : "⬛";
      }) + (s.over ? "" : `\n🟨 = cursor${s.open.has(s.cur) ? " (already dug)" : s.flags.has(s.cur) ? " (flagged)" : ""}`),
  },
  sudoku: {
    name: "🔢 Sudoku",
    init() {
      const order = () => shuffle([0, 1, 2]).flatMap((band) => shuffle([0, 1, 2]).map((r) => band * 3 + r));
      const [r, c, d] = [order(), order(), shuffle(range(9))];
      const solution = r.flatMap((y) => c.map((x) => d[(3 * (y % 3) + Math.floor(y / 3) + x) % 9] + 1));
      const board = [...solution];
      shuffle(range(81)).slice(0, 36).forEach((i) => (board[i] = 0));
      return { board, fixed: board.map(Boolean), cur: board.indexOf(0) };
    },
    help: () => `${PAD}\n❤️ next number  🙏 erase\n[ ] is your cursor`,
    play(s, act) {
      if (MOVES[act]) return moveCursor(s, act, 9);
      if (s.fixed[s.cur]) return;
      if (act === "alt") s.board[s.cur] = 0;
      else if (act === "ok") s.board[s.cur] = (s.board[s.cur] + 1) % 10;
      else if (typeof act === "number") s.board[s.cur] = act + 1;
      else return;
      // Any grid with no repeats in a row, column or box is a solution.
      const group = [(i) => Math.floor(i / 9), (i) => i % 9, (i) => Math.floor(i / 27) * 3 + Math.floor((i % 9) / 3)];
      const seen = new Set();
      s.board.forEach((v, i) => v && group.forEach((g, k) => seen.add(`${k}:${g(i)}:${v}`)));
      if (seen.size === 243) s.over = "Solved!";
    },
    view: (s) =>
      "```\n" +
      range(9)
        .map((y) => {
          const line = range(9).map((x) => {
            const i = y * 9 + x;
            const v = s.board[i] || "·";
            return (i === s.cur ? `[${v}]` : ` ${v} `) + (x === 2 || x === 5 ? "|" : "");
          }).join("");
          return line + (y === 2 || y === 5 ? "\n" + "-".repeat(29) : "");
        })
        .join("\n") +
      "\n```",
  },
};

const MENU = Object.keys(GAMES).map((key, i) => ({ key, emoji: ["👍", "❤️", "😂", "😮", "😢", "🙏"][i] }));
const plain = (emoji) => String(emoji).replace(/\uFE0F/g, "");

const render = (s) => {
  if (!s.game)
    return `🎮 *TREVIX GAMES*\n\nPress and hold this message, then react:\n\n${MENU.map((m) => `${m.emoji}  ${GAMES[m.key].name}`).join("\n")}`;
  const g = GAMES[s.game];
  return `*${g.name}*\n\n${g.view(s)}\n\n${s.over ? `🏁 *${s.over}*\nReact to go back to the games menu.` : g.help(s)}`;
};

// Applies one reaction. Returns true when the board needs redrawing.
function tap(session, emoji, who) {
  const e = plain(emoji);
  if (!session.game) {
    const choice = MENU.find((m) => plain(m.emoji) === e);
    if (!choice || who !== session.owner) return false;
    Object.assign(session, GAMES[choice.key].init(), { game: choice.key });
    return true;
  }
  if (session.over) {
    if (who !== session.owner) return false;
    for (const key of Object.keys(session)) if (!["owner", "id", "sentAt", "at", "queue", "last"].includes(key)) delete session[key];
    return true;
  }
  const digit = /^([1-9])\u20E3$/.exec(e);
  const act = digit ? Number(digit[1]) - 1 : CONTROLS[e];
  if (act === undefined) return false;
  const before = render(session);
  GAMES[session.game].play(session, act, who);
  return render(session) !== before;
}

const boards = (api) => (api.rt.tapGames ||= new Map());
const person = (api, key) => (key.fromMe ? "me" : api.jidUser(key.participant || key.remoteJid));

async function post(api, chat, session) {
  const sent = await api.sock.sendMessage(chat, { text: render(session) }, api.cardOptions?.(chat, { text: "board" }));
  api.rt.sent?.add(sent.key.id);
  session.id = sent.key.id;
  session.sentAt = Date.now();
  boards(api).set(`${chat}|${sent.key.id}`, session);
}

async function redraw(api, key, session) {
  if (Date.now() - session.sentAt < EDIT_WINDOW) {
    await api.sock.sendMessage(key.remoteJid, { text: render(session), edit: key });
    return;
  }
  boards(api).delete(`${key.remoteJid}|${session.id}`);
  await post(api, key.remoteJid, session);
}

async function onReaction(api, updates) {
  for (const { key, reaction } of updates) {
    const session = boards(api).get(`${key.remoteJid}|${key.id}`);
    if (!session) continue;
    const who = person(api, reaction.key);
    // Tapping the same emoji again removes it in WhatsApp, so a removal repeats the move.
    const emoji = reaction.text || session.last.get(who);
    if (!emoji) continue;
    session.last.set(who, emoji);
    session.queue = session.queue
      .then(async () => {
        if (!tap(session, emoji, who)) return;
        session.at = Date.now();
        await redraw(api, key, session);
      })
      .catch((error) => api.logger?.warn?.({ error: error?.message }, "Tap game update failed"));
    await session.queue;
  }
}

module.exports = ({ def, events }) => {
  def(
    ["tap", "tapgames", "arcade", "games", "livegames"],
    { cat: "game", usage: "tap", desc: "Games played by reacting to one message: Tic-Tac-Toe, Snake, 2048, Memory, Minesweeper, Sudoku." },
    async (t) => {
      for (const [k, s] of boards(t)) if (Date.now() - s.at > IDLE) boards(t).delete(k);
      const owner = t.msg.key.fromMe ? "me" : t.jidUser(t.msg.key.participant || t.msg.key.remoteJid);
      await post(t, t.chat, { owner, at: Date.now(), queue: Promise.resolve(), last: new Map() });
    },
  );
  events.push({ name: "messages.reaction", run: onReaction });
};
module.exports._test = { GAMES, render, tap };
