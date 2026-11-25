// ── STATE ─────────────────────────────────────────────────────────────────────

let chars            = [];
let boxInfo          = {};          // loadBoxInfo(), used to order box groups by release date
let orderSlots       = [];          // each: { id, char, isMe, isWinner }
// Solo (solo.js), the last choice of the players menu: one villain, yours, won
// against the game (👑, the row's isWinner) or lost, at a difficulty level.
let soloMode         = false;
let soloLevel        = SOLO_DEFAULT_LEVEL;
// Solo, live: the Phantom's rolls, { round: result }, each kept on the round
// its + led to (− takes it back). Kept with the game in progress.
let _soloRolls       = {};
let _dieTimer        = null;        // setInterval id of the rolling die
let orderNextId      = 0;
let slotTimers       = {};          // slotId → setInterval id (active spin animation)
let _shuffleTimer    = null;        // setInterval id for the shuffle-order animation
let _drawsPending    = 0;           // drawAll rows scheduled but not spinning yet
let _lastAuthId;                    // last auth user id the slots were rendered for (undefined = not baselined)

// Live-game timers stay here because they tick the DOM directly. All other
// "live game" state (start time, turns, exact duration, hasSession, hooks,
// persistence) lives in the shared `liveGame` module.
let liveTimerId     = null;        // 1s clock ticker
let _saveIntervalId = null;        // 30s background-persist
let _turnBumped     = false;       // + or − used since the last start (see stopLive)
// The rounds count for this game: + or − used at some point, or rounds already
// set before it started. Otherwise Pause leaves them empty (a game timed without
// the counter isn't one round long). Kept with the game in progress.
let _roundsCounted  = false;
// The game got going: paused after a minute or more, or with + or − used (the
// test by which stopLive fills in the duration and rounds). Its lineup changes
// only after a yes (_confirmLineup). Kept with the game in progress.
let _underway       = false;
// The play order isn't known (Unknown order, above the rows in Past game): the
// rows go unnumbered (–), Random order is off, and the game is saved without
// one (position null), as the imported logs. Kept with the draft and the game
// in progress. Not in Solo (one seat).
let orderUnknown    = false;
// Past game (the switch on top) or Play now. Play now is a game about to be
// played: no date field (the start sets it), no duration and rounds (the timer
// fills them; Edit details fixes them after), the order always known, and Save
// only once it has started. Past game records an
// earlier one: date (or the day alone, or none), duration and rounds typed in,
// Unknown order, Save only; no timer and nothing to draw (no draw pool, no
// 🎲, no Random order). Kept with the draft; a game in progress is Play now.
let pastGame        = false;

// Same order as the row buttons: row actions (draw, remove), then player marks
// (you, winner), so 👑, the last tap of a game, sits at the edge away from ❌.
const LEGEND_ITEMS      = [t('🎲 = draw'), t('❌ = remove'), t('👤 = you'), t('👑 = winner')];
const SOLO_LEGEND_ITEMS = [t('🎲 = draw'), t('👑 = winner')];   // Solo: the row's two buttons
// Past game: no 🎲 on the rows.
const _legendItems = () => (soloMode ? SOLO_LEGEND_ITEMS : LEGEND_ITEMS).filter(s => !(pastGame && s === LEGEND_ITEMS[0]));

// The draw-pool character filter (excluded set + pace + My-boxes) lives in the
// shared pace-filter controller; `pace.excluded` is the single source of truth.
const pace = createPaceFilter({
  getChars:     () => chars,
  gridId:       'excludeGrid',
  paceColorsId: 'paceColors',
  paceModeId:   'paceMode',
  mineBtnId:    'ownedOnlyBtn',
  mineTitles: {
    signIn:  t('Sign in to filter by owned boxes'),
    noBoxes: t('Mark which boxes you own on the account page first'),
    on:      t('Pool limited to your boxes'),
    off:     t('Limit the pool to your boxes'),
  },
  onChange: () => { updateExcludeUI(); _updateActionBtns(); _syncResetBtn(); },
  mineByDefault: true,   // draw from your boxes when you've marked some
  onError:  showErr,
});

// ── INIT ──────────────────────────────────────────────────────────────────────

async function init() {
  setActiveNav('new-game.html');

  // Build the default layout synchronously, the date and the two starter rows,
  // BEFORE the network awaits, so the form doesn't render empty (0 rows, no date,
  // "Add player" at the top) and then visibly fill in / shift once JS finishes.
  // The character <select> options fill in once chars load (no visible change).
  // A saved draft's rows and details go in here too, before the first render, so
  // they don't flash from empty to filled; its draw pool waits for the pool grid.
  _setDateToNow();
  _markFresh();
  orderSlots = [
    { id: orderNextId++, char: '', isMe: false, isWinner: false },
    { id: orderNextId++, char: '', isMe: false, isWinner: false },
  ];
  const draft = _restoreDraftForm();
  renderOrderSlots();
  _initLegend();   // before the network awaits too: until it runs, the legend wraps 3 + 1
  for (const id of ['fDate', 'fLocation', 'fDur', 'fTurns']) {
    for (const ev of ['input', 'change', 'blur']) document.getElementById(id)?.addEventListener(ev, () => { _updateDiscardBtn(); _saveDraft(); _syncDateToggle(); });
  }
  _syncDateToggle();
  _checkResume();   // a game in progress shows right away, not after an empty form
  const lines = () => _initButtonLines(['#lineupBtns', '#orderBtns', '#footerDefault']);   // ui.js
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', lines, { once: true });
  else lines();

  // Re-render slots whenever auth state changes so the Me-locked indicator
  // updates in-place after sign-in / sign-out.
  await initAuth(async () => {
    await pace.loadOwnedBoxes();
    pace.updatePaceUI();
    // Re-render slots only on a genuine sign-in/out (auth id change), not on the
    // initial auth event or token refreshes, those are redundant here.
    const uid = getCurrentUser()?.id || null;
    const changed = _lastAuthId !== undefined && _lastAuthId !== uid;
    _lastAuthId = uid;
    if (changed && orderSlots.length) renderOrderSlots();
  });
  // Baseline the auth id (unless the initial auth event already did) so that
  // first event counts as "no change".
  if (_lastAuthId === undefined) _lastAuthId = getCurrentUser()?.id || null;
  [chars, boxInfo] = await Promise.all([loadCharacters(), loadBoxInfo()]);
  await pace.loadOwnedBoxes();
  buildExcludeGrid(
    document.getElementById('excludeGrid'),
    chars,
    pace.excluded,
    () => { updateExcludeUI(); _syncResetBtn(); },   // a single villain tapped in or out
    boxInfo
  );
  onBeforeSignIn(_saveDraft);
  const poolRestored = !!draft?.pool && (pace.restoreState(draft.pool), true);
  // Re-render now that chars are loaded (fills the selects), auth is resolved and
  // any draft is back, then start saving it.
  renderOrderSlots();
  _draftReady = true;   // from now on every change is saved (not this load: the hour counts from the last change)
  if (!poolRestored) pace.defaultToMine();   // boxes marked on the Account page: draw from those
  pace.updatePaceUI();
  updateExcludeUI();   // show the pool size from the start
  _initDrag();
  attachLocationAutocomplete('fLocation', 'fLocationDropdown');
  // Show me around (the Tutorial's link): the tour, once the page is ready.
  if (new URLSearchParams(location.search).has('tour')) {
    history.replaceState(null, '', location.pathname);
    startNewGameTour();
  }
}

// ── TOUR ──────────────────────────────────────────────────────────────────────
// Show me around (ⓘ by the intro, or the Tutorial's link): a few steps over a
// demo game (tour.js). The demo is never saved (_touring stops the draft and
// the live state), and the page reloads at the end, so your form and draw
// pool come back as they were. Not over a game in progress.
let _touring = false;

