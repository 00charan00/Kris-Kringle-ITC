// Realtime Database helpers: connection state, game subscription, normalisation,
// timeouts and friendly error messages. Firebase is always the source of truth.
import { db, ref, onValue } from './firebase.js';

/* ---------- connection ---------- */
export function watchConnection(callback) {
  return onValue(ref(db, '.info/connected'), (snap) => callback(snap.val() === true));
}

/* ---------- subscriptions (one active game listener at a time) ---------- */
let gameUnsub = null;

export function unsubscribeGame() {
  if (gameUnsub) {
    gameUnsub();
    gameUnsub = null;
  }
}

/**
 * Subscribe to a single game. Any previous game listener is detached first so
 * listeners can never stack up.
 * handlers: { onData(game), onMissing(), onError(err) }
 */
export function subscribeGame(gameId, { onData, onMissing, onError }) {
  unsubscribeGame();
  gameUnsub = onValue(
    ref(db, `games/${gameId}`),
    (snap) => {
      if (!snap.exists()) return onMissing();
      onData(normalizeGame(gameId, snap.val()));
    },
    (err) => onError(err)
  );
  return unsubscribeGame;
}

/* ---------- normalisation ---------- */
export function normalizeGame(id, raw) {
  const info = raw.info || {};
  const players = Object.entries(raw.players || {})
    .map(([pid, p]) => ({ id: pid, name: String(p.name ?? ''), createdAt: p.createdAt || 0 }))
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  const reactions = raw.reactions || {};
  const dares = Object.entries(raw.dares || {}).map(([did, d]) => ({
    id: did,
    description: String(d.description ?? ''),
    assignedPlayerId: d.assignedPlayerId,
    status: d.status === 'completed' ? 'completed' : 'pending',
    createdAt: d.createdAt || 0,
    completedAt: d.completedAt || null,
    reactions: cleanCounts(reactions[did]),
  }));
  const playersById = Object.fromEntries(players.map((p) => [p.id, p]));
  return {
    id,
    info: {
      name: info.name || 'Untitled game',
      description: info.description || '',
      createdAt: info.createdAt || 0,
    },
    players,
    playersById,
    dares,
  };
}

function cleanCounts(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) if (Number.isFinite(v) && v > 0) out[k] = v;
  return out;
}

/* ---------- write safety ---------- */
export function withTimeout(promise, ms = 10000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const e = new Error('Timed out waiting for the server.');
      e.code = 'timeout';
      reject(e);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export const isPermissionError = (err) =>
  /permission[_-]denied/i.test(String(err?.code || '')) || /permission[_ -]denied/i.test(String(err?.message || ''));

export function friendlyError(err) {
  const code = String(err?.code || '');
  if (isPermissionError(err)) return 'That was not accepted. The game may no longer exist, or the entry was invalid.';
  if (code === 'timeout') return 'The server did not respond in time. Check your connection and try again.';
  if (code === 'offline') return "You're offline. Reconnect and try again.";
  if (code.includes('network')) return 'Network problem. Check your connection and try again.';
  return err?.message || 'Something went wrong. Please try again.';
}

export function offlineError() {
  const e = new Error("You're offline. Reconnect and try again.");
  e.code = 'offline';
  return e;
}
