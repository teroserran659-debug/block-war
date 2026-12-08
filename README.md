# BLOCK WARS

Telegram Mini App strategy game for 2 or 4 players.

## Run

```bash
npm install
npm start
```

The friend-room and online matchmaking modes use the Node.js WebSocket server. The bot training mode runs locally in the browser and does not require an internet connection or the server.

## Render

- Build command: `npm install`
- Start command: `npm start`
- Runtime: Node

The server uses in-memory rooms and matchmaking queues. Active rooms and queues are cleared when the service restarts.
