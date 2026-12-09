// Dare operations. Submitters are never identified: a dare only stores its text,
// the assigned player, status and timestamps.
import { db, ref, set, update, remove, push, get, serverTimestamp } from './firebase.js';
import { withTimeout, isPermissionError, offlineError } from './database.js';

export const DARE_MAX = 280;

/** Pre-generate the dare ID when the modal opens: re-sending the same ID can never create a duplicate. */
export const newDareId = (gameId) => push(ref(db, `games/${gameId}/dares`)).key;

export function validateDare({ description, assignedPlayerId }, game) {
  const text = (description || '').trim();
  if (!text) return 'Please describe the dare.';
  if (text.length > DARE_MAX) return `Keep it under ${DARE_MAX} characters.`;
  if (!assignedPlayerId) return 'Choose who the dare is for.';
  if (!game.playersById[assignedPlayerId]) return 'That player is not in this game.';
  return null;
}

export async function submitDare(gameId, dareId, { description, assignedPlayerId }, online = true) {
  if (!online) throw offlineError();
  const dareRef = ref(db, `games/${gameId}/dares/${dareId}`);
  const text = description.trim();
  try {
    await withTimeout(
      set(dareRef, {
        description: text,
        assignedPlayerId,
        status: 'pending',
        createdAt: serverTimestamp(),
      })
    );
  } catch (err) {
    // A retry after a slow-but-successful first attempt is rejected by the rules
    // (dare already exists). Treat "already saved with the same text" as success.
    if (isPermissionError(err)) {
      const snap = await get(dareRef).catch(() => null);
      if (snap?.exists() && snap.val().description === text) return;
    }
    throw err;
  }
}

/**
 * Returns 'completed' or 'already' (someone else completed it first). The password is checked by
 * the database rules, not here: it is written to `completionKeys/`, which nobody can read, in the
 * same atomic update as the status change, and the rules reject both unless it matches.
 */
export async function completeDare(gameId, dareId, password, online = true) {
  if (!online) throw offlineError();
  const dareRef = ref(db, `games/${gameId}/dares/${dareId}`);
  try {
    await withTimeout(update(ref(db), {
      [`completionKeys/${gameId}/${dareId}`]: password,
      [`games/${gameId}/dares/${dareId}/status`]: 'completed',
      [`games/${gameId}/dares/${dareId}/completedAt`]: serverTimestamp(),
    }));
    return 'completed';
  } catch (err) {
    // Rules only allow pending -> completed with the right password, so a denial means either
    // the dare is already completed or the password was wrong.
    if (isPermissionError(err)) {
      const snap = await get(dareRef).catch(() => null);
      if (snap?.exists() && snap.val().status === 'completed') return 'already';
      const e = new Error('Wrong password.');
      e.code = 'wrong-password';
      throw e;
    }
    throw err;
  }
}

/* ---------- search / filter / sort (pure) ---------- */
export function filterDares(dares, game, { query = '', playerId = 'all', status = 'all', sort = 'newest' } = {}) {
  const q = query.trim().toLowerCase();
  const key = (d) => (d.status === 'completed' ? d.completedAt || d.createdAt : d.createdAt);
  return dares
    .filter((d) => (status === 'all' ? true : d.status === status))
    .filter((d) => (playerId === 'all' ? true : d.assignedPlayerId === playerId))
    .filter((d) => {
      if (!q) return true;
      const name = (game.playersById[d.assignedPlayerId]?.name || '').toLowerCase();
      return d.description.toLowerCase().includes(q) || name.includes(q);
    })
    .sort((a, b) => (sort === 'oldest' ? key(a) - key(b) : key(b) - key(a)));
}
