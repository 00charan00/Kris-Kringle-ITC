// Anonymous emoji reactions on dares. Each reaction is a counter that can only move by one at a
// time and never below zero (enforced in database.rules.json); nobody's identity is stored. This
// browser remembers which reactions it has given, in localStorage only, so a tap toggles them.
import { db, ref, runTransaction } from './firebase.js';
import { withTimeout, offlineError } from './database.js';

export const REACTIONS = [
  { key: 'laugh', emoji: '😂', label: 'Funny' },
  { key: 'fire', emoji: '🔥', label: 'Bold' },
  { key: 'clap', emoji: '👏', label: 'Respect' },
  { key: 'tree', emoji: '🎄', label: 'Festive' },
];

const storageKey = (gameId) => `kk:reacted:${gameId}`;

function readGiven(gameId) {
  try {
    return new Set(JSON.parse(localStorage.getItem(storageKey(gameId)) || '[]'));
  } catch {
    return new Set();
  }
}

function writeGiven(gameId, set) {
  try {
    localStorage.setItem(storageKey(gameId), JSON.stringify([...set]));
  } catch {
    /* storage unavailable: the reaction still counts, it just isn't remembered */
  }
}

export const hasReacted = (gameId, dareId, key) => readGiven(gameId).has(`${dareId}:${key}`);

function remember(gameId, dareId, key, on) {
  const given = readGiven(gameId);
  if (on) given.add(`${dareId}:${key}`);
  else given.delete(`${dareId}:${key}`);
  writeGiven(gameId, given);
}

/**
 * Gives the reaction, or takes it back if this browser already gave it. The new state is
 * remembered before the write so a double tap can't count twice, and rolled back on failure.
 */
export async function toggleReaction(gameId, dareId, key, online = true) {
  if (!online) throw offlineError();
  if (!REACTIONS.some((r) => r.key === key)) throw new Error('Unknown reaction.');
  const removing = hasReacted(gameId, dareId, key);
  remember(gameId, dareId, key, !removing);
  try {
    await withTimeout(runTransaction(ref(db, `games/${gameId}/reactions/${dareId}/${key}`), (n) => {
      const cur = Number(n) || 0;
      if (!removing) return cur + 1;
      return cur > 0 ? cur - 1 : undefined; // undefined aborts: nothing left to take back
    }));
    return removing ? 'removed' : 'added';
  } catch (err) {
    remember(gameId, dareId, key, removing);
    throw err;
  }
}
