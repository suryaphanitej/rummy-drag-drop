# 🃏 Rummy 13 — Real-time Multiplayer

A fully-featured Indian Rummy 13-card game with WebSockets, drag-and-drop, and mobile support.

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Start the server
npm start
# Server runs on ws://localhost:8080

# 3. Open rummy-game.html in your browser
# (open it directly as a file, or serve it via any HTTP server)
```

## How to Play

### Create a Table
1. Open `rummy-game.html`
2. Enter your name
3. Click **Create Table** — you'll get a 6-character Table Code
4. Share the code with friends

### Join a Table
1. Open `rummy-game.html`
2. Enter your name + the Table Code
3. Click **Join Table**

### Gameplay
- Host clicks **Start Game** when 2+ players are ready
- **Draw**: Click the deck (face-down) or discard pile top card
- **Discard**: Select a card, click **Discard**
- **Group cards**: Select cards → click **+ Group** → arrange in Groups panel
- **Drag & drop**: Drag cards between hand and groups (works on mobile too!)
- **Validate**: Click **Validate Groups** to check your groups
- **Declare**: When all 13 cards are in valid groups, click **Declare Win**

### Rummy Rules
- Must have **at least one pure sequence** (no jokers/wild cards)
- Must have **at least two sequences** total
- Remaining groups can be sets or impure sequences
- Wild Joker is randomly selected — all cards of that rank act as jokers
- Invalid declaration = **80 point penalty**
- Points calculated from unmatched cards (face cards = 10, Ace = 1)

## Features

| Feature | Details |
|---------|---------|
| **Real multiplayer** | WebSocket-based, up to 6 players |
| **Drag & Drop** | Full mouse + touch drag support |
| **Reconnection** | Auto-reconnect, game resumes on rejoin |
| **Turn timer** | 2-minute timer per turn, auto-passes on timeout |
| **Suspension** | Table suspends only when ALL players disconnect |
| **Wild Joker** | Randomly selected each round |
| **Group validation** | Real-time pure/impure sequence and set validation |
| **Chat** | In-game chat for all players |
| **Mobile** | Responsive design, large cards, touch drag |

## Architecture

```
rummy-server.js     ← Node.js WebSocket server (all game logic)
rummy-game.html     ← Single-file client (UI, WebSocket client)
```

### Server Events (Client → Server)
- `create_table` — Create a new game table
- `join_table` — Join or rejoin an existing table
- `start_game` — Host starts the game
- `draw_card` — Draw from deck or discard pile
- `discard_card` — Discard a card (ends turn)
- `update_groups` — Save card groupings
- `validate_groups` — Validate current groups
- `declare` — Declare win with final groups
- `chat` — Send a chat message
- `restart_game` — Host restarts after game ends

### Server Events (Server → Client)
- `full_state` — Complete game state (on join/rejoin)
- `game_started` — Game has begun
- `turn_changed` — New player's turn
- `card_drawn` — A card was drawn
- `card_discarded` — A card was discarded
- `validation_result` — Group validation results
- `game_over` — Game ended with scores
- `player_disconnected/rejoined` — Player connection events

## Deployment

### Local Network (LAN)
```bash
# Find your local IP
ipconfig  # Windows
ifconfig  # Mac/Linux

# Players connect to: ws://YOUR_LOCAL_IP:8080
```

### Cloud (e.g., Railway, Render, Fly.io)
```bash
# Set PORT environment variable
PORT=3000 node rummy-server.js

# Update WebSocket URL in the HTML to your deployed URL
# ws://your-app.railway.app  or  wss://your-app.render.com
```

### HTTPS / WSS
For production, use `wss://` (WebSocket Secure). Put your server behind nginx with SSL.
