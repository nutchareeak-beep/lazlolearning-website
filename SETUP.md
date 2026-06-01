# Lazlo Learning / Ninjamap Discord Review Setup

## What is already done

- Discord bot is invited to the server.
- Review channel is set to `1203963416369438722`.
- Server ID is set to `1202949030624235570`.
- The website has an admin review flow.
- Public reviews still require admin approval before they appear on the homepage.

## What you need to do once

1. Copy `.env.example` to `.env`.
2. Paste your Discord bot token into `.env`.
3. Start the backend server.

Example `.env`:

```env
DISCORD_BOT_TOKEN=paste_your_token_here
DISCORD_SERVER_ID=1202949030624235570
DISCORD_REVIEW_CHANNEL_ID=1203963416369438722
PORT=4174
```

Do not paste the bot token into chat, Notion, or frontend code.

## Run locally

```bash
node server.mjs
```

Then open:

```txt
http://127.0.0.1:4174/index.html
```

## How reviews work

1. Admin opens the Admin review tools.
2. Admin clicks Sync Discord reviews.
3. New Discord messages are saved and shown automatically.
4. The homepage randomly rotates visible reviews.
5. Admin can edit or hide reviews that should not be shown.
