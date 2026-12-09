// Game creation (anyone), sharing links, JSON export and summary. There is no owner or admin.
import { db, ref, set, get, serverTimestamp } from './firebase.js';
import { withTimeout, offlineError } from './database.js';
import { gameTotals, playerStats, PLAYER_MAX, MAX_PLAYERS, addPlayer, newPlayerId } from './players.js';

export const GAME_NAME_MAX = 80;
export const GAME_DESC_MAX = 300;
const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion

/* ---------- IDs and links ---------- */
export function generateGameId(length = 8) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join('');
}

export function gameUrl(gameId) {
  const url = new URL('/', window.location.origin);
  url.searchParams.set('game', gameId);
  return url.toString();
}

export const normalizeGameId = (raw) => String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Reads the game ID from ?game=ABC123 or /g/ABC123. */
export function gameIdFromLocation(loc = window.location) {
  const fromQuery = new URLSearchParams(loc.search).get('game');
  const fromPath = loc.pathname.match(/^\/g\/([^/]+)/)?.[1];
  return normalizeGameId(fromQuery || fromPath) || null;
}

/* ---------- validation ---------- */
export function parsePlayerNames(text) {
  const seen = new Set();
  const names = [];
  for (const part of String(text || '').split(/[\n,;]+/)) {
    const n = part.trim();
    if (n && !seen.has(n.toLowerCase())) {
      seen.add(n.toLowerCase());
      names.push(n);
    }
  }
  return names;
}

export function validateGameInput({ name, description, playerNames }) {
  if (!name.trim()) return 'Give the game a name.';
  if (name.trim().length > GAME_NAME_MAX) return `Game name must be ${GAME_NAME_MAX} characters or fewer.`;
  if ((description || '').length > GAME_DESC_MAX) return `Description must be ${GAME_DESC_MAX} characters or fewer.`;
  if (playerNames.length > MAX_PLAYERS) return `At most ${MAX_PLAYERS} participants.`;
  const tooLong = playerNames.find((n) => n.length > PLAYER_MAX);
  if (tooLong) return `"${tooLong.slice(0, 20)}…" is longer than ${PLAYER_MAX} characters.`;
  return null;
}

/* ---------- create ---------- */
async function uniqueGameId() {
  for (let i = 0; i < 5; i++) {
    const id = generateGameId();
    const snap = await get(ref(db, `games/${id}/info`));
    if (!snap.exists()) return id;
  }
  throw new Error('Could not generate a unique game ID. Please try again.');
}

/** Creates the game, then its starting players (the list can be extended by anyone later). */
export async function createGame({ name, description, playerNames = [] }, online = true) {
  if (!online) throw offlineError();
  const id = await uniqueGameId();
  const info = { name: name.trim(), createdAt: serverTimestamp() };
  if (description?.trim()) info.description = description.trim();
  await withTimeout(set(ref(db, `games/${id}/info`), info));
  await Promise.all(playerNames.map((n) => addPlayer(id, n, true, newPlayerId(id))));
  return id;
}

/* ---------- activity feed (pure) ---------- */
// Players added in the first minute were entered on the create form, so they are part of "game started".
const SETUP_WINDOW_MS = 60 * 1000;

export function activityFeed(game, limit = 6) {
  const name = (id) => game.playersById[id]?.name || 'Unknown player';
  const events = [];
  if (game.info.createdAt) events.push({ type: 'game', at: game.info.createdAt, text: 'The game started' });
  for (const p of game.players) {
    if (p.createdAt - game.info.createdAt > SETUP_WINDOW_MS) events.push({ type: 'player', at: p.createdAt, text: `${p.name} joined the game` });
  }
  for (const d of game.dares) {
    if (d.createdAt) events.push({ type: 'dare', at: d.createdAt, text: `New dare for ${name(d.assignedPlayerId)}`, dareId: d.id });
    if (d.completedAt) events.push({ type: 'done', at: d.completedAt, text: `${name(d.assignedPlayerId)} completed a dare`, detail: d.description, dareId: d.id });
  }
  return events.sort((a, b) => b.at - a.at).slice(0, limit);
}

/* ---------- export / summary ---------- */
export function buildExport(game) {
  return {
    format: 'kris-kringle-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    game: { id: game.id, name: game.info.name, description: game.info.description },
    players: game.players.map((p) => ({ id: p.id, name: p.name, createdAt: p.createdAt })),
    dares: game.dares.map((d) => ({
      id: d.id, description: d.description, assignedPlayerId: d.assignedPlayerId,
      status: d.status, createdAt: d.createdAt, completedAt: d.completedAt, reactions: d.reactions,
    })),
  };
}

export function buildSummaryText(game) {
  const t = gameTotals(game);
  const fmt = (ts) => (ts ? new Date(ts).toLocaleString() : '—');
  const name = (d) => game.playersById[d.assignedPlayerId]?.name || 'Unknown';
  const pending = game.dares.filter((d) => d.status === 'pending').sort((a, b) => a.createdAt - b.createdAt);
  const done = game.dares.filter((d) => d.status === 'completed').sort((a, b) => a.completedAt - b.completedAt);
  return [
    game.info.name,
    '='.repeat(Math.max(8, game.info.name.length)),
    game.info.description || null,
    `Players: ${t.players}   Dares: ${t.total}   Completed: ${t.completed}   Pending: ${t.pending}   (${t.percent}% done)`,
    '',
    'PLAYERS',
    ...playerStats(game).map((p) => `- ${p.name}: ${p.completed}/${p.total} completed (${p.percent}%)`),
    '',
    'PENDING DARES',
    ...(pending.length ? pending.map((d) => `- [${name(d)}] ${d.description} (added ${fmt(d.createdAt)})`) : ['(none)']),
    '',
    'COMPLETED DARES',
    ...(done.length ? done.map((d) => `- [${name(d)}] ${d.description} (completed ${fmt(d.completedAt)})`) : ['(none)']),
  ].filter((l) => l !== null).join('\n') + '\n';
}