function startNewGameTour() {
  if (liveGame.hasSession) return showError('err', t('A game is in progress: finish or discard it first, then the tour can start.'));
  _touring = true;
  // The demo: Play now, 4 players with villains from your draw pool, you on the first row.
  if (pastGame) setPastGame(false);
  if (soloMode) _setSolo(false);
  if (document.getElementById('excludeBody')?.classList.contains('open')) toggleExclude();
  const pool = _tourPool();
  orderSlots = Array.from({ length: 4 }, (_, i) => ({ id: orderNextId++, char: pool[i] || '', isMe: i === 0 && !!getCurrentUser(), isWinner: false }));
  orderUnknown = false;
  document.getElementById('fLocation').value = t('Forbidden Mountain');
  renderOrderSlots();
  _layoutLegend();
  // Each step sets the form or the demo game it shows (also going Back).
  const past = on => () => { _tourLive(false); _tourPaused(false); if (pastGame !== on) setPastGame(on); };
  const form = () => { _tourLive(false); _tourPaused(false); };
  const live = (lock = false) => () => { _tourPaused(false); _tourLive(true); setVisible('tapResume', lock); };
  const paused = () => { _tourLive(false); _tourPaused(true); };
  startTour([
    { el: '#ngModeSeg', prep: past(false), text: t('<b>Play now</b> is for a game about to start: the timer sets its date and how long it lasted. <b>Past game</b> records one played earlier. Switching keeps the villains, the players and their order.') },
    { el: ['#fDateRow', '#durRoundsRow'], prep: past(true), text: t('In <b>Past game</b>, the date and time: <b>No time</b> if you only remember the day, <b>No date</b> if not even that. The duration and rounds are optional.') },
    { el: '.draw-mode-row', prep: past(false), text: t('The <b>draw pool</b>: the villains that can be drawn (narrow it to your boxes or to a pace). Beside it, the number of players.') },
    { el: '#lineupBtns', prep: form, text: t('<b>Draw villains</b> fills the rows from the draw pool (<b>Redraw all</b> once every row has one); <b>Random order</b> then shuffles the seats.') },
    { el: ['#orderSlots', '#orderAddBtn'], prep: form, text: t('A row per player, in play order. Pick the villain or tap 🎲 to draw one; ❌ removes the row, 👤 marks you and 👑 the winner; ⠿ drags a row to another seat. <b>+ Add player</b> adds a row.') },
    { el: '#footerDefault', prep: form, text: t('<b>Start game</b> starts the timer, as in the next steps. In Past game, <b>Save game</b> saves it right away.') },
    { el: ['#liveTime', '.live-turns'], prep: live(), text: t('The game is on: the timer runs from the start. A round ends when every player has had their turn: tap + when the first player is up again (− fixes a wrong tap).') },
    { el: '#liveMovers', prep: live(), text: t('When a villain wins, tap their mover: the game stops, with the winner, the duration and the rounds filled in, ready to save.') },
    { el: '.tap-resume-card', prep: live(true), text: t('Lock the phone and the game keeps going: the lock-screen controls, headphones and Bluetooth clickers run it (⏯ pause, ⏭ next round, ⏮ previous). After a reload this screen asks for one tap to turn them back on.') },
    { el: '#footerLive', prep: live(), text: t('<b>Pause game</b> stops the timer: from there you save the game, or start it again.') },
    { el: '#footerDefault', prep: paused, text: t('Paused: <b>Resume game</b> starts the timer again; <b>Save game</b> saves the game with its duration and rounds (Edit details fixes them later), then you share it so the others claim their villains.') },
  ], { id: 'new-game', onEnd: () => location.replace(location.pathname) });
}

// The demo game paused (or not): Resume game and Save game, as after Pause game.
function _tourPaused(on) {
  document.getElementById('startBtn').textContent = on ? t('Resume game') : t('Start game');
  setVisible('submitBtn', on || pastGame);
}

// The demo game in progress (or back to the form): the live panel drawn with
// made-up time and rounds, no game started, nothing saved.
function _tourLive(on) {
  if (!on) { setVisible('tapResume', false); return setLiveUI(false); }
  _renderLiveInfo();
  document.getElementById('liveTime').textContent = '23:47';
  document.getElementById('liveTurnCount').textContent = '4';
  document.getElementById('liveTurnMax').textContent = '';
  document.getElementById('liveMinusBtn').disabled = false;
  setLiveUI(true);
}

// The demo's villains: four from the draw pool, at random.
function _tourPool() {
  const pool = _slotPool(null).map(c => c.name);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool;
}

// ── DRAFT ─────────────────────────────────────────────────────────────────────
// The form (players, villains, 👤 / 👑, date and details) and the draw pool are
// kept in localStorage as you edit, so leaving the page, switching apps or a
// sign-in round-trip don't lose them. The draft expires an hour after the last
// change; Discard and saving the game clear it, pool included. A fresh pool is
// every villain, or only your boxes when you've marked some on the Account page
// (the one lasting way to shape it). An untouched date isn't kept: it comes back
// as "now". A game in progress has its own snapshot (liveGame) and wins over it.
const DRAFT_KEY    = 'divilytics_new_game_draft' + STORAGE_SCOPE;   // the beta's apart (config.js)
const DRAFT_MAX_MS = 60 * 60 * 1000;
let _draftReady = false;   // nothing is saved until init has restored (or not) the draft

// Saves the draft, or drops it when the page is back to a fresh one (nothing to keep).
function _saveDraft() {
  if (!_draftReady || _touring) return;
  if (!_isFormChanged()) { _dropDraft(); return; }
  const val = id => document.getElementById(id)?.value || '';
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      saved:     Date.now(),
      slots:     orderSlots.map(s => ({ char: s.char, isMe: s.isMe, isWinner: s.isWinner })),
      solo:      soloMode,
      soloLevel,
      noOrder:   orderUnknown,
      past:      pastGame,
      fDate:     pastGame && val('fDate') !== _freshDate ? val('fDate') : '',
      fDateMode: dateFieldMode(document.getElementById('fDate')),
      fLocation: val('fLocation'),
      fDur:      val('fDur'),
      fTurns:    val('fTurns'),
      // Pace+ is kept only with a selected color (it's then part of the pool):
      // on its own it's a setting, and a new page load starts from Pace.
      pool:      { excluded: [...pace.excluded], selectedPace: pace.selectedPace, pacePlus: !!pace.selectedPace && pace.pacePlus, mineOn: pace.mineOn },
    }));
  } catch (_) {}
}

function _dropDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
}

function _loadDraft() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(DRAFT_KEY)); } catch (_) {}
  if (d && !(Date.now() - d.saved <= DRAFT_MAX_MS)) {
    try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
    return null;
  }
  return d;
}

// Puts a saved draft's rows and details back on the page (synchronously, before
// the first render) and returns the draft, whose pool init() restores once the
// pool grid exists; a restored pool keeps the My boxes default from overriding it.
function _restoreDraftForm() {
  if (liveGame.loadSaved()) return null;   // a game in progress shows instead
  const d = _loadDraft();
  if (!d) return null;
  if (d.slots && (d.slots.length >= 2 || (d.solo && d.slots.length === 1))) {
    orderSlots = d.slots.map(s => ({ id: orderNextId++, char: s.char || '', isMe: !!s.isMe, isWinner: !!s.isWinner }));
    soloMode   = !!d.solo;
    orderUnknown = !!d.noOrder;
    // Drafts saved before the switch: a past game if its date, order,
    // duration or rounds were set by hand.
    pastGame   = d.past ?? !!(d.noOrder || d.fDate || (d.fDateMode && d.fDateMode !== 'full') || d.noDate || d.fDur || d.fTurns);
    if (!pastGame) orderUnknown = false;
    soloLevel  = SOLO_LEVELS[d.soloLevel] ? d.soloLevel : SOLO_DEFAULT_LEVEL;
    // The date as it was left, when it was changed: another date and time,
    // the day alone, or none (drafts saved before the modes: noDate).
    const mode = d.fDateMode || (d.noDate ? 'none' : 'full');
    if (pastGame && (mode !== 'full' || d.fDate)) setDateField(document.getElementById('fDate'), mode, d.fDate);
    document.getElementById('fLocation').value = d.fLocation || '';
    document.getElementById('fDur').value      = pastGame ? d.fDur   || '' : '';
    document.getElementById('fTurns').value    = pastGame ? d.fTurns || '' : '';
  }
  return d;
}

// Play now | Past game. Not while a game is in progress (it's played now):
// save it or discard it first. Back to Play now, what only a past game has
// goes: the date, the duration and rounds, Unknown order.
function setPastGame(on) {
  if (on === pastGame || liveGame.hasSession) return;
  pastGame = on;
  _setDateToNow();
  if (!on) {
    orderUnknown = false;
    document.getElementById('fDur').value   = '';
    document.getElementById('fTurns').value = '';
  } else {
    _cancelShuffle();
    if (document.getElementById('excludeBody')?.classList.contains('open')) toggleExclude();
  }
  clearError('err');
  renderOrderSlots();
  _layoutLegend();
  _saveDraft();
}

