/* Trevix MD: background, icons, transitions and the help hub. (c) Decan Konnect */
(() => {
const P = {bots:'M7 2h10v20H7zM11 18h2',graphs:'M3 3v18h18M7 15l4-5 3 3 5-7',stickers:'M4 4h16v10l-6 6H4zM14 20v-6h6',contacts:'M12 4a4 4 0 100 8 4 4 0 000-8zM4 21c1-8 15-8 16 0',logs:'M5 3h14v18H5zM9 8h6M9 12h6M9 16h4',out:'M10 4H4v16h6M16 8l4 4-4 4M20 12H9',reload:'M20 11a8 8 0 10-2 6M20 4v7h-7'};
const $ = (s, r = document) => r.querySelector(s);
document.querySelectorAll('[data-icon]').forEach((e) => e.insertAdjacentHTML('afterbegin', `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[e.dataset.icon]}"/></svg>`));
document.head.insertAdjacentHTML('beforeend', `<style>
.ic{width:1.1em;height:1.1em;vertical-align:-.15em;margin-right:6px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#bg{position:fixed;inset:0;z-index:-1;pointer-events:none}
html{background:#03040c}body{background:transparent!important}
.rise{animation:rise .6s both}@keyframes rise{from{opacity:0;transform:translateY(18px)}}
#hub{max-width:900px;margin:24px auto}#hub nav{display:flex;flex-wrap:wrap;gap:8px}#hub nav button{width:auto;flex:1}
#hub details{margin-top:10px;border-bottom:1px solid #2f7bff40;padding-bottom:8px}#hub summary{cursor:pointer;font-weight:600}
#hub p{text-align:left;margin-top:8px}#hub li{margin:6px 0 0 18px}
.phones{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin-top:14px}
.phone{border:6px solid #1b2540;border-radius:26px;background:#080d1c;min-height:240px;padding:14px;display:flex;flex-direction:column;justify-content:center;gap:10px;text-align:center;overflow:hidden}
.phone img{width:100%;border-radius:12px}.row{border:1px solid #2f7bff40;border-radius:8px;padding:8px}.hit{background:#1663d8;animation:hit 1.6s infinite}@keyframes hit{50%{box-shadow:0 0 16px #12a5e0}}
@media(prefers-reduced-motion:reduce){*{animation:none!important}}
</style>`);
// Circuit-board background with signals running along the traces.
const c = document.body.appendChild(Object.assign(document.createElement('canvas'), { id: 'bg' })), x = c.getContext('2d');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
let lines = [];
const size = () => {
  c.width = innerWidth; c.height = innerHeight;
  lines = Array.from({ length: Math.min(40, innerWidth / 30) }, () => {
    const a = Math.random() * c.width, b = Math.random() * c.height, d = 40 + Math.random() * 120;
    return { pts: [[a, b], [a + d, b], [a + d + 30, b + 30], [a + d + 30, b + 30 + d]], t: Math.random() };
  });
};
const draw = () => {
  x.clearRect(0, 0, c.width, c.height);
  for (const l of lines) {
    x.beginPath(); l.pts.forEach((p) => x.lineTo(...p)); x.strokeStyle = '#2f7bff2e'; x.stroke();
    l.t = (l.t + .004) % 1;
    const s = l.t * 3, i = s | 0, [a, b] = [l.pts[i], l.pts[i + 1]], f = s - i;
    x.fillStyle = '#6fd0ff'; x.fillRect(a[0] + (b[0] - a[0]) * f - 2, a[1] + (b[1] - a[1]) * f - 2, 4, 4);
  }
  if (!still) requestAnimationFrame(draw);
};
addEventListener('resize', () => { size(); if (still) draw(); }); size(); draw();
document.querySelectorAll('section,nav,header').forEach((e) => e.classList.add('rise'));
if (location.pathname !== '/') return;

fetch('/api/info').then((r) => r.json()).then((info) => {
  const link = (u, t) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`;
  const faq = (list) => list.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('');
  const phone = (n, body) => `<figure class="phone" data-step="${n}">${body}</figure>`;
  const row = (t, hit) => `<div class="row${hit ? ' hit' : ''}">${t}</div>`;
  const views = {
    'Link a device': `<ol><li>Enter your number above with the country code, then get the code.</li><li>Open WhatsApp. Android: tap the three dots. iPhone: open Settings.</li><li>Tap Linked devices, then Link a device.</li><li>Tap "Link with phone number instead" and type the 8-character code.</li></ol>
<div class="phones">${phone(1, row('Chats') + row('Settings') + row('Linked devices', 1))}${phone(2, row('Linked devices') + row('Link a device', 1) + row('Link with phone number instead'))}${phone(3, row('Enter code') + row('_ _ _ _ - _ _ _ _', 1))}</div>`,
    'Fork and star': `<p>Support the project: ${link(`https://github.com/${info.repo}`, 'star it')} and ${link(`https://github.com/${info.repo}/fork`, 'fork it')}, then check your GitHub username.</p><form id="gh"><input id="ghu" placeholder="GitHub username" maxlength="39" required><button>Check</button></form><p id="ghr" role="status"></p>`,
    Requirements: `<ul><li>A WhatsApp account on your own phone.</li><li>A free linked-device slot (WhatsApp allows four).</li><li>Open WhatsApp on that phone at least every 14 days, or linked devices are logged out.</li><li>Never share your pairing code or SESSION ID.</li><li>This is not an official WhatsApp product; automation can get a number banned.</li></ul>`,
    'Help and FAQ': faq([['My code does not work', 'Codes expire quickly. Request a new one and check the country code.'], ['The bot does not reply', 'Send .ping. Check WhatsApp still lists the device, then link again if it is gone.'], ['.vv cannot open a view-once', 'WhatsApp usually does not send view-once media to linked devices.'], ['How do I disconnect?', 'WhatsApp, Linked devices, tap the device, then Log out.']]),
    'Contact us': `<ul><li>Website: ${link(info.site, info.site.replace('https://', ''))}</li>${info.email ? `<li>Email: <a href="mailto:${info.email}">${info.email}</a></li>` : ''}<li>${link(info.channel, 'WhatsApp channel')}</li><li>${link(info.group, 'WhatsApp group')}</li></ul>`
  };
  const hub = document.createElement('section');
  hub.id = 'hub';
  hub.innerHTML = '<nav></nav><div></div>';
  const show = (name, btn) => {
    const box = hub.lastChild;
    box.innerHTML = views[name]; box.className = ''; void box.offsetWidth; box.className = 'rise';
    hub.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b === btn));
    // Your own screenshots (src/web/guide/step1.jpg to step3.jpg) replace the drawings.
    box.querySelectorAll('[data-step]').forEach((f) => {
      const img = new Image();
      img.onload = () => f.replaceChildren(img);
      img.alt = `Linking step ${f.dataset.step}`; img.src = `/guide/step${f.dataset.step}.jpg`;
    });
    const form = $('#gh', box);
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      const out = $('#ghr', box);
      out.textContent = 'Checking…';
      try {
        const d = await (await fetch('/api/github?user=' + encodeURIComponent($('#ghu', box).value.trim()))).json();
        out.textContent = d.error || `Star: ${d.starred ? 'done' : 'not found'}. Fork: ${d.forked ? 'done' : 'not found'}.`;
      } catch { out.textContent = 'Could not check. Try again.'; }
    };
  };
  for (const name of Object.keys(views)) {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: name });
    b.onclick = () => show(name, b);
    hub.firstChild.append(b);
  }
  document.body.append(hub);
  show('Link a device', hub.firstChild.firstChild);
});
})();
