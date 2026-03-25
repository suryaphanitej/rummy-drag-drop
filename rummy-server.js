/**
 * Rummy 13 - Real-time Multiplayer WebSocket Server
 * Run: node rummy-server.js
 * Dependencies: npm install ws uuid
 */

const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');

const PORT = process.env.PORT || 8080;
const TURN_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes
const MAX_PLAYERS = 6;
const MIN_PLAYERS = 2;

// ─── Deck Utilities ───────────────────────────────────────────────────────────

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

function createDeck(deckIndex = 0) {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ suit, rank, id: `${rank}${suit}_${deckIndex}`, isJoker: false });
    }
  }
  // Add 2 printed jokers per deck
  deck.push({ suit: '🃏', rank: 'JK', id: `JK1_${deckIndex}`, isJoker: true });
  deck.push({ suit: '🃏', rank: 'JK', id: `JK2_${deckIndex}`, isJoker: true });
  return deck;
}

function shuffle(deck) {
  const d = [...deck];
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

function getCardValue(rank) {
  if (rank === 'A') return 1;
  if (['J', 'Q', 'K'].includes(rank)) return 10;
  if (rank === 'JK') return 0;
  return parseInt(rank);
}

// ─── Validation Logic ─────────────────────────────────────────────────────────

function rankIndex(rank) {
  return RANKS.indexOf(rank);
}

function isValidSequence(cards, wildJoker) {
  if (cards.length < 3) return false;
  const nonJokers = cards.filter(c => !c.isJoker && c.rank !== wildJoker?.rank);
  const jokerCount = cards.length - nonJokers.length;

  if (nonJokers.length === 0) return false;

  // All same suit
  const suit = nonJokers[0].suit;
  if (nonJokers.some(c => c.suit !== suit)) return false;

  const indices = nonJokers.map(c => rankIndex(c.rank)).sort((a, b) => a - b);

  // Check consecutive with joker fill
  let gaps = 0;
  for (let i = 1; i < indices.length; i++) {
    const diff = indices[i] - indices[i - 1];
    if (diff === 0) return false; // duplicate rank
    gaps += diff - 1;
  }
  return gaps <= jokerCount;
}

function isPureSequence(cards) {
  if (cards.length < 3) return false;
  if (cards.some(c => c.isJoker)) return false;
  const suit = cards[0].suit;
  if (cards.some(c => c.suit !== suit)) return false;
  const indices = cards.map(c => rankIndex(c.rank)).sort((a, b) => a - b);
  for (let i = 1; i < indices.length; i++) {
    if (indices[i] - indices[i - 1] !== 1) return false;
  }
  return true;
}

function isValidSet(cards, wildJoker) {
  if (cards.length < 3 || cards.length > 4) return false;
  const nonJokers = cards.filter(c => !c.isJoker && c.rank !== wildJoker?.rank);
  if (nonJokers.length === 0) return false;

  const rank = nonJokers[0].rank;
  if (nonJokers.some(c => c.rank !== rank)) return false;

  const suits = nonJokers.map(c => c.suit);
  const uniqueSuits = new Set(suits);
  if (uniqueSuits.size !== suits.length) return false; // duplicate suits

  return true;
}

function validateGroups(groups, wildJoker) {
  if (groups.length === 0) return { valid: false, reason: 'No groups formed' };

  const results = groups.map(group => {
    const seq = isValidSequence(group, wildJoker);
    const set = isValidSet(group, wildJoker);
    const pure = isPureSequence(group);
    return { valid: seq || set, isPure: pure, isSeq: seq, isSet: set };
  });

  const allValid = results.every(r => r.valid);
  if (!allValid) {
    const idx = results.findIndex(r => !r.valid);
    return { valid: false, reason: `Group ${idx + 1} is invalid` };
  }

  const hasPureSeq = results.some(r => r.isPure);
  if (!hasPureSeq) {
    return { valid: false, reason: 'Must have at least one pure sequence' };
  }

  const pureCount = results.filter(r => r.isPure).length;
  const hasSecondSeqOrSet = results.some((r, i) => {
    if (results.filter((_,j) => j <= i && results[j].isPure).length > 1) return true;
    return r.isSeq || r.isSet;
  });

  const seqCount = results.filter(r => r.isSeq).length;
  if (seqCount < 1) return { valid: false, reason: 'Need at least one sequence' };

  const totalCards = groups.reduce((sum, g) => sum + g.length, 0);
  if (totalCards !== 13) return { valid: false, reason: `Expected 13 cards, got ${totalCards}` };

  return { valid: true, reason: 'Valid declaration!' };
}

function calcPoints(cards, wildJoker) {
  return cards.reduce((sum, c) => {
    if (c.isJoker || c.rank === wildJoker?.rank) return sum;
    return sum + getCardValue(c.rank);
  }, 0);
}

// ─── Game State ───────────────────────────────────────────────────────────────

const tables = new Map(); // tableId -> tableState

function createTable(tableId, hostId, hostName, maxPlayers) {
  return {
    id: tableId,
    hostId,
    maxPlayers: Math.min(maxPlayers, MAX_PLAYERS),
    players: [],       // { id, name, ws, hand, groups, connected, points }
    spectators: [],
    status: 'waiting', // waiting | playing | finished | suspended
    deck: [],
    discardPile: [],
    wildJoker: null,
    currentTurnIndex: 0,
    turnTimer: null,
    turnStartedAt: null,
    lastDiscard: null,
    roundNumber: 0,
    winner: null,
    createdAt: Date.now(),
  };
}

// ─── WebSocket Server ─────────────────────────────────────────────────────────

const wss = new WebSocket.Server({ port: PORT });
console.log(`🃏 Rummy Server running on ws://localhost:${PORT}`);

function send(ws, msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcast(table, msg, excludeId = null) {
  for (const p of table.players) {
    if (p.id !== excludeId && p.ws) send(p.ws, msg);
  }
}

function broadcastAll(table, msg) {
  broadcast(table, msg);
}

function tablePublicState(table) {
  return {
    id: table.id,
    status: table.status,
    maxPlayers: table.maxPlayers,
    wildJoker: table.wildJoker,
    discardPile: table.discardPile,
    currentTurnIndex: table.currentTurnIndex,
    turnStartedAt: table.turnStartedAt,
    roundNumber: table.roundNumber,
    winner: table.winner,
    lastDiscard: table.lastDiscard,
    players: table.players.map(p => ({
      id: p.id,
      name: p.name,
      connected: p.connected,
      cardCount: p.hand ? p.hand.length : 0,
      points: p.points,
      groupCount: p.groups ? p.groups.length : 0,
    })),
  };
}

function sendFullState(table, player) {
  send(player.ws, {
    type: 'full_state',
    table: tablePublicState(table),
    myHand: player.hand,
    myGroups: player.groups,
    myId: player.id,
  });
}

function startGame(table) {
  // Build deck(s) based on player count
  const deckCount = table.players.length <= 2 ? 1 : 2;
  let fullDeck = [];
  for (let i = 0; i < deckCount; i++) fullDeck = fullDeck.concat(createDeck(i));
  fullDeck = shuffle(fullDeck);

  // Deal 13 cards to each player
  for (const p of table.players) {
    p.hand = fullDeck.splice(0, 13);
    p.groups = [];
    p.points = 0;
  }

  // Wild joker - top card after dealing
  table.wildJoker = fullDeck.splice(0, 1)[0];
  // If the wild joker drawn is a printed joker, wildJoker rank = null (all same-rank cards act normal)
  if (table.wildJoker.isJoker) table.wildJoker = null;

  table.deck = fullDeck;
  table.discardPile = [table.deck.splice(0, 1)[0]]; // open first card
  table.currentTurnIndex = 0;
  table.status = 'playing';
  table.roundNumber++;
  table.winner = null;
  table.lastDiscard = null;

  broadcastAll(table, {
    type: 'game_started',
    table: tablePublicState(table),
  });

  // Send individual hands
  for (const p of table.players) {
    sendFullState(table, p);
  }

  startTurnTimer(table);
}

function startTurnTimer(table) {
  clearTurnTimer(table);
  table.turnStartedAt = Date.now();

  broadcastAll(table, {
    type: 'turn_changed',
    currentTurnIndex: table.currentTurnIndex,
    turnStartedAt: table.turnStartedAt,
    playerId: table.players[table.currentTurnIndex]?.id,
    playerName: table.players[table.currentTurnIndex]?.name,
  });

  table.turnTimer = setTimeout(() => {
    autoPassTurn(table);
  }, TURN_TIMEOUT_MS);
}

function clearTurnTimer(table) {
  if (table.turnTimer) {
    clearTimeout(table.turnTimer);
    table.turnTimer = null;
  }
}

function autoPassTurn(table) {
  if (table.status !== 'playing') return;
  const player = table.players[table.currentTurnIndex];

  broadcastAll(table, {
    type: 'turn_auto_passed',
    playerId: player?.id,
    playerName: player?.name,
  });

  // Auto-draw and discard a random card
  if (player && player.hand && player.hand.length > 0) {
    if (table.deck.length === 0) reshuffleDeck(table);
    const drawn = table.deck.splice(0, 1)[0];
    player.hand.push(drawn);
    // Discard a random card
    const discardIdx = Math.floor(Math.random() * player.hand.length);
    const discarded = player.hand.splice(discardIdx, 1)[0];
    table.discardPile.push(discarded);
    table.lastDiscard = { card: discarded, playerId: player.id, playerName: player.name };

    send(player.ws, { type: 'hand_updated', hand: player.hand });
  }

  advanceTurn(table);
}

function advanceTurn(table) {
  table.currentTurnIndex = (table.currentTurnIndex + 1) % table.players.length;
  // Skip disconnected players
  let tries = 0;
  while (!table.players[table.currentTurnIndex].connected && tries < table.players.length) {
    table.currentTurnIndex = (table.currentTurnIndex + 1) % table.players.length;
    tries++;
  }

  broadcastAll(table, {
    type: 'table_updated',
    table: tablePublicState(table),
  });

  startTurnTimer(table);
}

function reshuffleDeck(table) {
  if (table.discardPile.length <= 1) return;
  const top = table.discardPile.pop();
  table.deck = shuffle(table.discardPile);
  table.discardPile = [top];
  broadcastAll(table, { type: 'deck_reshuffled' });
}

function checkSuspend(table) {
  const anyConnected = table.players.some(p => p.connected);
  if (!anyConnected && table.status === 'playing') {
    clearTurnTimer(table);
    table.status = 'suspended';
    console.log(`Table ${table.id} suspended (all disconnected)`);
  }
}

// ─── Message Handlers ─────────────────────────────────────────────────────────

wss.on('connection', (ws) => {
  let playerId = null;
  let tableId = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    switch (msg.type) {

      case 'create_table': {
        const tid = msg.tableId || uuidv4().slice(0, 6).toUpperCase();
        if (tables.has(tid)) {
          send(ws, { type: 'error', message: 'Table ID already exists, try another.' });
          return;
        }
        playerId = msg.playerId || uuidv4();
        tableId = tid;
        const table = createTable(tid, playerId, msg.playerName || 'Host', msg.maxPlayers || 4);
        const player = {
          id: playerId, name: msg.playerName || 'Host',
          ws, hand: [], groups: [], connected: true, points: 0,
        };
        table.players.push(player);
        tables.set(tid, table);
        ws.playerId = playerId;
        ws.tableId = tid;
        send(ws, { type: 'table_created', tableId: tid, playerId, table: tablePublicState(table) });
        console.log(`Table ${tid} created by ${player.name}`);
        break;
      }

      case 'join_table': {
        const table = tables.get(msg.tableId);
        if (!table) { send(ws, { type: 'error', message: 'Table not found' }); return; }

        // Rejoin?
        const existing = table.players.find(p => p.id === msg.playerId);
        if (existing) {
          existing.ws = ws;
          existing.connected = true;
          playerId = existing.id;
          tableId = table.id;
          ws.playerId = playerId;
          ws.tableId = tableId;

          // Resume suspended game
          if (table.status === 'suspended') {
            table.status = 'playing';
            broadcastAll(table, { type: 'game_resumed', playerName: existing.name });
            startTurnTimer(table);
          }

          sendFullState(table, existing);
          broadcast(table, {
            type: 'player_rejoined',
            playerId: existing.id,
            playerName: existing.name,
            table: tablePublicState(table),
          }, existing.id);
          console.log(`${existing.name} rejoined table ${tableId}`);
          return;
        }

        if (table.status !== 'waiting') { send(ws, { type: 'error', message: 'Game already in progress' }); return; }
        if (table.players.length >= table.maxPlayers) { send(ws, { type: 'error', message: 'Table is full' }); return; }

        playerId = msg.playerId || uuidv4();
        tableId = msg.tableId;
        ws.playerId = playerId;
        ws.tableId = tableId;

        const newPlayer = {
          id: playerId, name: msg.playerName || 'Player',
          ws, hand: [], groups: [], connected: true, points: 0,
        };
        table.players.push(newPlayer);
        send(ws, { type: 'joined_table', tableId, playerId, table: tablePublicState(table) });
        broadcast(table, {
          type: 'player_joined',
          playerId,
          playerName: newPlayer.name,
          table: tablePublicState(table),
        }, playerId);
        console.log(`${newPlayer.name} joined table ${tableId}`);
        break;
      }

      case 'start_game': {
        const table = tables.get(ws.tableId);
        if (!table) return;
        if (table.hostId !== ws.playerId) { send(ws, { type: 'error', message: 'Only host can start' }); return; }
        if (table.players.length < MIN_PLAYERS) { send(ws, { type: 'error', message: `Need at least ${MIN_PLAYERS} players` }); return; }
        if (table.status !== 'waiting') { send(ws, { type: 'error', message: 'Game already started' }); return; }
        startGame(table);
        break;
      }

      case 'draw_card': {
        const table = tables.get(ws.tableId);
        if (!table || table.status !== 'playing') return;
        const player = table.players.find(p => p.id === ws.playerId);
        if (!player) return;
        if (table.players[table.currentTurnIndex].id !== ws.playerId) {
          send(ws, { type: 'error', message: 'Not your turn' }); return;
        }

        let drawnCard;
        if (msg.source === 'discard') {
          if (table.discardPile.length === 0) { send(ws, { type: 'error', message: 'Discard pile empty' }); return; }
          drawnCard = table.discardPile.pop();
          broadcastAll(table, { type: 'discard_pile_updated', discardPile: table.discardPile, table: tablePublicState(table) });
        } else {
          if (table.deck.length === 0) reshuffleDeck(table);
          if (table.deck.length === 0) { send(ws, { type: 'error', message: 'Deck empty' }); return; }
          drawnCard = table.deck.splice(0, 1)[0];
        }

        player.hand.push(drawnCard);
        send(ws, { type: 'card_drawn', card: drawnCard, source: msg.source, hand: player.hand });
        broadcastAll(table, { type: 'table_updated', table: tablePublicState(table) });
        break;
      }

      case 'discard_card': {
        const table = tables.get(ws.tableId);
        if (!table || table.status !== 'playing') return;
        const player = table.players.find(p => p.id === ws.playerId);
        if (!player) return;
        if (table.players[table.currentTurnIndex].id !== ws.playerId) {
          send(ws, { type: 'error', message: 'Not your turn' }); return;
        }

        const cardIdx = player.hand.findIndex(c => c.id === msg.cardId);
        if (cardIdx === -1) { send(ws, { type: 'error', message: 'Card not in hand' }); return; }

        const [discarded] = player.hand.splice(cardIdx, 1);
        table.discardPile.push(discarded);
        table.lastDiscard = { card: discarded, playerId: player.id, playerName: player.name };

        send(ws, { type: 'hand_updated', hand: player.hand });
        broadcastAll(table, {
          type: 'card_discarded',
          card: discarded,
          playerId: player.id,
          playerName: player.name,
          discardPile: table.discardPile,
          table: tablePublicState(table),
        });

        advanceTurn(table);
        break;
      }

      case 'update_groups': {
        const table = tables.get(ws.tableId);
        if (!table) return;
        const player = table.players.find(p => p.id === ws.playerId);
        if (!player) return;
        // Store groups temporarily (for arrangement)
        player.groups = msg.groups || [];
        send(ws, { type: 'groups_updated', groups: player.groups });
        break;
      }

      case 'declare': {
        const table = tables.get(ws.tableId);
        if (!table || table.status !== 'playing') return;
        const player = table.players.find(p => p.id === ws.playerId);
        if (!player) return;
        if (table.players[table.currentTurnIndex].id !== ws.playerId) {
          send(ws, { type: 'error', message: 'Not your turn to declare' }); return;
        }

        const allCards = msg.groups.flat();
        if (allCards.length !== 13) {
          send(ws, { type: 'error', message: 'Must have exactly 13 cards in groups' }); return;
        }

        const validation = validateGroups(msg.groups, table.wildJoker);
        if (!validation.valid) {
          // Invalid declaration - penalty 80 points
          player.points += 80;
          send(ws, { type: 'invalid_declare', reason: validation.reason, penalty: 80 });
          broadcastAll(table, {
            type: 'player_penalty',
            playerId: player.id,
            playerName: player.name,
            penalty: 80,
            reason: 'Invalid declaration',
          });
          return;
        }

        // Valid declaration!
        clearTurnTimer(table);
        table.status = 'finished';
        table.winner = { id: player.id, name: player.name };

        // Calculate points for other players
        for (const p of table.players) {
          if (p.id !== player.id) {
            p.points += calcPoints(p.hand, table.wildJoker);
          }
        }

        broadcastAll(table, {
          type: 'game_over',
          winner: table.winner,
          scores: table.players.map(p => ({ id: p.id, name: p.name, points: p.points })),
          winnerGroups: msg.groups,
          table: tablePublicState(table),
        });
        break;
      }

      case 'validate_groups': {
        const table = tables.get(ws.tableId);
        if (!table) return;
        const result = validateGroups(msg.groups, table.wildJoker);
        send(ws, { type: 'validation_result', ...result, groups: msg.groups.map(g => {
          const seq = isValidSequence(g, table.wildJoker);
          const set = isValidSet(g, table.wildJoker);
          const pure = isPureSequence(g);
          return { valid: seq || set, isPure: pure, isSeq: seq, isSet: set, cards: g };
        })});
        break;
      }

      case 'chat': {
        const table = tables.get(ws.tableId);
        if (!table) return;
        const player = table.players.find(p => p.id === ws.playerId);
        broadcastAll(table, {
          type: 'chat',
          playerId: ws.playerId,
          playerName: player?.name || 'Unknown',
          message: (msg.message || '').slice(0, 200),
          timestamp: Date.now(),
        });
        break;
      }

      case 'restart_game': {
        const table = tables.get(ws.tableId);
        if (!table) return;
        if (table.hostId !== ws.playerId) { send(ws, { type: 'error', message: 'Only host can restart' }); return; }
        if (table.status !== 'finished') { send(ws, { type: 'error', message: 'Game not finished yet' }); return; }
        // Reset for new round
        for (const p of table.players) { p.hand = []; p.groups = []; }
        table.status = 'waiting';
        broadcastAll(table, { type: 'game_restarted', table: tablePublicState(table) });
        break;
      }

      case 'ping':
        send(ws, { type: 'pong' });
        break;
    }
  });

  ws.on('close', () => {
    if (!ws.playerId || !ws.tableId) return;
    const table = tables.get(ws.tableId);
    if (!table) return;

    const player = table.players.find(p => p.id === ws.playerId);
    if (player) {
      player.connected = false;
      player.ws = null;
      console.log(`${player.name} disconnected from table ${ws.tableId}`);
      broadcast(table, {
        type: 'player_disconnected',
        playerId: player.id,
        playerName: player.name,
        table: tablePublicState(table),
      });
      checkSuspend(table);

      // If it was their turn, start timer if still playing
      if (table.status === 'playing') {
        const currentPlayer = table.players[table.currentTurnIndex];
        if (currentPlayer && !currentPlayer.connected) {
          // Auto-pass immediately after short delay
          clearTurnTimer(table);
          setTimeout(() => autoPassTurn(table), 3000);
        }
      }
    }
  });

  ws.on('error', (err) => console.error('WS error:', err.message));
});

// Cleanup old/finished tables every hour
setInterval(() => {
  const oneHour = 60 * 60 * 1000;
  for (const [id, table] of tables) {
    if ((table.status === 'finished' || table.status === 'suspended') &&
        Date.now() - table.createdAt > oneHour) {
      clearTurnTimer(table);
      tables.delete(id);
      console.log(`Cleaned up table ${id}`);
    }
  }
}, 60 * 60 * 1000);
