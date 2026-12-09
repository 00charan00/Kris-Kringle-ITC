// Anonymous emoji reactions on dares. Each reaction is a counter that can only go up by one
// (enforced in database.rules.json); nobody's identity is stored. This browser remembers which
// reactions it has already given, in localStorage only, so one person can't keep tapping.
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

/** Adds one reaction. It is remembered before the write so a double tap can't count twice. */
export async function addReaction(gameId, dareId, key, online = true) {
  if (!online) throw offlineError();
  if (!REACTIONS.some((r) => r.key === key)) throw new Error('Unknown reaction.');
  if (hasReacted(gameId, dareId, key)) return 'already';
  remember(gameId, dareId, key, true);
  try {
    await withTimeout(runTransaction(ref(db, `games/${gameId}/reactions/${dareId}/${key}`), (n) => (Number(n) || 0) + 1));
    return 'added';
  } catch (err) {
    remember(gameId, dareId, key, false);
    throw err;
  }
}