// What Play now and Past game show (setPastGame): the switch, off while a game
// is in progress; the date field and Unknown order (past only); the duration
// and rounds (past only: a game played now takes the timer's); the draw pool,
// the rows' 🎲 and Random order / Draw villains (now only); Start (now) and
// Save (past, or once started).
function _syncModeUI() {
  const session = liveGame.hasSession;
  for (const [id, on] of [['ngModePlay', !pastGame], ['ngModePast', pastGame]]) {
    const b = document.getElementById(id);
    if (!b) continue;
    b.classList.toggle('on', on);
    b.disabled = session && !on;
    b.title    = session && !on ? t('A game is in progress: save it or discard it first.') : '';
  }
  setVisible('fDateRow', pastGame);
  setVisible('durRoundsRow', pastGame);   // Play now: the timer's, fixed in Edit details
  setVisible('orderBtns', pastGame && !soloMode);
  setVisible('excludeToggle', !pastGame);
  setVisible('lineupBtns', !pastGame && !soloMode);
  setVisible('startBtn', !pastGame);
  setVisible('submitBtn', pastGame || session);
}

// Unknown order | In order (orderUnknown): the rows lose or get back their numbers.
function toggleOrderUnknown() {
  orderUnknown = !orderUnknown;
  renderOrderSlots();
  _saveLiveState();
  _saveDraft();
}

function _setDateToNow() {
  setDateFieldNow(document.getElementById('fDate'));   // ui.js
  _syncDateToggle();
}

// The date is optional (a game remembered later): it starts at the current
// date and time, and the switch beside it picks Set date (the date and time),
// No time (the day alone) or No date (the field off) (A GAME'S DATE FIELD, ui.js). A game
// started live takes the start's.
function setDateMode(mode) {
  setDateFieldMode(document.getElementById('fDate'), mode);
  _syncDateToggle();
  _updateDiscardBtn();
  _saveDraft();
}
function _syncDateToggle() {
  const mode = dateFieldMode(document.getElementById('fDate'));
  for (const b of document.querySelectorAll('#fDateBtns .seg-btn')) b.classList.toggle('on', b.dataset.mode === mode);
}

// ── EXCLUDE CONTROLS ─────────────────────────────────────────────────────────

function toggleExclude() {
  const body   = document.getElementById('excludeBody');
  const chevron = document.getElementById('exChevron');
  const open   = body.classList.toggle('open');
  chevron.classList.toggle('open', open);
}

function updateExcludeUI() {
  const badge = document.getElementById('exBadge');
  if (!badge) return;
  badge.textContent = chars.length - pace.excluded.size;   // pool size: starts full, shrinks as you exclude
  badge.classList.add('visible');
  badge.classList.toggle('full', !pace.excluded.size);
  _updateDiscardBtn();
  _saveDraft();
}

// Bulk pool controls (wired to the filter toolbar) delegate to the shared
// pace-filter controller.
function excludeAll()    { pace.excludeAll(); }
function includeAll()    { pace.includeAll(); }
function resetPool()     { pace.resetToStart(); }   // back to your boxes (or everyone)
// Reset is off while the pool is already where it started.
function _syncResetBtn() {
  const btn = document.getElementById('resetPoolBtn');
  if (btn) btn.disabled = pace.isDefault();
  const all = document.getElementById('includeAllBtn');   // off with every villain in already
  if (all) all.disabled = !pace.excluded.size;
}

function applyExclude() {
  const body = document.getElementById('excludeBody');
  const chevron = document.getElementById('exChevron');
  body.classList.remove('open');
  chevron.classList.remove('open');
}

// ── PACE / MINE SELECTION ─────────────────────────────────────────────────────
// Pace is a single-select *inclusion* filter: clicking a color RESETS the pool
// to that color's characters (or the color plus its neighbors when Pace+ is
// on), it is not additive. "Mine" is a sticky toggle that further limits the
// pool to your boxes, and every reset takes it into account. The per-character
// pills below let you fine-tune on top after a reset. All of this lives in the
// shared pace-filter controller; these are just the toolbar's onclick targets.

function selectPace(color) { pace.selectPace(color); }
function setPaceMode(plus) { pace.setPaceMode(plus); }
function toggleMine()      { pace.toggleMine(); }

// ── PLAYERS LEGEND LAYOUT ─────────────────────────────────────────────────────
// Lay the legend out in balanced rows: keep it on one line if it fits, otherwise
// split it in half, and recurse on each half, so rows stay even ("2 + 2", never
// "3 + 1"), and the " | " separators only ever sit between items on a row.
let _legendResizeId = null;

function _layoutLegend() {
  const host = document.getElementById('playersLegend');
  if (host) layoutSeparatedRows(host, _legendItems());   // hidden (live game): keeps the current markup
}

// Lays out the legend now, again once the web font is in (a first pass may
// measure the fallback font), and whenever the legend's width changes (window
// resize, rotation, a browser that settles sizes after load).
function _initLegend() {
  _layoutLegend();
  document.fonts?.ready.then(_layoutLegend);
  const legend = document.getElementById('playersLegend');
  if (legend && window.ResizeObserver) {
    let lastW = 0;
    new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      if (w && w !== lastW) { lastW = w; _layoutLegend(); }
    }).observe(legend);
  }
  // Window resizes, and the Text size setting (same width, bigger text).
  window.addEventListener('resize', _onLegendResize);
}

function _onLegendResize() {
  clearTimeout(_legendResizeId);
  _legendResizeId = setTimeout(_layoutLegend, 150);
}

// ── SLOT MANAGEMENT ──────────────────────────────────────────────────────────

// A game underway (_underway): what would change its lineup asks first. An
// accidental + Add player, say, leaves a row without a villain, and the game
// can't resume until it's filled or removed. Filling or removing an empty row
// doesn't ask.
function _confirmLineup(title, confirmLabel, apply) {
  if (!_underway) return apply();
  openConfirmSheet({
    id:       'lineupChangeSheet',
    title,
    bodyHTML: `<p class="confirm-text">${t('The game has started: its players, villains and order usually stay the same.')}</p>`,
    confirmLabel,
    onConfirm: apply,
  });
}

function addOrderSlot(char = '', isMe = false, isWinner = false) {
  if (orderSlots.length >= 6) return;
  _confirmLineup(t('Add a player?'), t('Add'), () => {
    orderSlots.push({ id: orderNextId++, char, isMe, isWinner });
    renderOrderSlots();
    _saveLiveState();
  });
}

function setPlayerCount(n) {
  _syncPlayerCount();   // the menu keeps the count until the change is made
  _confirmLineup(n === 'solo' ? t('Change to Solo?') : t('Change to {n} players?', { n }), t('Change'), () => _setPlayerCount(n));
}

function _setPlayerCount(n) {
  if (n === 'solo') { _setSolo(true); return; }
  if (soloMode) _setSolo(false);
  n = Math.max(2, Math.min(6, parseInt(n) || 2));
  while (orderSlots.length < n) orderSlots.push({ id: orderNextId++, char: '', isMe: false, isWinner: false });
  while (orderSlots.length > n) {
    const last = orderSlots[orderSlots.length - 1];
    if (slotTimers[last.id]) { clearInterval(slotTimers[last.id]); delete slotTimers[last.id]; }
    orderSlots.pop();
  }
  renderOrderSlots();
  _saveLiveState();
}

// Into Solo: the lineup becomes one row, the first villain already picked (or
// the first row). Out of it: back to two rows at least, nobody marked.
function _setSolo(on) {
  soloMode = on;
  if (on) {
    const keep = orderSlots.find(s => s.char) || orderSlots[0];
    for (const s of orderSlots) {
      if (s !== keep && slotTimers[s.id]) { clearInterval(slotTimers[s.id]); delete slotTimers[s.id]; }
    }
    orderSlots = [{ ...keep, isMe: false, isWinner: false }];
  } else {
    while (orderSlots.length < 2) orderSlots.push({ id: orderNextId++, char: '', isMe: false, isWinner: false });
  }
  renderOrderSlots();
  _saveLiveState();
}

// What only Solo shows (the level picker, what the variant is, its live hint
// and the level's rounds) and what it hides: Random order and Draw villains
// (one villain: its 🎲 does it), + Add player, and the row's ❌ and 👤 (the
// villain is yours). The one row can't be dragged: its ⠿ grays out.
function _syncSoloUI() {
  document.getElementById('orderSlots')?.classList.toggle('solo', soloMode);
  const levelEl = document.getElementById('soloLevelNg');
  if (levelEl) { levelEl.innerHTML = soloMode ? soloLevelSegHTML(soloLevel, 'setSoloLevel') : ''; setVisible('soloLevelNg', soloMode); }
  const hint = document.getElementById('soloHintNg');
  if (hint) { hint.innerHTML = soloMode ? soloHintHTML() : ''; setVisible('soloHintNg', soloMode); }
  setVisible('shuffleOrderBtn', !soloMode);
  setVisible('orderBtns', pastGame && !soloMode);
  setVisible('drawAllBtn', !soloMode);
  setVisible('lineupBtns', !pastGame && !soloMode);   // in Solo its half of the row goes to the level picker
  setVisible('liveHint', !soloMode);
  setVisible('liveHintSolo', soloMode);
  document.getElementById('playerCountSel')?.classList.toggle('solo', soloMode);
  const turns = document.getElementById('fTurns');
  if (turns) turns.max = soloMode ? _soloTurns() : 999;
  _layoutLegend();
}

