# BLOCK WARS

Telegram Mini App strategy game for 2 or 4 players.

## Render settings
- Build command: `npm install`
- Start command: `npm start`

## Admin panel and player analytics
The creator-only dashboard authenticates Telegram Mini App `initData` on the server. It is restricted to Telegram user ID `7242271895`. Never put the bot token in client files or send it in chat.

Set these environment variables in Render → block-war → Environment:
- `BOT_TOKEN` — the bot token from BotFather (enter it privately in Render; do not share it).
- `DATABASE_URL` — the Internal Database URL of a PostgreSQL database created in Render.

Create a PostgreSQL database in Render, then copy its Internal Database URL into `DATABASE_URL`. The server creates its statistics tables automatically. If no database is connected, historical totals are shown as dashes instead of misleading temporary numbers. Online count is only the current server process. To make totals permanent, create a Render PostgreSQL database and set `DATABASE_URL` to its Internal Database URL.

The dashboard counts unique Telegram users who launch the Mini App, active sessions (heartbeat within 60 seconds), unique daily/weekly users, matches and rooms. It cannot count people who merely opened the bot chat without launching the Mini App.

## Run locally
```bash
npm install
npm start
```
