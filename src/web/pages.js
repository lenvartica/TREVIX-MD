/** Information pages for the pairing portal. Content is read from the command registry and changelog. */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { CHANNEL_URL, GROUP_URL } = require('../../engine/lib/links.js');
const { REPO_URL, FORK_URL } = require('../../engine/lib/repo.js');
const RELEASES = require('../../engine/lib/changelog.js');

const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const link = (url, text) => (url ? `<a href="${esc(url)}" rel="noopener">${text}</a>` : '');
const card = (title, body) => `<section class="item"><h2>${title}</h2>${body}</section>`;
const list = (items) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
const cards = (pairs) => pairs.map(([t, items]) => card(t, list(items))).join('');
const faq = (pairs) => pairs.map(([q, a]) => `<details class="item"><summary>${q}</summary><p>${a}</p></details>`).join('');
const search = '<input id="q" type="search" placeholder="Search…" aria-label="Search">';
const contacts = () => list([link(CHANNEL_URL, 'WhatsApp channel'), link(GROUP_URL, 'WhatsApp group'), link(REPO_URL, 'GitHub repository')].filter(Boolean));

function commands() {
    const { registry } = require('../../engine/commands');
    return [...new Set(registry.values())].sort((a, b) => a.name.localeCompare(b.name));
}
const commandCard = (c) =>
    `<section class="item" data-cat="${esc(c.cat)}"><h2>.${esc(c.name)}</h2><p>${esc(c.desc)}</p><code>.${esc(c.usage || c.name)}</code> <button data-copy=".${esc(c.name)}">Copy</button><small>${[
        esc(c.cat), c.owner && 'owner only', c.group && 'groups only', c.admin && 'admins', c.names?.length > 1 && `aliases: ${esc(c.names.slice(1, 5).join(', '))}`
    ].filter(Boolean).join(' · ')}</small></section>`;

const LINK_STEPS = [
    ['Pairing code', ['Enter your number with country code on the home page.', 'Tap Get pairing code and copy it.', 'In WhatsApp open Linked devices, Link a device, then Link with phone number instead.', 'Enter the code.']],
    ['QR code', ['Choose QR code on the home page.', 'In WhatsApp open Linked devices and tap Link a device.', 'Scan the code from a second screen.']],
    ['Android', ['Open the ⋮ menu, then Linked devices.']],
    ['iPhone', ['Open Settings, then Linked devices.']],
    ['Reconnecting', ['Remove the old entry under Linked devices, then link again.']]
];
const ERRORS = [
    ['Invalid phone number', 'Missing country code or extra symbols.', 'Use digits only, starting with the country code.'],
    ['Pairing code rejected', 'The code expired or the number differs.', 'Request a new code for the same number.'],
    ['QR will not scan', 'The QR expired.', 'Request a new one.'],
    ['Bot disconnected', 'The device was removed or WhatsApp closed the session.', 'Link again.'],
    ['Commands ignored', 'Wrong prefix, private mode, or the bot is offline.', 'Check the Status page and your prefix.'],
    ['AI or download failed', 'An outside service is unavailable or limited.', 'Try again later.']
];

