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
if (location.pathname === '/trevixmd' || location.pathname === '/trevixmd/') return;

// Site header, footer and page styles.
const NAV = [['/', 'Home'], ['/link', 'How to link'], ['/fork', 'Fork and star'], ['/requirements', 'Requirements'], ['/help', 'Help'], ['/contact', 'Contact']];
const links = NAV.map(([u, t]) => `<a href="${u}"${u === location.pathname ? ' aria-current="page"' : ''}>${t}</a>`).join('');
document.head.insertAdjacentHTML('beforeend', `<style>
*{box-sizing:border-box}body{margin:0;padding:0 16px 24px!important;font:16px/1.6 system-ui,sans-serif;color:#eaf2ff}a{color:#6fd0ff}
.top{position:sticky;top:0;z-index:5;margin:0 -16px 24px;padding:10px 16px;background:#050a18ee;border-bottom:1px solid #2f7bff55;display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px}
.top b{display:inline;margin-right:auto;letter-spacing:.1em}.top a{text-decoration:none;padding:4px 0;border-bottom:2px solid transparent}.top a:hover,.top [aria-current]{border-color:#6fd0ff}
body>main>h1{grid-column:1/-1}footer{text-align:center;margin-top:32px;color:#a9b6d3}
body:not(:has(.top~main .banner))>main{max-width:760px;display:block;margin:auto}
section{margin-top:16px;padding:18px;border:1px solid #2f7bff40;border-radius:16px;background:#0a1020cc}
.step{display:flex;flex-wrap:wrap;gap:20px;align-items:center}.step>div{flex:1 1 240px}.step figure{flex:0 1 220px;margin:auto}
details{margin-top:10px}summary{cursor:pointer;font-weight:600}
input,button{font:inherit}#gh input,#gh button{width:100%;margin-top:8px;padding:12px;border-radius:10px;border:1px solid #ffffff2a;background:#0a1020;color:#fff}
</style>`);
document.body.insertAdjacentHTML('afterbegin', `<header class="top"><b>TREVIX XD</b>${links}</header>`);
document.body.insertAdjacentHTML('beforeend', `<footer>${links.replaceAll('</a>', '</a> &nbsp; ')}<p>Powered by Decan Konnect</p></footer>`);
// Your own screenshots (src/web/guide/step1.jpg to step3.jpg) replace the drawings.
document.querySelectorAll('[data-step]').forEach((f) => {
  const img = new Image();
  img.onload = () => f.replaceChildren(img);
  img.alt = `Linking step ${f.dataset.step}`; img.src = `/guide/step${f.dataset.step}.jpg`;
});
const form = $('#gh');
if (form) form.onsubmit = async (e) => {
  e.preventDefault();
  const out = $('#ghr');
  out.textContent = 'Checking…';
  try {
    const d = await (await fetch('/api/github?user=' + encodeURIComponent($('#ghu').value.trim()))).json();
    out.textContent = d.error || `Star: ${d.starred ? 'done' : 'not found'}. Fork: ${d.forked ? 'done' : 'not found'}.`;
  } catch { out.textContent = 'Could not check. Try again.'; }
};
})();