// Solo: the level's rounds.
const _soloTurns = () => SOLO_LEVELS[soloLevel].turns;

function setSoloLevel(id) {
  if (!SOLO_LEVELS[id] || id === soloLevel) return;
  soloLevel = id;
  _syncSoloUI();
  _saveLiveState();
}

function removeOrderSlot(id) {
  const slot = orderSlots.find(s => s.id === id);
  if (!slot || orderSlots.length <= 2) return;
  const remove = () => {
    if (slotTimers[id]) { clearInterval(slotTimers[id]); delete slotTimers[id]; }
    orderSlots = orderSlots.filter(s => s.id !== id);
    renderOrderSlots();
    _saveLiveState();
  };
  if (!slot.char) return remove();
  _confirmLineup(t('Remove {villain}?', { villain: villainName(slot.char) }), t('Remove'), remove);
}

function toggleMe(id) {
  if (!getCurrentUser()) {
    showErr(t('Sign in first to mark your villain.'));
    return;
  }
  for (const s of orderSlots) s.isMe = (s.id === id ? !s.isMe : false);
  renderOrderSlots();
  _saveLiveState();
}

function toggleWin(id) {
  for (const s of orderSlots) s.isWinner = (s.id === id ? !s.isWinner : false);
  setVisible('liveEndNote', false);   // it said who won
  renderOrderSlots();
  _saveLiveState();
}

function updateOrderSlot(id, char) {
  const slot = orderSlots.find(s => s.id === id);
  if (!slot) return;
  slot.char = char;
  renderOrderSlots();
  _saveLiveState();
}

// Pool of characters available for slot `excludeId` to draw from.
function _slotPool(excludeId) {
  const taken = new Set(orderSlots.filter(o => o.id !== excludeId && o.char).map(o => o.char));
  return chars.filter(c => !pace.excluded.has(c.name) && !taken.has(c.name));
}

// Stop an in-flight shuffle animation and settle the DOM to the final order.
function _cancelShuffle() {
  if (!_shuffleTimer) return;
  clearInterval(_shuffleTimer);
  _shuffleTimer = null;
  renderOrderSlots();
}

// The row's 🎲: over a villain, in a game underway, it asks first.
function tapDrawSlot(id) {
  const slot = orderSlots.find(s => s.id === id);
  if (!slot) return;
  if (!slot.char) return drawSlot(id);
  _confirmLineup(t('Draw another villain in place of {villain}?', { villain: villainName(slot.char) }), t('Draw'), () => drawSlot(id));
}

function drawSlot(id) {
  _cancelShuffle();
  const slot = orderSlots.find(s => s.id === id);
  if (!slot) return;

  const pool = _slotPool(id);
  if (!pool.length) return;

  if (slotTimers[id]) { clearInterval(slotTimers[id]); delete slotTimers[id]; }

  const slotEl     = document.querySelector(`.order-slot[data-id="${id}"]`);
  const portraitEl = slotEl?.querySelector('.order-slot-portrait');
  const nameEl     = slotEl?.querySelector('.order-slot-name');
  if (!portraitEl) return;

  _holdRowHeight(true);
  slotEl.classList.add('spinning');

  let ticks = 0;
  const total = 20;   // 20 ticks × 50ms = 1s per slot

  slotTimers[id] = setInterval(() => {
    const pick = pool[Math.floor(Math.random() * pool.length)];
    portraitEl.src = charImgSrc(pick.name);
    if (nameEl) nameEl.innerHTML = villainNameHTML(pick.name);
    ticks++;

    if (ticks >= total) {
      clearInterval(slotTimers[id]);
      delete slotTimers[id];

      // Land this slot IN PLACE, set its character and drop only its own
      // highlight. We deliberately don't re-render the whole list here, so the
      // other slots keep spinning and each clears its highlight as it lands
      // (sequentially, in the same order they started).
      const finalPool = _slotPool(id);
      if (finalPool.length) {
        const final = finalPool[Math.floor(Math.random() * finalPool.length)];
        slot.char = final.name;
        portraitEl.src = charImgSrc(final.name);
        if (nameEl) nameEl.innerHTML = villainNameHTML(final.name);
      }
      slotEl.classList.remove('spinning');
      _saveLiveState();

      // Once the whole draw has settled, re-render once to refresh the selects
      // and re-enable the buttons (nothing is spinning by then, so no flash).
      if (Object.keys(slotTimers).length === 0 && !_drawsPending) { _holdRowHeight(false); renderOrderSlots(); }
      else _updateActionBtns();
    }
  }, 50);

  _updateActionBtns();   // freeze the draw/shuffle/start buttons while spinning
}

// Draw villains: clear every slot, then draw each one in turn.
// The draw button adapts to the lineup: every row empty → "Draw villains";
// some empty → "Draw the rest" (keeps the villains already chosen); every row
// filled → "Redraw all". Disabled when the draw pool can't cover it.
function _drawMode() {
  const empty = orderSlots.filter(s => !s.char).length;
  return empty === orderSlots.length ? 'all' : empty ? 'rest' : 'redraw';
}

// Pool villains not yet in the lineup (manual picks outside the pool don't use it up).
function _freePool() {
  const taken = new Set(orderSlots.map(s => s.char).filter(Boolean));
  return chars.filter(c => !pace.excluded.has(c.name) && !taken.has(c.name));
}

function _canDrawAll() {
  const mode = _drawMode();
  if (mode === 'rest') return _freePool().length >= orderSlots.filter(s => !s.char).length;
  return chars.filter(c => !pace.excluded.has(c.name)).length >= orderSlots.length;
}

function drawAll() {
  if (!_canDrawAll()) return;
  // Only the empty rows: nothing to ask.
  if (_drawMode() === 'rest' || !orderSlots.some(s => s.char)) return _drawAll();
  _confirmLineup(t('Draw the villains again?'), t('Draw'), _drawAll);
}

function _drawAll() {
  if (!_canDrawAll()) return;
  _cancelShuffle();
  for (const id of Object.keys(slotTimers)) { clearInterval(slotTimers[id]); }
  slotTimers = {};
  const mode = _drawMode();
  if (mode !== 'rest') for (const s of orderSlots) s.char = '';
  const targets = mode === 'rest' ? orderSlots.filter(s => !s.char) : orderSlots;
  // The rows start one by one: until each spins, it still counts as drawing, so
  // the render below keeps the button's label ("Redraw all" stays, even though
  // every row is empty for a moment).
  _drawsPending = targets.length;
  _holdRowHeight(true);   // before the rows empty: an empty row is shorter
  renderOrderSlots();
  targets.forEach((s, i) => setTimeout(() => {
    _drawsPending--;
    drawSlot(s.id);
    // A row that couldn't draw starts no spin: make sure the draw still settles.
    if (!_drawsPending && !Object.keys(slotTimers).length) { _holdRowHeight(false); renderOrderSlots(); }
  }, i * 60));
}

// While villains are drawn, the rows keep the height they had (the names
// flicking by take one line, style.css): they fit the result once, at the end.
function _holdRowHeight(on) {
  const list = document.getElementById('orderSlots');
  if (!list) return;
  if (!on) { list.style.gridAutoRows = ''; return; }
  if (list.style.gridAutoRows) return;   // already held: this draw's starting height
  const h = Math.max(0, ...[...list.querySelectorAll('.order-slot')].map(r => r.offsetHeight));
  if (h) list.style.gridAutoRows = `minmax(${h}px, 1fr)`;
}

function shuffleOrder() {
  _confirmLineup(t('Shuffle the order?'), t('Shuffle'), _shuffleOrder);
}