const PAGES = {
    features: ['Features', 'What the bot can do', () => {
        const groups = commands().reduce((all, c) => ((all[c.cat || "other"] ||= []).push(c), all), {});
        return Object.entries(groups).sort().map(([cat, all]) => card(esc(cat), `<p>${all.length} commands</p>${list(all.slice(0, 3).map((c) => `<b>.${esc(c.name)}</b> ${esc(c.desc)}`))}`)).join('');
    }],
    commands: ['Commands', 'Search every command', () => {
        const all = commands();
        const options = [...new Set(all.map((c) => c.cat))].sort().map((c) => `<option>${esc(c)}</option>`).join('');
        return `<p>Shown with the default prefix “.”</p>${search}<select id="cat" aria-label="Category"><option value="">All categories</option>${options}</select>${all.map(commandCard).join('')}`;
    }],
    games: ['Games', 'Games you can play in chat', () => commands().filter((c) => /game|fun/i.test(c.cat) && /sudoku|tic|ttt|snake|2048|memory|mine|chess|trivia|hangman|guess|quiz|word/i.test(c.name)).map(commandCard).join('')],
    'how-to-link': ['How to Link', 'Connect your WhatsApp', () => cards(LINK_STEPS)],
    requirements: ['Requirements', 'Before you link', () => cards([
        ['You need', ['WhatsApp or WhatsApp Business on your phone.', 'A working internet connection.', 'Your number with its country code.']],
        ['Limits', ['This is not an official WhatsApp product.', 'Automation can get a number restricted or banned.', 'WhatsApp limits the number of linked devices.']],
        ['Security', ['Never share your pairing code or QR.', 'Remove the device under Linked devices to revoke access.']]
    ])],
    status: ['Status', 'Live service status', () => '<section class="item" id="status" aria-live="polite">Checking…</section><p>Incident history is not recorded, so none is shown.</p>'],
    updates: ['Updates', 'Release history', () => RELEASES.map((r) => card(`v${esc(r.version)} <small>${esc(r.date)}</small>`, list((r.changes ?? []).map(esc)))).join('')],
    roadmap: ['Roadmap', 'Done and proposed', () => cards([
        ['Completed (latest release)', (RELEASES[0].changes ?? []).map(esc)],
        ['Proposed, not started', ['Country selector on the pairing form.', 'Full-screen and downloadable QR.', 'Site-wide search.', 'Public incident history.']]
    ])],
    faq: ['FAQ', 'Common questions', () => search + faq([
        ['Do I need an account?', 'No. Enter your number or scan the QR.'],
        ['Pairing code or QR?', 'Use the code on one phone. Use QR if you have a second screen.'],
        ['How do I disconnect?', 'Remove the device under Linked devices in WhatsApp.'],
        ['Why are commands ignored?', 'Check your prefix, the bot mode and the Status page.'],
        ['Do admin commands work everywhere?', 'Group actions need the bot to be a group admin.'],
        ['Is my session private?', 'Credentials are stored encrypted on the server, which the operator controls. See Privacy.']
    ])],
    help: ['Help Center', 'Fix common problems', () => search + faq(ERRORS.map(([e, , fix]) => [e, `${fix} ${link('/troubleshooting', 'Error reference')}`]))],
    troubleshooting: ['Troubleshooting', 'Error reference', () => ERRORS.map(([e, cause, fix]) => card(e, `<p><b>Cause:</b> ${cause}</p><p><b>Fix:</b> ${fix}</p>${link('/help', 'Help Center')}`)).join('')],
    community: ['Community', 'Join us', () => card('Links', contacts())],
    contact: ['Contact', 'Support', () => card('DECAN KONNECT', contacts())],
    developers: ['Developers', 'Public endpoints', () => cards([['API', ['<code>GET /api/status</code> bot and session counts', '<code>POST /api/pair</code> {method, phone} returns a ticket', '<code>GET /api/pair/:ticket</code> linking progress', '<code>GET /healthz</code> health check']]])],
    contribute: ['Contribute', 'Help improve the bot', () => card('GitHub', list([link(FORK_URL, 'Fork the repository'), link(REPO_URL, 'Star it'), link(`${REPO_URL}/issues`, 'Report a bug'), link(`${REPO_URL}/pulls`, 'Send a pull request')]))],
    security: ['Security', 'Stay safe', () => cards([['Your session', ['Link only your own number.', 'Never share a code, QR or session ID.', 'Revoke access under Linked devices.']]]) + card('Report a vulnerability', `<p>Contact the maintainers privately. Do not post details in public issues or groups.</p>${contacts()}`)],
    privacy: ['Privacy', 'What is stored', () => cards([
        ['Collected', ['Your phone number and encrypted WhatsApp session credentials.', 'Bot and group settings you choose.', 'Per-member message counts and names for group statistics.', 'Stickers the bot sees may be collected into sticker packs.', 'Your network address, to limit repeated pairing requests.']],
        ['Third parties', ['WhatsApp carries all messages.', 'AI, search and download commands send your request to outside services.']],
        ['Removal', ['Unlink the device in WhatsApp, and ask the operator to delete stored data.']]
    ])],
    terms: ['Terms', 'Terms of service', () => cards([
        ['Acceptable use', ['No spam, harassment, scams or unlawful content.', 'Get consent before adding people or exporting contacts.']],
        ['Your responsibility', ['You are responsible for what your linked number does.']],
        ['Service', ['Provided as is, with no uptime guarantee.', 'Access may be suspended or ended for misuse.', 'Not affiliated with WhatsApp or Meta.']]
    ])]
};

