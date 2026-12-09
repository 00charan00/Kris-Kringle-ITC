// Participant board: no login, real-time via a single Firebase listener.
import { isConfigured } from './firebase.js';
import { watchConnection, subscribeGame, unsubscribeGame, friendlyError, isPermissionError } from './database.js';
import {
  gameIdFromLocation, normalizeGameId, gameUrl, buildSummaryText, buildExport, createGame, parsePlayerNames, validateGameInput,
  activityFeed,
} from './games.js';
import { newDareId, validateDare, submitDare, completeDare, filterDares, DARE_MAX } from './dares.js';
import { playerStats, gameTotals, leaderboard, addPlayer, newPlayerId, validatePlayerName } from './players.js';
import { REACTIONS, hasReacted, toggleReaction } from './reactions.js';
import { createSnow, snowPreference, saveSnowPreference } from './snow.js';
import {
  $, h, debounce, toast, formDialog, confetti, copyText, download, safeFilename,
  formatDate, randomMessage, emptyState, timeAgo, formatDuration,
} from './ui.js';

const state = {
  gameId: null,
  game: null,
  online: false,
  everConnected: false,
  filters: { query: '', playerId: 'all', status: 'all', sort: 'newest' },
  dareId: null, // pre-generated so a repeated click can never create a second dare
  submitting: false,
  completing: new Set(),
  reacting: new Set(), // "dareId:reaction" writes in flight
  mine: new Set(), // dare/player IDs this browser wrote, so live announcements skip our own actions
  view: 'dares', // 'dares' (default), 'dashboard' or 'players'
  popKey: null, // reaction that was just given, so it can bounce once
};

/* ---------- entrance animations ---------- */
// Full re-renders happen on every Firebase update, so only items seen for the first time
// get the entrance animation; everything else stays still.
const seenItems = new Set();
function enter(key, index = 0) {
  if (seenItems.has(key)) return {};
  seenItems.add(key);
  return { extraClass: ' is-new', style: `--i:${Math.min(index, 12)}` };
}

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Counts a number up (or down) to its new value. */
function countTo(el, value, suffix = '') {
  const from = Number(el.dataset.value ?? 0);
  el.dataset.value = value;
  if (from === value || prefersReducedMotion() || document.hidden) {
    el.textContent = `${value}${suffix}`;
    return;
  }
  cancelAnimationFrame(el._countFrame);
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / 700)); // a frame timestamp can predate `start`
    const eased = 1 - (1 - t) ** 3;
    el.textContent = `${Math.round(from + (value - from) * eased)}${suffix}`;
    if (t < 1) el._countFrame = requestAnimationFrame(step);
  };
  el._countFrame = requestAnimationFrame(step);
  if (value > from) {
    const tile = el.closest('.stat');
    tile?.classList.remove('bump');
    void tile?.offsetWidth; // restart the animation
    tile?.classList.add('bump');
  }
}

const VIEWS = ['dares', 'dashboard', 'players'];
const viewFromHash = () => (VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'dares');

const els = {
  connChip: $('#conn-chip'),
  connText: $('#conn-text'),
  banner: $('#offline-banner'),
  msg: $('#xmas-msg'),
};

/* ---------- view switching ---------- */
function show(view) {
  for (const id of ['loading', 'landing', 'error']) $(`#state-${id}`).hidden = id !== view;
  $('#board').hidden = view !== 'board';
  const live = view === 'board';
  $('#hero-actions').hidden = !live;
  $('#fab').hidden = !live;
}

function showError(title, text, art = 'snowman') {
  $('#error-title').textContent = title;
  $('#error-text').textContent = text;
  const holder = $('#error-art');
  holder.replaceChildren(emptyState(art, '', ''));
  show('error');
}