function _shuffleOrder() {
  // Stop any in-flight animations.
  if (_shuffleTimer) { clearInterval(_shuffleTimer); _shuffleTimer = null; }
  for (const id of Object.keys(slotTimers)) { clearInterval(slotTimers[id]); }
  slotTimers = {};

  // Each player's position before this shuffle, so the spinning numbers ride
  // along with their player as the rows jumble.
  const origPos = new Map(orderSlots.map((s, i) => [s.id, i + 1]));

  // Decide the final shuffled order up front (uniform Fisher–Yates).
  for (let i = orderSlots.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [orderSlots[i], orderSlots[j]] = [orderSlots[j], orderSlots[i]];
  }

  const container = document.getElementById('orderSlots');
  const slotEls   = container ? [...container.querySelectorAll('.order-slot')] : [];
  if (slotEls.length !== orderSlots.length) {
    // No DOM to animate, just render the result.
    renderOrderSlots();
    _saveLiveState();
    return;
  }

  // Slot-machine shuffle: every row flashes through random orderings, each frame
  // a fresh permutation, so it reads as a genuine all-over shuffle, with each
  // character carrying its previous number, then settles on the real result
  // (numbers back in ascending order). Blue .spinning highlight throughout. Same
  // total length as the draw, but fewer, longer-held frames so it feels slower.
  slotEls.forEach(el => el.classList.add('spinning'));

  const FRAME_MS = 100;                         // longer hold per frame than the draw's 50ms
  const total    = Math.round(1000 / FRAME_MS); // 1s total, same as the draw, fewer frames
  let ticks = 0;
  _shuffleTimer = setInterval(() => {
    ticks++;
    if (ticks >= total) {
      clearInterval(_shuffleTimer);
      _shuffleTimer = null;
      renderOrderSlots();   // settle: final order, ascending numbers
      _saveLiveState();
      return;
    }
    const perm = [...orderSlots];
    for (let i = perm.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    slotEls.forEach((el, idx) => {
      const s        = perm[idx];
      const portrait = el.querySelector('.order-slot-portrait');
      const nameEl   = el.querySelector('.order-slot-name');
      const numEl    = el.querySelector('.row-num');
      if (portrait) portrait.src = s.char ? charImgSrc(s.char) : 'asset/players/default.svg';
      if (nameEl)   nameEl.innerHTML = s.char ? villainNameHTML(s.char) : `<span class="order-slot-empty">${t('Pick villain')}</span>`;
      if (numEl)    numEl.textContent = origPos.get(s.id) + '.';
    });
  }, FRAME_MS);

  _updateActionBtns();   // freeze the draw/shuffle/start buttons while spinning
}

function renderOrderSlots() {
  if (!Object.keys(slotTimers).length && !_drawsPending) _holdRowHeight(false);   // no draw running (one cut short included)
  const container = document.getElementById('orderSlots');

  // Only a row with a villain can be the winner: a row that lost its villain
  // (cleared, redrawn) loses the crown too.
  for (const s of orderSlots) if (!s.char) s.isWinner = false;

  // Use the cached/likely sign-in status so the "Me" lock paints correctly on
  // the first synchronous render (before the session check resolves). It self-
  // corrects on the post-auth re-render if the cache turns out to be wrong.
  const isAuthed = isLikelySignedIn();
  container.innerHTML = orderSlots.map((s, i) => {
    const taken     = new Set(orderSlots.filter(o => o.id !== s.id && o.char).map(o => o.char));
    const available = chars.filter(c => !taken.has(c.name));
    const src       = s.char ? charImgSrc(s.char) : 'asset/players/default.svg';
    const nameTxt   = s.char ? villainNameHTML(s.char) : `<span class="order-slot-empty">${t('Pick villain')}</span>`;
    const meTitle   = isAuthed ? t('My villain') : t('Sign in to mark your villain');
    return `
      <div class="order-slot" data-id="${s.id}">
        <div class="drag-handle">
          <span class="drag-dots">⠿</span><span class="row-num">${orderUnknown ? '–' : `${i + 1}.`}</span>
          <img class="order-slot-portrait" src="${src}" onerror="this.src='asset/players/default.svg'" alt="">
        </div>
        <div class="order-slot-info">
          <select class="order-slot-select" onchange="updateOrderSlot(${s.id}, this.value)" title="${t('Pick manually')}">
            ${charSelectHTML(available, s.char, boxInfo)}
          </select>
          <div class="order-slot-name">${nameTxt}</div>
          <span class="chevron order-slot-chevron" aria-hidden="true">▼</span>
        </div>
        <div class="order-slot-actions">
          ${pastGame ? '' : `<button class="pf-btn rand" onclick="tapDrawSlot(${s.id})" title="${t('Draw')}">🎲</button>`}
          ${soloMode ? '' : `
          <button class="pf-btn del" onclick="removeOrderSlot(${s.id})" ${orderSlots.length > 2 ? `title="${t('Remove')}"` : `title="${t('A game needs at least 2 players')}" disabled`}>❌</button>
          <button class="pf-btn me${s.isMe ? ' on' : ''}${isAuthed ? '' : ' locked'}" onclick="toggleMe(${s.id})" ${s.char ? `title="${meTitle}"` : `title="${t('Pick a villain first')}" disabled`}>👤</button>`}
          <button class="pf-btn win${s.isWinner ? ' on' : ''}" onclick="toggleWin(${s.id})" ${s.char ? `title="${t('Winner')}"` : `title="${t('Pick a villain first')}" disabled`}>👑</button>
        </div>
      </div>`;
  }).join('');

  _syncPlayerCount();
  _syncSoloUI();
  _updateActionBtns();
  _updateDiscardBtn();
}

function _updateActionBtns() {
  // While a draw or shuffle is animating, hold the draw/shuffle/start/save
  // buttons disabled, so they don't flicker as slots fill in one by one, and
  // can't be re-triggered mid-animation. They're recomputed once it settles.
  const animating = !!_shuffleTimer || Object.keys(slotTimers).length > 0 || _drawsPending > 0;

  const filled     = orderSlots.filter(s => s.char).length;

  const drawAllBtn      = document.getElementById('drawAllBtn');
  const shuffleBtn      = document.getElementById('shuffleOrderBtn');
  const startBtn        = document.getElementById('startBtn');
  const submitBtn       = document.getElementById('submitBtn');

  // Mid-draw the lineup is half filled: keep the label and every 🎲 as they
  // were, all disabled, and recompute once the draw has settled.
  document.getElementById('orderSlots')?.classList.toggle('busy', animating);   // ⠿ grays out
  if (animating) {
    if (drawAllBtn) drawAllBtn.disabled = true;
    document.querySelectorAll('.order-slot .pf-btn.rand').forEach(b => { b.disabled = true; });
  } else if (drawAllBtn) {
    const label = { all: t('Draw villains'), rest: t('Draw the rest'), redraw: t('Redraw all') }[_drawMode()];
    const can   = !chars.length || _canDrawAll();   // chars still loading: don't flash it disabled
    _setBtnLabel(drawAllBtn, label);
    drawAllBtn.disabled = animating || !can;
    drawAllBtn.title    = can ? label : t('Not enough villains in the draw pool');
  }
  // A row's 🎲: off when the pool has nothing it could draw (other than its own villain).
  if (chars.length && !animating) for (const s of orderSlots) {
    const btn = document.querySelector(`.order-slot[data-id="${s.id}"] .pf-btn.rand`);
    if (!btn) continue;
    const can = _slotPool(s.id).some(c => c.name !== s.char);
    btn.disabled = !can;
    btn.title    = can ? t('Draw') : t('No villains left in the draw pool');
  }
  if (shuffleBtn) {
    shuffleBtn.disabled = animating || filled < 2 || orderUnknown;
    shuffleBtn.title    = orderUnknown ? t('The play order is unknown') : filled < 2 && !animating ? t('Pick at least 2 villains first') : t('Random order');
  }
  const orderBtn = document.getElementById('orderToggle');
  if (orderBtn) _setBtnLabel(orderBtn, orderUnknown ? t('In order') : t('Unknown order'));
  // Start lights up once the lineup is complete, every player has a different
  // character and "me" is marked. Save additionally needs the winner marked.
  // Until then they gray out (with the reason as a tooltip). Date/sign-in are
  // still validated in the handlers.
  const lineupErr = _validateLineup();                     // null = ready to start
  // Solo: no 👑 is a lost game.
  const hasWinner = soloMode || orderSlots.some(s => s.isWinner);
  const saveErr   = lineupErr || (hasWinner ? null : t('Mark the winner with 👑.'));
  if (startBtn)  { startBtn.disabled  = animating || !!lineupErr; startBtn.title  = animating ? '' : (lineupErr || ''); }
  if (submitBtn) { submitBtn.disabled = animating || !!saveErr;   submitBtn.title = animating ? '' : (saveErr   || ''); }
}

// ── DRAG TO REORDER ───────────────────────────────────────────────────────────

// Reorder rows by their ⠿ handle (attachRowDrag, ui.js). Solo has one row, and
// a draw or a shuffle in progress writes into the rows itself and sets the
// order when it settles, which would undo the drag.
function _initDrag() {
  attachRowDrag(document.getElementById('orderSlots'), {
    rowSelector: '.order-slot',
    canStart: () => soloMode ? false : (_shuffleTimer || Object.keys(slotTimers).length) ? 'block' : true,
    onDrop: (from, to) => {
      if (to !== from) orderSlots.splice(to, 0, orderSlots.splice(from, 1)[0]);
      renderOrderSlots();
      _saveLiveState();
    },
  });
}

// ── LIVE GAME ─────────────────────────────────────────────────────────────────

// The line under "Game in progress": player count and, when set, the location;
// then the villains' movers in play order, each a button to tap when its
// villain wins. Drawn on start and on resume (the form fields are hidden while live).
function _renderLiveInfo() {
  const movers = document.getElementById('liveMovers');
  if (movers) movers.innerHTML = orderSlots.filter(s => s.char).map(s =>
    `<button class="live-mover" type="button" onclick="tapLiveMover(${s.id})" title="${_esc(villainName(s.char))}">${moverImgHTML(s.char)}</button>`).join('');
  const infoEl   = document.getElementById('liveInfo');
  const location = document.getElementById('fLocation').value.trim();
  if (infoEl) infoEl.innerHTML = [
    soloMode ? `${t('Solo')} | ${soloLevelTagHTML(soloLevel)}` : tn(orderSlots.length, '{n} player', '{n} players'),
    location ? _esc(t('Playing at {location}', { location })) : null,
  ].filter(Boolean).join(' | ');
}

function setLiveUI(on) {
  setVisible('formContent',   !on);
  setVisible('liveContent',    on);
  setVisible('footerDefault', !on);
  setVisible('footerLive',     on);
}

function fmtElapsed(ms) {
  const s   = Math.max(0, Math.floor(ms / 1000));
  const h   = Math.floor(s / 3600);
  const m   = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = n => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

function tickLive() {
  if (!liveGame.isRunning) return;
  document.getElementById('liveTime').textContent = fmtElapsed(liveGame.elapsedMs);
}

// The live round and its − button, disabled at round 1 (the lowest round); in
// Solo the round out of the level's, and the Phantom's die.
function _renderTurnCount() {
  document.getElementById('liveTurnCount').textContent = liveGame.turns;
  document.getElementById('liveTurnMax').textContent   = soloMode ? `/${_soloTurns()}` : '';
  document.getElementById('liveMinusBtn').disabled = liveGame.turns <= 1;
  _renderSoloDie();
}

// Solo: + ends your turn, and the Phantom's 10-sided die rolls at once (Fated
// on 1 to the level's number); − goes back a round, + again shows the roll it
// already had. + after the last round ends the game: lost.
function bumpTurn(delta) {
  if (delta < 0 && liveGame.turns <= 1) return;   // round 1 is the lowest (also from the lock screen)
  if (delta > 0 && soloMode && liveGame.turns >= _soloTurns()) { _endSoloLost(); return; }
  _turnBumped    = true;
  _roundsCounted = true;
  // A round's roll is rolled once, the first time + reaches it, and kept: −
  // and + again show the same fate (no new roll to try your luck).
  let rolled = false;
  if (soloMode && delta > 0 && _soloRolls[liveGame.turns + 1] == null) {
    _soloRolls[liveGame.turns + 1] = soloRollDie();
    rolled = true;
  }
  liveGame.bumpTurns(delta);   // the lock screen reads the roll (liveMediaLines)
  _renderTurnCount();
  if (rolled) _animateDie();
  if (!liveTimerId) {
    const fTurns = document.getElementById('fTurns');
    if (fTurns) fTurns.value = liveGame.turns || '';
  }
  _saveLiveState();
}

// Solo: the Phantom's die under the counter, in the level's color: the roll
// that led to this round, Fated (the die filled) or Safe; before the first +,
// only the rule. On the last round it says what + does then.
function _renderSoloDie(rolling = false) {
  const el = document.getElementById('liveDie');
  if (!el) return;
  setVisible('liveDie', soloMode);
  if (!rolling) { clearInterval(_dieTimer); _dieTimer = null; }
  if (!soloMode) return;
  const { turns, fate } = SOLO_LEVELS[soloLevel];
  const roll  = _soloRolls[liveGame.turns];
  const fated = roll != null && roll <= fate;
  el.className = `live-die lvl-${soloLevel}${roll == null ? ' unrolled' : rolling ? '' : fated ? ' fated' : ' safe'}`;
  el.innerHTML = `
    <div class="die-face${rolling ? ' rolling' : ''}" aria-hidden="true">${roll ?? '?'}</div>
    <div class="die-text">
      <strong>${roll == null ? t("The Phantom's die") : rolling ? t('Rolling…') : fated ? t('Fated') : t('Safe')}</strong>
      <span>${_esc(soloFatedOn(soloLevel))}</span>
    </div>`;
  // The last round: said plainly under the counter, + in red (and off on the
  // lock screen: new-game-audio.js asks liveNextAllowed).
  const last = liveGame.turns >= turns;
  const note = document.getElementById('liveLast');
  if (note) { note.textContent = last ? t('Last round: + ends the game.') : ''; setVisible(note, last); }
  document.getElementById('livePlusBtn')?.classList.toggle('end', last);
}

// Whether the lock screen's + may move on (new-game-audio.js): not past a solo
// game's last round, which only the app's + ends.
function liveNextAllowed() {
  return !(soloMode && liveGame.turns >= _soloTurns());
}

// The roll, shown tumbling for half a second before it lands (not when the
// page is hidden, a + from the lock screen, or with reduced motion).
function _animateDie() {
  if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  _renderSoloDie(true);
  const face = document.querySelector('#liveDie .die-face');
  let frames = 0;
  _dieTimer = setInterval(() => {
    if (++frames >= 10) { _renderSoloDie(); return; }
    if (face) face.textContent = 1 + Math.floor(Math.random() * SOLO_DIE);
  }, 50);
}

// Solo: + after the last round. The game stops as if paused, lost (no 👑), its
// rounds the level's; the note says so, and Resume game takes it back.
function _endSoloLost() {
  _endLive(null, t('Round {n} is over: the game is lost. Save it, or tap Resume game if + was a mistake.', { n: _soloTurns() }));
}

// A mover tapped: did its villain win (in Solo: objective reached)? Yes ends
// the game there, with 👑 on its row.
function tapLiveMover(id) {
  const slot = orderSlots.find(s => s.id === id);
  if (!slot || !liveGame.isRunning) return;
  const villain = villainName(slot.char);
  openConfirmSheet({
    id:           'liveWinSheet',
    title:        soloMode ? t('Objective reached?') : t('{villain} won?', { villain }),
    bodyHTML:     `<p class="confirm-text">${soloMode
      ? t('The game ends here, won: the timer stops and the game is ready to save.')
      : t('The game ends here: the timer stops and the game is ready to save, with 👑 on {villain}.', { villain: `<strong class="text-emph">${villainNameInline(slot.char)}</strong>` })}</p>`,
    confirmLabel: `👑 ${t('Yes, end the game')}`,
    onConfirm:    () => _endLive(id, soloMode
      ? t('Objective reached: the game is won. Save it, or tap Resume game if it was a mistake.')
      : t('{villain} won: save the game, or tap Resume game if it was a mistake.', { villain })),
  });
}

// The game ended from the live panel, won by a row (its id) or lost (null):
// it stops as if paused, the duration and the rounds go in however short the
// game (the rounds only if the counter was used, but always in Solo), 👑 on
// the winner, and a note above the form says so; Resume game takes it back.
function _endLive(winnerId, note) {
  for (const s of orderSlots) s.isWinner = s.id === winnerId;
  _turnBumped = true;
  if (soloMode) _roundsCounted = true;
  stopLive();
  renderOrderSlots();
  _saveLiveState();
  const el = document.getElementById('liveEndNote');
  if (!el) return;
  el.textContent = note;
  el.classList.toggle('solo', soloMode);
  setVisible(el, true);
  window.scrollTo(0, 0);
}

// The lock screen's two lines (new-game-audio.js): the round, and the location
// with "Game in progress" (in Solo, the Phantom's last roll once there is one).
function liveMediaLines() {
  const round  = t('Round {n}', { n: liveGame.turns });
  const status = [document.getElementById('fLocation')?.value.trim(), t('Game in progress')].filter(Boolean).join(' | ');
  const roll   = soloMode ? _soloRolls[liveGame.turns] : null;
  if (!soloMode) return { title: round, artist: status };
  return {
    title:  `${round}/${_soloTurns()}${liveNextAllowed() ? '' : ` | ${t('Last round')}`}`,
    artist: roll == null ? status : `🎲 ${roll} | ${roll <= SOLO_LEVELS[soloLevel].fate ? t('Fated') : t('Safe')}`,
  };
}

// ── RULES (beta: GAME_RULES_SPEC.md) ─────────────────────────────────────────
// The game's rules (game-card.js: GAME_RULES): The Worst Takes It All the first
// time, then the last choice, remembered on this browser (Competitive's
// details too). Competitive only with 2 players: with more the game takes The
// Worst Takes It All, and Competitive comes back at 2. None in Solo.
const RULES_KEY = 'divilytics_game_rules';
let ngRules = (() => {
  try {
    const saved = localStorage.getItem(RULES_KEY);   // nothing saved yet: the default
    if (saved !== null) { const r = JSON.parse(saved); if (r === null || GAME_RULES[r?.preset]) return r; }
  } catch (_) {}
  return GAME_RULES_DEFAULT;
})();
let _lastCompetitive = ngRules?.preset === 'competitive' ? ngRules : GAME_RULES_COMPETITIVE;

// The rules this game gets now (null: not recorded).
function _ngEffectiveRules() {
  if (!IS_BETA || soloMode) return null;
  if (ngRules?.preset === 'competitive' && orderSlots.length !== 2) return GAME_RULES_DEFAULT;
  return ngRules;
}

function toggleRules() {
  const open = document.getElementById('rulesBody').classList.toggle('open');
  document.getElementById('rulesChevron').classList.toggle('open', open);
}

function setRulesPreset(id) {
  ngRules = id === 'none' ? null : id === 'competitive' ? { ..._lastCompetitive } : { preset: id };
  _saveRulesPref();
}

function setRulesOption(key, value) {
  if (ngRules?.preset !== 'competitive') return;
  ngRules = { ...ngRules, [key]: value };
  _lastCompetitive = ngRules;
  _saveRulesPref();
}

function _saveRulesPref() {
  try { localStorage.setItem(RULES_KEY, JSON.stringify(ngRules)); } catch (_) {}
  _renderRules();
}

function _renderRules() {
  const box = document.getElementById('ngRules');
  if (!box) return;
  setVisible('ngRules', IS_BETA && !soloMode);
  const eff = _ngEffectiveRules(), two = orderSlots.length === 2;
  document.getElementById('rulesSummary').textContent = gameRulesText(eff);
  const on = ngRules?.preset ?? 'none';
  const opt = (id, label, dis) => `<option value="${id}"${on === id ? ' selected' : ''}${dis ? ' disabled' : ''}>${_esc(label)}</option>`;
  const seg = (key, opts) => `<div class="seg seg-sm">${opts.map(([v, label]) =>
    `<button class="seg-btn${ngRules[key] === v ? ' on' : ''}" type="button" onclick='setRulesOption("${key}", ${JSON.stringify(v)})'>${_esc(label)}</button>`).join('')}</div>`;
  const check = (key, label) => `<label class="rules-check"><input type="checkbox"${ngRules[key] ? ' checked' : ''} onchange="setRulesOption('${key}', this.checked)"> ${_esc(label)}</label>`;
  const hint = ngRules?.preset === 'competitive' && !two ? t('Competitive is for 2 players: this game takes The Worst Takes It All.')
    : ngRules ? t(GAME_RULES[ngRules.preset].hint) : t('The rules aren\'t saved with the game.');
  document.getElementById('rulesBody').innerHTML = `
    <select class="rules-select" onchange="setRulesPreset(this.value)" aria-label="${_esc(t('Rules'))}">
      ${opt('wtia', GAME_RULES.wtia.name)}${opt('i2e', GAME_RULES.i2e.name)}
      ${opt('competitive', t(GAME_RULES.competitive.name) + (two ? '' : ` (${t('2 players')})`), !two && on !== 'competitive')}
      ${opt('none', t('Not recorded'))}
    </select>
    <p class="modal-hint rules-hint">${hint}</p>
    ${ngRules?.preset === 'competitive' && two ? `
      <div class="rules-row"><span class="rules-lbl">${t('Starting location')}</span>${seg('location', [['portrait', t('Portrait')], ['leftmost', t('Leftmost')]])}</div>
      <div class="rules-row"><span class="rules-lbl">${t('Starting power')}</span>${seg('power', [[0, '0'], [2, '2']])}</div>
      <div class="rules-row"><span class="rules-lbl">${t('2nd player')}</span>${check('plus1', t('+1 power'))}${check('mulligan', t('Mulligan'))}</div>` : ''}`;
}

// + Add player and the player count menu.
function _syncPlayerCount() {
  // Gone at 6 players, a game's most (and in Solo: one row).
  setVisible('orderAddBtn', !soloMode && orderSlots.length < 6);
  const pcSel = document.getElementById('playerCountSel');
  if (pcSel) pcSel.value = soloMode ? 'solo' : String(orderSlots.length);
  _renderRules();   // Competitive only at 2; none in Solo
}

function showErr(msg) {
  showError('err', msg);
}

function _validateLineup() {
  if (soloMode) return orderSlots[0]?.char ? null : t('Choose your villain.');
  if (orderSlots.length < 2) return t('A game must have at least 2 players.');
  if (orderSlots.some(s => !s.char)) return t('Choose a villain for each player.');
  const names = orderSlots.map(s => s.char);
  if (new Set(names).size !== names.length) return t('Each player must use a different villain.');
  // 👤 is optional: a game you recorded for others is still yours (your page lists it).
  return null;
}

function startLive() {
  clearError('err');
  if (pastGame) return;
  const err = _validateLineup();
  if (err) return showErr(err);

  const fDurEl    = document.getElementById('fDur');
  const durOffset = liveGame.exactDurMs ?? (parseInt(fDurEl.value) || 0) * 60000;
  const resuming  = liveGame.hasSession;   // a paused game: keep the date it started on
  liveGame.markStarted(Date.now() - durOffset);

  if (!resuming) { _setDateToNow(); _soloRolls = {}; }
  setVisible('liveEndNote', false);

  // The counter shows the current round: a new game starts at 1, a resumed one
  // carries on from its rounds (and rounds set before the start count).
  const rounds = parseInt(document.getElementById('fTurns').value);
  liveGame.setTurns(rounds || 1);
  if (rounds) _roundsCounted = true;
  _turnBumped = false;
  _renderTurnCount();

  _renderLiveInfo();
  setLiveUI(true);
  tickLive();
  liveTimerId = setInterval(tickLive, 1000);
  _updateDiscardBtn();
  liveGame.emit('start');
  _saveLiveState();
  if (!_saveIntervalId) _saveIntervalId = setInterval(_saveLiveState, 30000);
}

function stopLive() {
  if (!liveGame.isRunning) return;
  clearInterval(liveTimerId);
  liveTimerId = null;

  const ms = liveGame.elapsedMs;
  // Paused within the first minute without + or −: most likely an accidental
  // start, so duration and rounds stay as they were (empty) instead of "1 min"
  // and "1 round". The exact time is kept, so Resume carries on from it. The
  // rounds only when the counter was used (_roundsCounted).
  if (ms >= 60000 || _turnBumped) {
    _underway = true;
    document.getElementById('fDur').value = Math.max(1, Math.round(ms / 60000));
    if (_roundsCounted) document.getElementById('fTurns').value = liveGame.turns;
  }
  liveGame.markStopped(ms);

  setLiveUI(false);
  const sb = document.getElementById('startBtn');
  sb.textContent = t('Resume game');   // stays purple (btn-primary)
  _updateDiscardBtn();
  liveGame.emit('stop');
  _saveLiveState();
}

// ── LIVE STATE PERSISTENCE ────────────────────────────────────────────────────

function _saveLiveState() {
  if (_touring) return;   // the tour's demo is never saved
  liveGame.persist({
    slots:     orderSlots,
    solo:      soloMode,
    soloLevel,
    soloRolls: _soloRolls,
    roundsCounted: _roundsCounted,
    noOrder:   orderUnknown,
    underway:  _underway,
    fDate:     document.getElementById('fDate')?.value     || '',
    fDateMode: dateFieldMode(document.getElementById('fDate')),
    fLocation: document.getElementById('fLocation')?.value || '',
    fDur:      document.getElementById('fDur')?.value      || '',
    fTurns:    document.getElementById('fTurns')?.value    || '',
  });
  _saveDraft();
  updateLiveGameNavBadge();
}

function _clearLiveState() {
  liveGame.clear();
  _underway = false;
  if (_saveIntervalId) { clearInterval(_saveIntervalId); _saveIntervalId = null; }
  _updateDiscardBtn();
  updateLiveGameNavBadge();
}

// The date a fresh page shows (set on load and after a discard), so editing it
// counts as a change.
let _freshDate = '';
function _markFresh() { _freshDate = document.getElementById('fDate')?.value || ''; }

// True when the page differs from a fresh load: player count, villains, 👤 / 👑
// marks, date, location, duration, rounds, or a draw pool other than the
// default (every villain, or your boxes).
function _isFormChanged() {
  const val = id => document.getElementById(id)?.value || '';
  return orderSlots.length !== 2
      || orderSlots.some(s => s.char || s.isMe || s.isWinner)
      || pastGame   // its date, duration and rounds are its own
      || !!(val('fLocation') || val('fDur') || val('fTurns'))
      || orderUnknown
      || !pace.isDefault();
}

// Discard is always there; it's enabled as soon as anything changed, or while a
// game session exists.
function _updateDiscardBtn() {
  _syncModeUI();           // the session may have just started or ended
  _balanceButtonLines();   // a footer label may just have changed (Start ↔ Resume)
  const btn = document.getElementById('discardBtn');
  if (btn) btn.disabled = !(liveGame.hasSession || _isFormChanged());
}

// The Discard button asks with the app
// confirm sheet: the browser's native confirm() is suppressed (auto-cancelled)
// in some in-app browsers and installed web apps.
function _confirmDiscard(onConfirm) {
  openConfirmSheet({
    id:           'discardGameOverlay',
    title:        t('Discard this game?'),
    bodyHTML:     `<p class="confirm-text">${t('This resets the form (villains, players, details and draw pool) and clears any saved progress.')}</p>`,
    confirmLabel: t('Discard'),
    danger:       true,
    onConfirm,
  });
}

function discardLiveGame() { _confirmDiscard(_doDiscard); }

function _doDiscard() {

  if (liveTimerId) { clearInterval(liveTimerId); liveTimerId = null; }
  _clearLiveState();
  liveGame.emit('close');

  const sbD = document.getElementById('startBtn');
  sbD.textContent = t('Start game');   // stays purple (btn-primary)
  clearError('err');
  document.getElementById('fLocation').value = '';
  document.getElementById('fDur').value = '';
  document.getElementById('fTurns').value = '';
  _setDateToNow();

  for (const id of Object.keys(slotTimers)) { clearInterval(slotTimers[id]); }
  slotTimers = {};
  orderSlots = [];
  soloMode   = false;
  soloLevel  = SOLO_DEFAULT_LEVEL;
  _soloRolls = {};
  _roundsCounted = false;
  orderUnknown   = false;
  pastGame       = false;
  setVisible('liveEndNote', false);
  addOrderSlot();
  addOrderSlot();

  pace.reset();           // the pool goes back to the default too:
  pace.defaultToMine();   // every villain, or your boxes

  setLiveUI(false);
  _markFresh();
  _updateDiscardBtn();
  _saveDraft();           // nothing left to keep: drops the draft
}

// ── GAME IN PROGRESS ─────────────────────────────────────────────────────────
// There's at most one game. When one is saved (running or paused), landing on
// the page shows it straight away, the running timer included, and Start game
// reads Resume game. Starting another one takes Discard (or saving this one).

function _checkResume() {
  const state = liveGame.loadSaved();
  if (!state) {
    // Drop any stale (48h) or incomplete snapshot still sitting in storage.
    if (localStorage.getItem(liveGame.KEY)) liveGame.clear();
    return;
  }
  // A tournament table's game (tournaments.js): it lives on its tournament's
  // page; New Game only points there, its own form left alone.
  if (state.tournament) {
    const g = state.tournament;
    const card = document.createElement('div');
    card.innerHTML = emptyStateHTML('🏟️', t('A tournament game is in progress'),
      t('{name}, table {n}: save it or discard it on its tournament page before starting another game.', { name: _esc(g.tourName), n: g.tableNo }),
      `<a class="btn btn-primary btn-sm" href="tournament-game.html?table=${g.tableId}">${t('Open it')}</a>`);
    document.getElementById('formContent').before(card);
    setVisible('formContent', false);
    setVisible('footerDefault', false);
    return;
  }
  liveGame.restoreFrom(state);
  pastGame = false;
  document.getElementById('startBtn').textContent = t('Resume game');   // stays purple (btn-primary)
  clearError('err');

  setDateField(document.getElementById('fDate'), state.fDateMode || (state.fDate ? 'full' : 'none'), state.fDate || '');
  _syncDateToggle();
  document.getElementById('fLocation').value = state.fLocation || '';
  document.getElementById('fDur').value      = state.fDur      || '';
  document.getElementById('fTurns').value    = state.fTurns    || '';

  orderSlots = (state.slots || []).map(s => ({
    id:       orderNextId++,
    char:     s.char || '',
    isMe:     !!s.isMe,
    isWinner: !!s.isWinner,
  }));
  soloMode   = !!state.solo;
  soloLevel  = SOLO_LEVELS[state.soloLevel] ? state.soloLevel : SOLO_DEFAULT_LEVEL;
  _soloRolls = state.soloRolls || {};
  // Games saved before the flag: the counter was used if it moved past 1.
  _roundsCounted = state.roundsCounted ?? (state.liveTurns > 1 || !!state.fTurns);
  orderUnknown   = !!state.noOrder;
  // Games saved before the flag: paused with a minute or more, or past round 1.
  _underway = state.underway ?? (state.fDurExactMs >= 60000 || state.liveTurns > 1);
  renderOrderSlots();

  if (state.liveStart) {
    if (liveGame.turns < 1) liveGame.setTurns(1);   // games saved before the counter started at 1
    _renderTurnCount();
    _renderLiveInfo();
    setLiveUI(true);
    tickLive();
    liveTimerId = setInterval(tickLive, 1000);
    // Once every script is in: new-game-audio.js (lock-screen controls) loads after this one.
    const start = () => liveGame.emit('start');
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
    _saveLiveState();
    if (!_saveIntervalId) _saveIntervalId = setInterval(_saveLiveState, 30000);
  }
  _updateDiscardBtn();
}

// ── SUBMIT (Save game) ────────────────────────────────────────────────────────

async function submitForm() {
  clearError('err');

  const date     = dateFieldValue(document.getElementById('fDate'));   // ui.js
  const dur      = parseInt(document.getElementById('fDur').value)   || null;
  const turns    = parseInt(document.getElementById('fTurns').value) || null;
  const place    = document.getElementById('fLocation').value.trim() || null;   // not `location`: that would hide window.location
  const btn      = document.getElementById('submitBtn');

  if (date.error) return showErr(date.error);
  if (!pastGame && !liveGame.hasSession) return showErr(t('Start the game first, or pick Past game.'));

  const user    = getCurrentUser();
  const profile = getCurrentProfile();
  if (!user)    return showErr(t('Sign in to save the game.'));
  if (!profile) { _openNicknameModal(); return; }

  const lineupErr = _validateLineup();
  if (lineupErr) return showErr(lineupErr);
  if (soloMode) {
    if (turns > _soloTurns()) return showErr(t('A solo game on {level} ends by round {n}.', { level: soloLevelName(soloLevel), n: _soloTurns() }));
  } else if (!orderSlots.some(s => s.isWinner)) return showErr(t('Mark the winner with 👑.'));

  // Solo: the one seat is yours, won (👑) or lost against the game.
  const ps = soloMode
    ? [{ position: 0, character: orderSlots[0].char, is_winner: orderSlots[0].isWinner, user_id: user.id, nickname: profile.nickname }]
    : orderSlots.map((s, i) => ({
        position:  orderUnknown ? null : i,
        character: s.char,
        is_winner: s.isWinner,
        user_id:   s.isMe ? user.id          : null,
        nickname:  s.isMe ? profile.nickname : null,
      }));

  btn.disabled    = true;

  const gameData = {
    played_at:        date.played_at,      // null: undated, as the imports
    time_unknown:     date.time_unknown,   // the day alone
    time_zone:        date.time_zone,      // where it's played (Charts)
    duration_minutes: dur,
    num_turns:        turns,
    location:         place,
    created_by:       user.id,
    source:           'divilytics',   // recorded in this app (other sources: the imports)
    rules:            _ngEffectiveRules(),   // beta: how it was set up (null: not recorded)
    ...(soloMode ? { variant: 'solo', solo_level: soloLevel } : {}),
  };

  const { data: g, error } = await db.from('games').insert(gameData).select().single();
  if (error) {
    btn.disabled    = false;
    btn.textContent = t('Save game');
    return showErr(error.message);
  }

  const { error: seatsErr } = await db.from('game_players').insert(ps.map(p => ({ game_id: g.id, ...p })));
  if (seatsErr) {
    await db.from('games').delete().eq('id', g.id);   // no game without its players
    btn.disabled    = false;
    btn.textContent = t('Save game');
    return showErr(seatsErr.message);
  }

  // Clear live state (we just saved the game) and notify hooks
  _clearLiveState();
  _dropDraft();          // saved for good: the next visit starts fresh
  _draftReady = false;   // and nothing on this page re-creates it
  liveGame.emit('close');

  // The game's page, with the QR code on top for the other players; there the
  // lineup and the details can be checked and fixed (claim.js).
  location.replace(`claim.html?game=${g.id}&saved=1`);
}

// ── BOOT ──────────────────────────────────────────────────────────────────────
init();