export const PATHS = Object.keys(PAGES);
const TOP = ['how-to-link', 'features', 'commands', 'requirements', 'updates', 'status', 'faq', 'help', 'contact'];
export const navHtml = (current = '') =>
    `<nav class="nav" aria-label="Main">${['', ...TOP].map((p) => `<a href="/${p}"${p === current ? ' aria-current="page"' : ''}>${p ? PAGES[p][0] : 'Home'}</a>`).join('')}${link(FORK_URL, 'Fork')}${link(REPO_URL, '⭐ Star')}</nav>`;
export const footerHtml = () => `<footer class="foot">${PATHS.filter((p) => !TOP.includes(p)).map((p) => `<a href="/${p}">${PAGES[p][0]}</a>`).join('')}<div>DECAN KONNECT</div></footer>`;
export const NAV_CSS = `.nav{position:sticky;top:0;z-index:5;display:flex;gap:4px;overflow-x:auto;padding:10px;margin:-24px -16px 16px;background:#050a18ee;border-bottom:1px solid #2f7bff40}.nav a,.foot a{white-space:nowrap;padding:6px 10px;border-radius:8px;text-decoration:none;color:#6fd0ff}.nav a[aria-current]{background:#1663d8;color:#fff}.foot{grid-column:1/-1;text-align:center;margin-top:24px;color:#a9b6d3}.foot a{display:inline-block}`;

const CSS = `*{box-sizing:border-box;margin:0}body{min-height:100vh;font:16px/1.5 system-ui,sans-serif;color:#eaf2ff;background:linear-gradient(#2f7bff12 1px,transparent 1px) 0 0/34px 34px,linear-gradient(90deg,#2f7bff12 1px,transparent 1px) 0 0/34px 34px,radial-gradient(circle at 50% 0,#0b2a6b,#03040c 60%);padding:24px 16px}main{max-width:900px;margin:auto}h1,h2{color:#6fd0ff}h2{font-size:1.1rem}.item{margin-top:14px;padding:16px;border:1px solid #2f7bff40;border-radius:14px;background:#ffffff0d;overflow-wrap:anywhere}ul{margin:8px 0 0 18px}a{color:#6fd0ff}small{display:block;color:#a9b6d3}input,select{width:100%;margin-top:10px;padding:12px;border-radius:10px;border:1px solid #ffffff2a;background:#0a1020;color:#fff;font:inherit}button{padding:4px 12px;border:0;border-radius:8px;background:#1663d8;color:#fff;cursor:pointer}[hidden]{display:none}`;

const SCRIPT = `const q=document.getElementById('q'),cat=document.getElementById('cat');
const filter=()=>document.querySelectorAll('main .item').forEach(e=>{e.hidden=!(e.textContent.toLowerCase().includes(q.value.toLowerCase())&&(!cat||!cat.value||e.dataset.cat===cat.value))});
q?.addEventListener('input',filter);cat?.addEventListener('change',filter);
document.addEventListener('click',async e=>{const t=e.target.dataset?.copy;if(!t)return;try{await navigator.clipboard.writeText(t);e.target.textContent='Copied'}catch{e.target.textContent='Copy failed'}});
const box=document.getElementById('status');
async function check(){const start=performance.now();try{const r=await fetch('/api/status');if(!r.ok)throw 0;const s=await r.json();box.innerText=['Website: online','Bot engine: '+(s.ready?'ready':'starting'),'Pairing and QR: '+(s.ready?'available':'unavailable'),'Connected sessions: '+s.connected+' of '+s.sessions,'Commands: '+s.commands,'Uptime: '+Math.floor(s.uptime/3600)+'h '+Math.floor(s.uptime%3600/60)+'m','Response time: '+Math.round(performance.now()-start)+' ms'].join('\\n')}catch{box.textContent='Status service unreachable.'}}
if(box){check();setInterval(check,15000)}`;

export function renderPage(name, origin) {
    if (!Object.hasOwn(PAGES, name)) return null;
    const [title, desc, body] = PAGES[name];
    const head = `${title} – Trevix MD`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${head}</title><meta name="description" content="${desc}"><meta property="og:title" content="${head}"><meta property="og:description" content="${desc}"><meta property="og:image" content="${origin}/og.jpg"><meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="${origin}/${name}"><link rel="icon" href="/icon.png"><style>${CSS}${NAV_CSS}</style></head><body>${navHtml(name)}<main><h1>${title}</h1>${body()}${footerHtml()}</main><script>${SCRIPT}</script></body></html>`;
}
