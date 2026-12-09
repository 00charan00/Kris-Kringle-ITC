// Participant board: no login, real-time via a single Firebase listener.
import { isConfigured } from './firebase.js';
import { watchConnection, subscribeGame, unsubscribeGame, friendlyError, isPermissionError } from './database.js';
import {
  gameIdFromLocation, normalizeGameId, gameUrl, buildSummaryText, buildExport, createGame, parsePlayerNames, validateGameInput,
} from './games.js';
import { newDareId, validateDare, submitDare, completeDare, filterDares, DARE_MAX } from './dares.js';
import { playerStats, gameTotals, addPlayer, validatePlayerName } from './players.js';
import {
  $, h, debounce, toast, confirmDialog, confetti, copyText, download, safeFilename,
  formatDate, randomMessage, emptyState,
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
  view: 'dashboard', // 'dashboard' (default) or 'players'
};

const VIEWS = ['dashboard', 'players'];
const viewFromHash = () => (VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'dashboard');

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
  state.view = VIEWS.includes(view) ? view : 'dashboard';
  for (const v of VIEWS) {
    const active = v === state.view;
    $(`#view-${v}`).hidden = !active;
    const tab = $(`#tab-${v}`);
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  if (updateHash) {
    const hash = state.view === 'dashboard' ? '' : `#${state.view}`;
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
  $('#stat-players').textContent = t.players;
  $('#stat-total').textContent = t.total;
  $('#stat-pending').textContent = t.pending;
  $('#stat-completed').textContent = t.completed;
  $('#stat-percent').textContent = `${t.percent}%`;
  $('#stat-progress').setAttribute('aria-valuenow', t.percent);
  $('#stat-bar').style.width = `${t.percent}%`;
  $('#players-count').textContent = t.players;
}

function renderPlayers(game) {
  const box = $('#players');
  const stats = playerStats(game);
  if (!stats.length) {
    box.replaceChildren(emptyState('snowman', 'No players yet', 'Add the names of everyone who’s playing, then dares can be assigned to them.'));
    return;
  }
  box.replaceChildren(
    ...stats.map((p) =>
      h(
        'button',
        {
          type: 'button',
          class: `player-card${state.filters.playerId === p.id ? ' is-active' : ''}`,
          'aria-pressed': state.filters.playerId === p.id,
          title: 'Show this player’s dares on the dashboard',
          onclick: () => {
            state.filters.playerId = p.id;
            $('#filter-player').value = p.id;
            render();
            setView('dashboard');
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
      )
    )
  );
}

function dareCard(d, game) {
  const done = d.status === 'completed';
  const player = game.playersById[d.assignedPlayerId];
  return h(
    'article',
    { class: `dare-card ${done ? 'is-done' : 'is-pending'}`, dataset: { id: d.id } },
    h('div', { class: 'dare-top' }, h('span', { class: `badge ${done ? 'badge-done' : 'badge-pending'}` }, done ? '✅ Completed' : '⏳ Pending')),
    h('p', { class: 'dare-text' }, d.description),
    h(
      'div',
      { class: 'dare-meta' },
      h('span', { class: 'dare-for' }, '🎯 ', player ? player.name : 'Unknown player'),
      h('span', { class: 'dare-date' }, done ? `Completed ${formatDate(d.completedAt)}` : `Added ${formatDate(d.createdAt)}`)
    ),
    done
      ? null
      : h('button', { type: 'button', class: 'btn btn-success btn-block js-complete', dataset: { id: d.id }, onclick: () => onComplete(d) }, 'Mark as Completed')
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

  $('#pending-list').replaceChildren(...(pending.length ? pending.map((d) => dareCard(d, game)) : [emptyFor('pending')]));
  $('#completed-list').replaceChildren(...(completed.length ? completed.map((d) => dareCard(d, game)) : [emptyFor('completed')]));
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
  const ok = await confirmDialog({
    title: 'Mark this dare as completed?',
    message: `“${d.description}” for ${who}. Anyone with the link can do this, so only confirm if it has really been done.`,
    confirmText: 'Yes, it’s done!',
    cancelText: 'Not yet',
  });
  if (!ok || state.completing.has(d.id)) return;
  state.completing.add(d.id);
  updateActionState();
  try {
    const result = await completeDare(game.id, d.id, state.online);
    if (result === 'completed') {
      confetti();
      toast(`Dare completed! ${randomMessage()}`, 'success', 5000);
    } else {
      toast('Someone already marked that dare as completed.', 'info');
    }
  } catch (err) {
    toast(friendlyError(err), 'error');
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
    await addPlayer(state.game.id, input.value, state.online);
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

function surpriseMe() {
  const game = state.game;
  const pending = game?.dares.filter((d) => d.status === 'pending') || [];
  if (!pending.length) return toast('No pending dares to pick from yet.', 'info');
  Object.assign(state.filters, { query: '', playerId: 'all', status: 'all' });
  $('#search').value = '';
  $('#filter-status').value = 'all';
  render();
  setView('dashboard');
  const pick = pending[Math.floor(Math.random() * pending.length)];
  const card = document.querySelector(`.dare-card[data-id="${CSS.escape(pick.id)}"]`);
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.classList.add('spotlight');
  setTimeout(() => card.classList.remove('spotlight'), 3500);
}

/* ---------- boot ---------- */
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

  $('#random-btn').addEventListener('click', surpriseMe);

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

  state.gameId = gameIdFromLocation();
  if (!state.gameId) {
    $('#landing-art').replaceChildren(emptyState('tree', '', ''));
    show('landing');
    return;
  }

  subscribeGame(state.gameId, {
    onData(game) {
      state.game = game;
      if ($('#board').hidden) show('board');
      render();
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
