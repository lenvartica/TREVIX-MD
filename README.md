# ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂

Multi-session WhatsApp bot by 𝔇𝔢𝔠𝔞𝔫 𝔎𝔬𝔫𝔫𝔢𝔠𝔱. Link with a pairing code or QR code, no admin key.

## Deploy on Render

1. Push this folder to a GitHub repository (private is best).
2. Render → **New → Blueprint** → choose the repository → **Apply**. This creates the web service and the Render PostgreSQL database.
3. When asked for `OWNER_JIDS`, enter your number with country code, e.g. `2547XXXXXXXX`.
4. Open the service URL, choose **Pairing code** or **QR code**, and link.
5. WhatsApp receives the welcome message and your SESSION ID. Send `.menu`.

## Free plan limits

- The free database **expires 30 days after creation**. Upgrade it before then or every link is lost.
- Free web services sleep after 15 minutes without traffic. The app pings itself to stay awake
  (set `KEEP_ALIVE=false` to stop). A paid plan is faster and more dependable.
- 512 MB RAM: large video and movie downloads can restart the service.

## Who can do what

- Anyone who opens the page can link their own number, up to `MAX_ACTIVE_SESSIONS` (5).
- Each linked person owns their own bot.
- Server commands (`exec`, `restart`, `logs`, `limits`, ...) work only for `OWNER_JIDS`.
- Whoever runs the server can technically access linked accounts, so tell people who link.
- Never share a SESSION ID. To unlink: WhatsApp → Linked devices → log out.

## Layout

- `engine/` commands, menus, images and links
- `src/` hosting: PostgreSQL, encrypted logins, sessions, linking page

Settings are listed in `.env.example`. Run tests with `npm test` (needs a local PostgreSQL).

## v1.2.0
- **Admin panel:** `/trevixmd`. Set `ADMIN_PASSWORD` in Render → Environment (the panel stays off without it; an existing `ADMIN_TOKEN` also works).
- **Live games:** `/games`, or `.arcade` in chat.
- **Sticker packs:** a group admin runs `.stickerpack on`. The linked WhatsApp must be an admin of the channel to post there.
- **VCF:** members run `.vcf join YourName`; the file is sent to them at 50.
- **Font:** `.botfont <name|off> [all]`.
