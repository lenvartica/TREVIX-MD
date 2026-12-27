/** The site's content pages, sharing one header, navigation and footer. */
export const NAV = [['/', 'Home'], ['/link', 'How to link'], ['/fork', 'Fork and star'], ['/requirements', 'Requirements'], ['/help', 'Help'], ['/contact', 'Contact']];

const card = (title, body) => `<section><h2>${title}</h2>${body}</section>`;
const faq = (list) => list.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('');
const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
const step = (n, title, text, rows) =>
    `<section class="step"><div><h2>${n}. ${title}</h2><p>${text}</p></div><figure class="phone" data-step="${n}">${rows.map((r, i) => `<div class="row${i === rows.length - 1 ? ' hit' : ''}">${r}</div>`).join('')}</figure></section>`;

export function renderPage(path, info) {
    const pages = {
        '/link': ['How to link your phone', [
            step(1, 'Get your code', 'On the <a href="/">home page</a>, enter your number with the country code and press Get pairing code.', ['Phone number', 'Get pairing code']),
            step(2, 'Open Linked devices', 'Android: open WhatsApp and tap the three dots. iPhone: open Settings. Then tap Linked devices.', ['Chats', 'Settings', 'Linked devices']),
            step(3, 'Enter the code', 'Tap Link a device, choose Link with phone number instead, and type the 8-character code.', ['Link a device', 'Link with phone number instead', '_ _ _ _ - _ _ _ _']),
            card('Official pictures and help', `<p>${link('https://faq.whatsapp.com/1317564962315842', 'WhatsApp Help Center: linking a device')}</p>`)
        ].join('')],
        '/fork': ['Fork and star', card('Support the project', `<p>${link(`https://github.com/${info.repo}`, 'Star on GitHub')} · ${link(`https://github.com/${info.repo}/fork`, 'Fork the code')}</p><form id="gh"><label for="ghu">GitHub username</label><input id="ghu" maxlength="39" required><button>Check my star and fork</button></form><p id="ghr" role="status"></p>`)],
        '/requirements': ['Requirements', card('Before you link', '<ul><li>A WhatsApp account on your own phone.</li><li>A free linked-device slot.</li><li>Open WhatsApp on that phone at least every 14 days.</li></ul>') + card('Stay safe', '<ul><li>Never share your pairing code or SESSION ID.</li><li>This is not an official WhatsApp product, and automation can get a number banned.</li></ul>')],
        '/help': ['Help and FAQ', card('Common problems', faq([['My code does not work', 'Request a new one and check the country code.'], ['The bot does not reply', 'Send .ping. If WhatsApp no longer lists the device, link again.'], ['.vv cannot open a view-once', 'The bot can only open it when WhatsApp includes the file’s key in your reply.'], ['.ss cannot save a status', 'The status may be deleted, older than 24 hours, or posted while the bot was offline.'], ['How do I disconnect?', 'In WhatsApp, open Linked devices, tap the device, then Log out.']]))],
        '/contact': ['Contact us', card('Reach Decan Konnect', `<ul><li>Website: ${link(info.site, info.site.replace('https://', ''))}</li>${info.email ? `<li>Email: <a href="mailto:${info.email}">${info.email}</a></li>` : ''}<li>${link(info.channel, 'WhatsApp channel')}</li><li>${link(info.group, 'WhatsApp group')}</li></ul>`)]
    };
    if (!Object.hasOwn(pages, path)) return null;
    const [title, body] = pages[path];
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} – Trevix MD</title><link rel="icon" href="/icon.png"></head><body><main><h1>${title}</h1>${body}</main><script src="/fx.js"></script></body></html>`;
}
