// Players (the dropdown list for assigning dares). Anyone can add a player; nobody can remove one.
import { db, ref, set, push, serverTimestamp } from './firebase.js';
import { withTimeout, offlineError } from './database.js';

export const PLAYER_MAX = 40;
export const MAX_PLAYERS = 100;

export function validatePlayerName(name, players) {
  const n = (name || '').trim();
  if (!n) return 'Enter a name.';
  if (n.length > PLAYER_MAX) return `Names can be at most ${PLAYER_MAX} characters.`;
  if (players.some((p) => p.name.trim().toLowerCase() === n.toLowerCase())) return `"${n}" is already on the list.`;
  if (players.length >= MAX_PLAYERS) return `A game can have at most ${MAX_PLAYERS} players.`;
  return null;
}

export const newPlayerId = (gameId) => push(ref(db, `games/${gameId}/players`)).key;

export function addPlayer(gameId, name, online = true, playerId = newPlayerId(gameId)) {
  if (!online) return Promise.reject(offlineError());
  return withTimeout(set(ref(db, `games/${gameId}/players/${playerId}`), { name: name.trim(), createdAt: serverTimestamp() }));
}

export const percent = (done, total) => (total ? Math.round((done / total) * 100) : 0);

export function playerStats(game) {
  return game.players.map((p) => {
    const mine = game.dares.filter((d) => d.assignedPlayerId === p.id);
    const completed = mine.filter((d) => d.status === 'completed').length;
    return { ...p, total: mine.length, completed, pending: mine.length - completed, percent: percent(completed, mine.length) };
  });
}

export function gameTotals(game) {
  const total = game.dares.length;
  const completed = game.dares.filter((d) => d.status === 'completed').length;
  return { players: game.players.length, total, completed, pending: total - completed, percent: percent(completed, total) };
}