/* ---------- board tabs ---------- */
function setView(view, { updateHash = true } = {}) {
  state.view = VIEWS.includes(view) ? view : 'dares';
  for (const v of VIEWS) {
    const active = v === state.view;
    $(`#view-${v}`).hidden = !active;
    const tab = $(`#tab-${v}`);
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  if (updateHash) {
    const hash = state.view === 'dares' ? '' : `#${state.view}`;
    if (location.hash !== hash) history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
  }
}

/* ---------- connection status ---------- */
function setOnline(online) {
  state.online = online;
  if (online) state.everConnected = true;
  const connecting = !online && !state.everConnected && !state.offlineGrace;
  els.connChip.classList.toggle('is-online', online);
  els.connChip.classList.toggle('is-offline', !online && !connecting);
  els.connChip.classList.toggle('is-connecting', connecting);
  els.connText.textContent = online ? 'Live' : connecting ? 'Connecting…' : 'Offline';
  els.banner.hidden = online || connecting;
  updateActionState();
}

function updateActionState() {
  const canAdd = !!state.game;
  document.querySelectorAll('.js-add-dare').forEach((b) => { b.disabled = !canAdd; });
  document.querySelectorAll('.js-complete').forEach((b) => {
    b.disabled = !state.online || state.completing.has(b.dataset.id);
  });
  document.querySelectorAll('.js-react').forEach((b) => {
    b.disabled = !state.online || state.reacting.has(b.dataset.key);
  });
}

/* ---------- rendering ---------- */
function render() {
  const game = state.game;
  if (!game) return;
  document.title = `${game.info.name} · Kris Kringle Dare Board`;
  const nameEl = $('#game-name');
  nameEl.textContent = `🎁 ${game.info.name}`;
  nameEl.hidden = false;
  const descEl = $('#game-desc');
  descEl.textContent = game.info.description;
  descEl.hidden = !game.info.description;

  syncPlayerOptions(game);
  renderStats(game);
  renderLeaderboard(game);
  renderActivity(game);
  renderPlayers(game);
  renderDares(game);
  updateActionState();
}

function syncPlayerOptions(game) {
  const filter = $('#filter-player');
  const prev = state.filters.playerId;
  filter.replaceChildren(
    h('option', { value: 'all' }, 'All players'),
    ...game.players.map((p) => h('option', { value: p.id }, p.name))
  );
  if (prev !== 'all' && !game.playersById[prev]) state.filters.playerId = 'all';
  filter.value = state.filters.playerId;

  const select = $('#dare-player');
  const chosen = select.value;
  select.replaceChildren(
    h('option', { value: '', disabled: true, selected: !chosen }, 'Choose a player…'),
    ...game.players.map((p) => h('option', { value: p.id }, p.name))
  );
  if (chosen && game.playersById[chosen]) select.value = chosen;
}

function renderStats(game) {
  const t = gameTotals(game);
  countTo($('#stat-players'), t.players);
  countTo($('#stat-total'), t.total);
  countTo($('#stat-pending'), t.pending);
  countTo($('#stat-completed'), t.completed);
  countTo($('#stat-percent'), t.percent, '%');
  $('#stat-progress').setAttribute('aria-valuenow', t.percent);
  $('#stat-bar').style.width = `${t.percent}%`;
  $('#players-count').textContent = t.players;
  $('#dares-count').textContent = t.total;
}

const MEDALS = ['🥇', '🥈', '🥉'];

function renderLeaderboard(game) {
  const box = $('#leaderboard');
  const { top, mostDared, fastest } = leaderboard(game);
  if (!top.length && !mostDared) {
    box.replaceChildren(h('p', { class: 'panel-empty' }, 'No dares yet. The leaderboard fills up as dares get done.'));
    return;
  }
  const extras = [
    mostDared && h('li', {}, h('span', { class: 'lb-icon', 'aria-hidden': 'true' }, '🎯'),
      h('span', { class: 'lb-text' }, 'Most dared: ', h('b', {}, mostDared.name)),
      h('span', { class: 'lb-value' }, `${mostDared.total} dare${mostDared.total === 1 ? '' : 's'}`)),
    fastest && h('li', {}, h('span', { class: 'lb-icon', 'aria-hidden': 'true' }, '⚡'),
      h('span', { class: 'lb-text' }, 'Fastest: ', h('b', {}, fastest.player.name)),
      h('span', { class: 'lb-value' }, formatDuration(fastest.ms))),
  ];
  box.replaceChildren(
    top.length
      ? h('ol', { class: 'lb-list' }, top.map((p, i) => h('li', {},
        h('span', { class: 'lb-icon', 'aria-hidden': 'true' }, MEDALS[i]),
        h('span', { class: 'lb-text' }, h('b', {}, p.name)),
        h('span', { class: 'lb-value' }, `${p.completed} done`))))
      : h('p', { class: 'panel-empty' }, 'Nobody has completed a dare yet. Who will be first?'),
    h('ul', { class: 'lb-list lb-extras' }, extras)
  );
}

const ACTIVITY_ICONS = { game: '🎄', player: '🎅', dare: '🎁', done: '✅' };

function renderActivity(game) {
  const items = activityFeed(game, 6);
  const now = Date.now();
  $('#activity').replaceChildren(
    ...items.map((e) => {
      const body = [
        h('span', { class: 'act-text' }, e.text),
        h('time', { class: 'act-time', datetime: new Date(e.at).toISOString() }, timeAgo(e.at, now)),
        e.detail ? h('span', { class: 'act-detail' }, `“${e.detail}”`) : null,
      ];
      const anim = enter(`act:${e.type}:${e.dareId || e.text}:${e.at}`);
      return h('li', { class: `act act-${e.type}${anim.extraClass || ''}`, style: anim.style },
        h('span', { class: 'act-icon', 'aria-hidden': 'true' }, ACTIVITY_ICONS[e.type]),
        e.dareId
          ? h('button', { type: 'button', class: 'act-body act-link', title: 'Show this dare', onclick: () => spotlightDare(e.dareId) }, body)
          : h('span', { class: 'act-body' }, body));
    })
  );
}

function renderPlayers(game) {
  const box = $('#players');
  const stats = playerStats(game);
  if (!stats.length) {
    box.replaceChildren(emptyState('snowman', 'No players yet', 'Add the names of everyone who’s playing, then dares can be assigned to them.'));
    return;
  }
  box.replaceChildren(
    ...stats.map((p, i) => {
      const anim = enter(`player:${p.id}`, i);
      return h(
        'button',
        {
          type: 'button',
          class: `player-card${state.filters.playerId === p.id ? ' is-active' : ''}${anim.extraClass || ''}`,
          style: anim.style,
          'aria-pressed': state.filters.playerId === p.id,
          title: 'Show this player’s dares',
          onclick: () => {
            state.filters.playerId = p.id;
            $('#filter-player').value = p.id;
            render();
            setView('dares');
            window.scrollTo({ top: $('#board').offsetTop - 8, behavior: 'smooth' });
          },
        },
        h('span', { class: 'player-name' }, p.name),
        h(
          'span',
          { class: 'player-stats' },
          h('span', {}, h('b', {}, p.total), ' total'),
          h('span', {}, h('b', {}, p.pending), ' pending'),
          h('span', {}, h('b', {}, p.completed), ' done')
        ),
        h('span', { class: 'progress', role: 'progressbar', 'aria-valuenow': p.percent, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': `${p.name} completion` }, h('span', { style: `width:${p.percent}%` })),
        h('span', { class: 'player-percent' }, `${p.percent}% complete`)
      );
    })
  );
}

function dareCard(d, game, index = 0) {
  const done = d.status === 'completed';
  const player = game.playersById[d.assignedPlayerId];
  const anim = enter(`dare:${d.id}:${d.status}`, index); // a newly completed dare animates into its new column
  return h(
    'article',
    { class: `dare-card ${done ? 'is-done' : 'is-pending'}${anim.extraClass || ''}`, style: anim.style, dataset: { id: d.id } },
    h('div', { class: 'dare-top' }, h('span', { class: `badge ${done ? 'badge-done' : 'badge-pending'}` }, done ? '✅ Completed' : '⏳ Pending')),
    h('p', { class: 'dare-text' }, d.description),
    h(
      'div',
      { class: 'dare-meta' },
      h('span', { class: 'dare-for' }, '🎯 ', player ? player.name : 'Unknown player'),
      h('span', { class: 'dare-date' }, done ? `Completed ${formatDate(d.completedAt)}` : `Added ${formatDate(d.createdAt)}`)
    ),
    reactionBar(d, game),
    done
      ? null
      : h('button', { type: 'button', class: 'btn btn-success btn-block js-complete', dataset: { id: d.id }, onclick: () => onComplete(d) }, 'Mark as Completed')
  );
}

function reactionBar(d, game) {
  return h(
    'div',
    { class: 'reactions', role: 'group', 'aria-label': 'Reactions' },
    REACTIONS.map((r) => {
      const count = d.reactions[r.key] || 0;
      const given = hasReacted(game.id, d.id, r.key);
      const key = `${d.id}:${r.key}`;
      return h(
        'button',
        {
          type: 'button',
          class: `reaction js-react${given ? ' is-given' : ''}${state.popKey === key ? ' pop' : ''}`,
          dataset: { key },
          'aria-pressed': String(given),
          'aria-label': `${r.label} ${r.emoji}: ${count}`,
          title: given ? `${r.label} (tap to undo)` : r.label,
          disabled: !state.online || state.reacting.has(key),
          onclick: () => onReact(d, r.key),
        },
        h('span', { 'aria-hidden': 'true' }, r.emoji),
        count ? h('span', { class: 'reaction-count' }, count) : null
      );
    })
  );
}

function renderDares(game) {
  const f = state.filters;
  const visible = filterDares(game.dares, game, f);
  const pending = visible.filter((d) => d.status === 'pending');
  const completed = visible.filter((d) => d.status === 'completed');
  const filtering = !!(f.query || f.playerId !== 'all');

  $('#pending-section').hidden = f.status === 'completed';
  $('#completed-section').hidden = f.status === 'pending';
  $('#pending-count').textContent = pending.length;
  $('#completed-count').textContent = completed.length;

  const emptyFor = (kind) => {
    if (filtering) return emptyState('search', 'No matching dares', 'Try clearing the search or filters.');
    if (kind === 'pending') {
      return game.dares.length
        ? emptyState('tree', 'All caught up!', 'Every dare has been completed. Add a new one?')
        : emptyState('gift', 'No dares yet', 'Be the first to add one. It’s completely anonymous.');
    }
    return emptyState('snowman', 'Nothing completed yet', 'Completed dares will show up here.');
  };

  $('#pending-list').replaceChildren(...(pending.length ? pending.map((d, i) => dareCard(d, game, i)) : [emptyFor('pending')]));
  $('#completed-list').replaceChildren(...(completed.length ? completed.map((d, i) => dareCard(d, game, i)) : [emptyFor('completed')]));
}

/* ---------- actions ---------- */
function openDareDialog() {
  const game = state.game;
  if (!game) return;
  if (!game.players.length) {
    toast('Add at least one player first, so a dare can be assigned.', 'info', 5000);
    setView('players');
    $('#player-name').focus();
    return;
  }
  state.dareId = newDareId(game.id);
  $('#dare-form').reset();
  $('#dare-count').textContent = '0';
  $('#dare-error').hidden = true;
  $('#dare-player').selectedIndex = 0;
  $('#dare-dialog').showModal();
  $('#dare-text').focus();
}

async function onDareSubmit(e) {
  e.preventDefault();
  if (state.submitting) return; // ignore repeated clicks / Enter presses
  const game = state.game;
  const input = { description: $('#dare-text').value, assignedPlayerId: $('#dare-player').value };
  const error = $('#dare-error');
  const problem = validateDare(input, game);
  if (problem) {
    error.textContent = problem;
    error.hidden = false;
    return;
  }
  error.hidden = true;
  state.submitting = true;
  const btn = $('#dare-submit');
  btn.disabled = true;
  btn.textContent = 'Sending…';
  try {
    state.mine.add(state.dareId);
    await submitDare(game.id, state.dareId, input, state.online);
    $('#dare-dialog').close();
    toast('Dare submitted anonymously! 🎁', 'success');
  } catch (err) {
    const msg = friendlyError(err);
    error.textContent = msg;
    error.hidden = false;
    toast(msg, 'error');
  } finally {
    state.submitting = false;
    btn.disabled = false;
    btn.textContent = 'Submit Dare';
  }
}

async function onComplete(d) {
  if (state.completing.has(d.id)) return;
  const game = state.game;
  const who = game.playersById[d.assignedPlayerId]?.name || 'the player';
  const values = await formDialog({
    title: 'Mark this dare as completed?',
    description: `“${d.description}” for ${who}. Enter the completion password to confirm it has really been done.`,
    fields: [{ name: 'password', label: 'Password', type: 'password', required: true, maxlength: 100 }],
    submitText: 'Yes, it’s done!',
  });
  if (!values || state.completing.has(d.id)) return;
  state.completing.add(d.id);
  state.mine.add(d.id);
  updateActionState();
  try {
    const result = await completeDare(game.id, d.id, values.password, state.online);
    if (result === 'completed') {
      confetti();
      toast(`Dare completed! ${randomMessage()}`, 'success', 5000);
    } else {
      toast('Someone already marked that dare as completed.', 'info');
    }
  } catch (err) {
    state.mine.delete(d.id);
    toast(err.code === 'wrong-password' ? 'Wrong password. The dare is still pending.' : friendlyError(err), 'error');
  } finally {
    state.completing.delete(d.id);
    updateActionState();
  }
}

async function onPlayerSubmit(e) {
  e.preventDefault();
  if (state.addingPlayer || !state.game) return;
  const input = $('#player-name');
  const error = $('#player-error');
  const problem = validatePlayerName(input.value, state.game.players);
  if (problem) {
    error.textContent = problem;
    error.hidden = false;
    return;
  }
  error.hidden = true;
  state.addingPlayer = true;
  $('#player-submit').disabled = true;
  try {
    const playerId = newPlayerId(state.game.id);
    state.mine.add(playerId);
    await addPlayer(state.game.id, input.value, state.online, playerId);
    input.value = '';
    toast('Player added to the list.', 'success');
  } catch (err) {
    error.textContent = friendlyError(err);
    error.hidden = false;
  } finally {
    state.addingPlayer = false;
    $('#player-submit').disabled = false;
  }
}

async function onReact(d, key) {
  const id = `${d.id}:${key}`;
  if (state.reacting.has(id) || !state.game) return;
  state.reacting.add(id);
  updateActionState();
  try {
    const result = await toggleReaction(state.game.id, d.id, key, state.online);
    if (result === 'added') state.popKey = id;
    setTimeout(() => { if (state.popKey === id) state.popKey = null; }, 800);
  } catch (err) {
    toast(friendlyError(err), 'error');
  } finally {
    state.reacting.delete(id);
    render();
  }
}

/* ---------- live announcements ---------- */
// Compares two consecutive snapshots and tells everyone what other people just did.
function announceChanges(prev, game) {
  const before = new Map(prev.dares.map((d) => [d.id, d]));
  const hadPlayer = new Set(prev.players.map((p) => p.id));
  const name = (d) => game.playersById[d.assignedPlayerId]?.name || 'Someone';
  const news = [];
  const highlight = [];
  let celebrate = false;

  for (const d of game.dares) {
    if (state.mine.has(d.id)) continue;
    const old = before.get(d.id);
    if (!old) {
      news.push({ icon: '🎁', text: `New dare for ${name(d)}!`, type: 'info' });
      highlight.push(d.id);
    } else if (old.status === 'pending' && d.status === 'completed') {
      news.push({ icon: '🎉', text: `${name(d)} completed a dare: “${d.description}”`, type: 'success' });
      highlight.push(d.id);
      celebrate = true;
    }
  }
  for (const p of game.players) {
    if (!hadPlayer.has(p.id) && !state.mine.has(p.id)) news.push({ icon: '🎅', text: `${p.name} joined the game`, type: 'info' });
  }
  if (!news.length) return;

  // A burst of changes (e.g. after reconnecting) becomes one toast instead of a pile.
  if (news.length > 3) toast(`${news.length} new updates on the board`, 'info', 5000, '🔔');
  else news.forEach((n) => toast(n.text, n.type, 5000, n.icon));
  if (celebrate && !document.hidden) confetti();
  for (const id of highlight) {
    const card = document.querySelector(`.dare-card[data-id="${CSS.escape(id)}"]`);
    if (card) {
      card.classList.add('spotlight');
      setTimeout(() => card.classList.remove('spotlight'), 3500);
    }
  }
}

async function onCreateGame(e) {
  e.preventDefault();
  if (state.creating) return;
  const error = $('#create-error');
  const input = { name: $('#new-name').value, description: '', playerNames: parsePlayerNames($('#new-players').value) };
  const problem = validateGameInput(input);
  if (problem) {
    error.textContent = problem;
    error.hidden = false;
    return;
  }
  error.hidden = true;
  state.creating = true;
  const btn = $('#create-submit');
  btn.disabled = true;
  btn.textContent = 'Creating…';
  try {
    const id = await createGame(input, state.online);
    window.location.href = `/?game=${encodeURIComponent(id)}`;
  } catch (err) {
    error.textContent = friendlyError(err);
    error.hidden = false;
    state.creating = false;
    btn.disabled = false;
    btn.textContent = '🎄 Create game';
  }
}

/** Clears filters so the dare is visible, then scrolls to it and makes it glow. */
function spotlightDare(dareId) {
  Object.assign(state.filters, { query: '', playerId: 'all', status: 'all' });
  $('#search').value = '';
  $('#filter-status').value = 'all';
  $('#filter-player').value = 'all';
  render();
  setView('dares');
  const card = document.querySelector(`.dare-card[data-id="${CSS.escape(dareId)}"]`);
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.classList.add('spotlight');
  setTimeout(() => card.classList.remove('spotlight'), 3500);
}

/* ---------- boot ---------- */
function setupFestiveUI() {
  // Twinkling lights along the bottom of the header.
  $('#lights').replaceChildren(...Array.from({ length: 32 }, () => h('span', { class: 'bulb' })));

  const snow = createSnow();
  const toggle = $('#snow-toggle');
  const apply = (on) => {
    snow.setEnabled(on);
    toggle.setAttribute('aria-pressed', String(on));
    $('#snow-text').textContent = on ? 'Snow on' : 'Snow off';
  };
  apply(snowPreference());
  toggle.addEventListener('click', () => {
    const on = !snow.enabled;
    saveSnowPreference(on);
    apply(on);
  });
}

function bindStaticUI() {
  document.querySelectorAll('.js-add-dare').forEach((b) => b.addEventListener('click', openDareDialog));
  $('#dare-form').addEventListener('submit', onDareSubmit);
  $('#dare-cancel').addEventListener('click', () => $('#dare-dialog').close());
  $('#dare-dialog').addEventListener('click', (e) => {
    if (e.target.id === 'dare-dialog') e.target.close();
  });
  $('#dare-text').addEventListener('input', (e) => {
    $('#dare-count').textContent = e.target.value.length;
  });

  $('#search').addEventListener('input', debounce((e) => {
    state.filters.query = e.target.value;
    render();
  }, 150));
  $('#filter-player').addEventListener('change', (e) => { state.filters.playerId = e.target.value; render(); });
  $('#filter-status').addEventListener('change', (e) => { state.filters.status = e.target.value; render(); });
  $('#sort').addEventListener('change', (e) => { state.filters.sort = e.target.value; render(); });


  for (const v of VIEWS) $(`#tab-${v}`).addEventListener('click', () => setView(v));
  $('.tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next = VIEWS[(VIEWS.indexOf(state.view) + (e.key === 'ArrowRight' ? 1 : VIEWS.length - 1)) % VIEWS.length];
    setView(next);
    $(`#tab-${next}`).focus();
  });
  window.addEventListener('hashchange', () => setView(viewFromHash(), { updateHash: false }));
  setView(viewFromHash(), { updateHash: false });
  els.msg.addEventListener('click', () => { els.msg.textContent = randomMessage(els.msg.textContent); });
  els.msg.textContent = randomMessage();

  $('#copy-link').addEventListener('click', async () => {
    const ok = await copyText(gameUrl(state.game.id));
    toast(ok ? 'Game link copied!' : 'Could not copy. Copy it from the address bar.', ok ? 'success' : 'error');
  });
  $('#download-summary').addEventListener('click', () => {
    download(`${safeFilename(state.game.info.name)}-summary.txt`, buildSummaryText(state.game));
  });
  $('#export-json').addEventListener('click', () => {
    download(`${safeFilename(state.game.info.name)}.json`, JSON.stringify(buildExport(state.game), null, 2), 'application/json');
  });

  $('#player-form').addEventListener('submit', onPlayerSubmit);
  $('#create-form').addEventListener('submit', onCreateGame);
  $('#code-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = normalizeGameId($('#code-input').value);
    if (code) window.location.href = `/?game=${encodeURIComponent(code)}`;
  });
}

function start() {
  setupFestiveUI();
  bindStaticUI();

  if (!isConfigured) {
    showError(
      'Firebase is not configured yet',
      'The site owner needs to add the Firebase environment variables and redeploy. See the README for the steps.',
      'gift'
    );
    return;
  }

  // Connection indicator: stay in "Connecting…" briefly before declaring "Offline".
  setTimeout(() => { state.offlineGrace = true; setOnline(state.online); }, 6000);
  watchConnection(setOnline);
  // Keep "5 min ago" labels fresh between updates.
  setInterval(() => { if (state.game && !document.hidden) renderActivity(state.game); }, 60 * 1000);

  state.gameId = gameIdFromLocation();
  if (!state.gameId) {
    $('#landing-art').replaceChildren(emptyState('tree', '', ''));
    show('landing');
    return;
  }

  subscribeGame(state.gameId, {
    onData(game) {
      const prev = state.game;
      state.game = game;
      if ($('#board').hidden) show('board');
      render();
      if (prev && prev.id === game.id) announceChanges(prev, game);
    },
    onMissing() {
      state.game = null;
      showError('Game not found', 'This game may have been deleted by the organiser, or the link may be mistyped.');
    },
    onError(err) {
      state.game = null;
      if (isPermissionError(err)) {
        showError('Game not found', 'This game may have been deleted by the organiser, or the link may be mistyped.');
      } else {
        showError('Couldn’t load the game', friendlyError(err), 'gift');
      }
    },
  });
}

window.addEventListener('pagehide', unsubscribeGame);
start();
