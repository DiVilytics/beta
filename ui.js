// Theme (light/dark/auto, favicon + address-bar color) lives in theme.js,
// loaded before this file.

// ── CHARACTER HELPERS ─────────────────────────────────────────────────────────

function charImgSrc(name) {
  return `asset/characters/${name.replace(/ /g, '_')}.webp`;
}

function charImgHTML(name) {
  return `<img class="char-portrait" src="${charImgSrc(name)}" onerror="this.src='asset/players/default.svg'" alt="">`;
}

// A villain's Villain Mover (asset/movers), cut out of one photo of them all, so
// their sizes compare: the game in progress shows them at a common scale, as
// they stand on the table. A villain without one shows nothing.
function moverImgSrc(name) {
  return `asset/movers/${name.replace(/ /g, '_')}.png`;
}

function moverImgHTML(name, cls = '') {
  return `<img class="mover${cls ? ` ${cls}` : ''}" src="${moverImgSrc(name)}" alt="${_esc(villainName(name))}" title="${_esc(villainName(name))}" onerror="this.remove()">`;
}

// Avatar helpers (resolveAvatar, the builder recipe model, avatarHTML,
// playerAvatarHTML and the lightbox) live in avatar.js.

// ── CHARACTER GRIDS ───────────────────────────────────────────────────────────

// `boxInfo` (loadBoxInfo(), db.js) is optional: when given, box groups are
// ordered by its `order` field (matching the box-completion achievement tiles
// in achievements.js/account.js); when omitted, groups fall back to whatever
// order `chars` arrived in (i.e. `sort_order`), same as before this existed.
//
// `includeExtra`, when true, also lists a character under each of its
// `extraBoxes` (loadCharacters() decorates every character with this from
// character-extra-boxes.json: a reprint into another box with identical
// rules, not a [TAG] rework). Defaults to false so existing callers (the
// draw-pool grid, the new-game character picker, achievements' box
// completion) keep counting a character toward its one primary box only;
// opt in per-caller where showing every box a character appears in makes
// sense (the villains.html roster).
function groupByBox(chars, boxInfo, includeExtra = false) {
  const map = {};
  for (const c of chars) {
    if (!map[c.box]) map[c.box] = [];
    map[c.box].push(c);
    if (!includeExtra) continue;
    for (const box of c.extraBoxes || []) {
      if (!map[box]) map[box] = [];
      map[box].push(c);
    }
  }
  if (!boxInfo) return map;
  const sorted = {};
  for (const box of Object.keys(map).sort((a, b) =>
    (boxInfo[a]?.order ?? 999) - (boxInfo[b]?.order ?? 999) || a.localeCompare(b))) {
    sorted[box] = map[box];
  }
  return sorted;
}

// A villain menu's options, grouped by box (in the boxes' order) or by pace
// (green, yellow, orange, red, then gray: those without one; by name in each).
const MENU_PACES = [['green', '🟢', 'Green'], ['yellow', '🟡', 'Yellow'], ['orange', '🟠', 'Orange'], ['red', '🔴', 'Red']];
function charSelectHTML(chars, selected = '', boxInfo, order = 'box') {
  const groups = order === 'pace'
    ? [...MENU_PACES.map(([id, dot, name]) => [`${dot} ${t(name)}`, chars.filter(c => c.pace === id)]),
       [`⚪ ${t('Gray')}`, chars.filter(c => !MENU_PACES.some(([id]) => id === c.pace))]]
        .map(([label, cs]) => [label, cs.slice().sort((a, b) => villainName(a.name).localeCompare(villainName(b.name), LOCALE))])
    : Object.entries(groupByBox(chars, boxInfo));
  let html = `<option value="">${t('Pick villain')}</option>`;
  for (const [label, cs] of groups) {
    if (!cs.length) continue;
    html += `<optgroup label="${_esc(label)}">`;
    for (const c of cs) {
      html += `<option value="${c.name}"${c.name === selected ? ' selected' : ''}>${_esc(villainName(c.name))}</option>`;
    }
    html += '</optgroup>';
  }
  return html;
}

// The villain menus' order of one place (New Game, Edit draw): 'box' or
// 'pace', remembered on this browser; menuOrderSegHTML draws its Box | Pace
// switch, fn(order) the page's handler.
const menuOrder = place => { try { return localStorage.getItem(`divilytics_menu_order_${place}`) === 'pace' ? 'pace' : 'box'; } catch (_) { return 'box'; } };
function setMenuOrder(place, order) { try { localStorage.setItem(`divilytics_menu_order_${place}`, order); } catch (_) {} }
function menuOrderSegHTML(place, fn) {
  const on = menuOrder(place);
  return `<div class="menu-order"><span class="menu-order-label">${t('Menus:')}</span><div class="seg seg-sm">${[['box', 'Box'], ['pace', 'Pace']].map(([id, name]) =>
    `<button class="seg-btn${on === id ? ' on' : ''}" type="button" onclick="${fn}('${id}')">${t(name)}</button>`).join('')}</div></div>`;
}

// Shared pill-grid builder. Pass `activeClass` to control which CSS class
// represents membership in `set` ("on" for filter selection, "excluded" for
// the new-game character filter). The `onToggle(name, nowActive)` callback
// fires after the set + DOM are updated.
//
// `includeExtra` (see groupByBox) lists a reprinted character under every box
// it appears in, one pill per box. Those pills toggle INDEPENDENTLY, not in
// sync: turning the character off in one box (or via that box's header)
// shouldn't pull it out of a box you're still including it from (e.g. owning
// both "Wicked to the Core" and "Darkness Brewing" should let you drop
// Darkness Brewing from today's pool without also losing Evil Queen, since
// she's still available via the other box). `set` only gains the name once
// every one of its pills is off, and loses it again the moment any single
// copy is switched back on.
function buildCharPillGrid(container, chars, set, { activeClass = 'on', onToggle, boxInfo, includeExtra = false } = {}) {
  const byBox = groupByBox(chars, boxInfo, includeExtra);
  container.innerHTML = '';

  // The pill's own class is the source of truth for "is this active": some
  // callers (new-game) reassign their backing set on every recompute, so a
  // captured set reference can go stale, the DOM class never does. We still
  // mutate `set` and fire `onToggle` so the caller's real state stays in sync.
  const pillsByName = new Map();   // name -> every pill button rendered for it (1, or more if reprinted)
  const isActive = btn => btn.classList.contains(activeClass);
  const applyPill = (btn, active) => {
    btn.classList.toggle(activeClass, active);
    const name  = btn.dataset.name;
    const pills = pillsByName.get(name);
    const allOn = pills.every(isActive);
    const wasIn = set.has(name);
    if (allOn === wasIn) return;
    if (allOn) set.add(name); else set.delete(name);
    onToggle?.(name, allOn);
  };

  for (const [box, cs] of Object.entries(byBox)) {
    const group = document.createElement('div');
    group.className = 'box-group';
    group.innerHTML = `<button type="button" class="box-name" title="${_esc(t('Toggle all {box} villains', { box }))}">${_esc(box)}</button><div class="box-pills"></div>`;
    container.appendChild(group);
    const pillsEl = group.querySelector('.box-pills');

    const boxBtns = [];
    for (const c of cs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'char-pill' + (set.has(c.name) ? ` ${activeClass}` : '');
      btn.innerHTML = charImgHTML(c.name) + villainNameInline(c.name);
      btn.dataset.name = c.name;
      btn.dataset.box  = box;   // which box THIS pill represents, for per-box ownership checks (pace-filter.js)
      btn.onclick = () => applyPill(btn, !isActive(btn));
      if (!pillsByName.has(c.name)) pillsByName.set(c.name, []);
      pillsByName.get(c.name).push(btn);
      boxBtns.push(btn);
      pillsEl.appendChild(btn);
    }

    // Box header toggles every character in this box at once: if all are
    // already active, clear them; otherwise activate them all. Only touches
    // this box's own pills; a reprinted character's pill in another box
    // (and the pool membership rule above) decides independently.
    group.querySelector('.box-name').onclick = () => {
      const allOn = boxBtns.every(isActive);
      boxBtns.forEach(btn => applyPill(btn, !allOn));
    };
  }
}

function buildExcludeGrid(container, chars, excludedSet, onChange, boxInfo) {
  buildCharPillGrid(container, chars, excludedSet, { activeClass: 'excluded', onToggle: onChange, boxInfo, includeExtra: true });
}

// ── FORMATTING ────────────────────────────────────────────────────────────────

// A game can have no date (historical imports): show that instead of 1970.
function fmtDateTime(iso) {
  if (!iso) return t('Date unknown');
  const d = new Date(iso);
  return (
    d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }) +
    ', ' +
    d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })
  );
}

// A game whose day is known but not its time (games.time_unknown: New Game's
// Unknown time, an upload's YYYY-MM-DD, the date-only imports): its played_at is
// that day at 00:00 UTC, so the date is shown alone and read in UTC (local
// time would move it to the day before west of UTC). The source too, for a
// query that doesn't fetch the column.
const DATE_ONLY_SOURCES = new Set(['villainous-italia', 'competitive-1v1', 'wicked-league']);
function isDateOnly(g) { return !!g && (g.time_unknown === true || DATE_ONLY_SOURCES.has(g.source)); }

// ── A GAME'S DATE FIELD ──────────────────────────────────────────────────────
// New Game's and Edit details' Date & time: one field, and a link beside its
// label that steps through three: the date and time (the current ones to start)
// → Unknown time (the day alone: the same field as a date) → Unknown date (empty) →
// Today (the current date and time again). dateFieldValue reads it for saving.
function _localDateTimeValue(d = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
// 'full' (date and time), 'day' (the day alone) or 'none'.
function dateFieldMode(el) { return !el.value ? 'none' : el.type === 'date' ? 'day' : 'full'; }
// The field set to a mode; value: its 'YYYY-MM-DDTHH:MM' (full) or 'YYYY-MM-DD' (day).
// No date: the field empty and off (gray, not tappable), until a date is set.
// Date fields show no calendar icon (style.css): a click on one opens the
// system picker instead.
document.addEventListener('click', e => {
  const el = e.target;
  if (!(el instanceof HTMLInputElement) || !['date', 'datetime-local'].includes(el.type) || el.disabled) return;
  try { el.showPicker(); } catch (_) {}
});

function setDateField(el, mode, value = '') {
  el.type  = mode === 'day' ? 'date' : 'datetime-local';
  el.value = mode === 'none' ? '' : value;
  el.disabled = mode === 'none';
}
function setDateFieldNow(el) { setDateField(el, 'full', _localDateTimeValue()); }
// The link's next step, then its label (the step after that).
function cycleDateField(el) {
  const mode = dateFieldMode(el);
  if (mode === 'full')     setDateField(el, 'day', el.value.slice(0, 10));
  else if (mode === 'day') setDateField(el, 'none');
  else                     setDateFieldNow(el);
}
function dateFieldLinkLabel(el) {
  return { full: t('Unknown time'), day: t('Unknown date'), none: t('Set date') }[dateFieldMode(el)];   // Set date: today, now, to change
}
// New Game's switch: Set date ('full': the date and time), No time ('day':
// the day alone) or No date ('none'). Switching keeps what it can: the day
// (at the current time), or today when there was no date.
function setDateFieldMode(el, mode) {
  const cur = dateFieldMode(el), now = _localDateTimeValue();
  if (mode === cur) return;
  if (mode === 'none') setDateField(el, 'none');
  else if (mode === 'day') setDateField(el, 'day', (el.value || now).slice(0, 10));
  else setDateField(el, 'full', cur === 'day' ? `${el.value}T${now.slice(11)}` : now);
}
// A saved game's date into the field.
function fillDateField(el, g) {
  if (!g?.played_at) setDateField(el, 'none');
  else if (isDateOnly(g)) setDateField(el, 'day', g.played_at.slice(0, 10));
  else setDateField(el, 'full', _localDateTimeValue(new Date(g.played_at)));
}
// The browser's time zone (Europe/Rome), saved with a dated game
// (games.time_zone) so Charts reads it at the local time where it was played;
// null when the browser doesn't say.
function browserTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (_) { return null; }
}

// What to save: { played_at, time_unknown, time_zone }, or { error } for a date
// in the future. A day alone is that day at 00:00 UTC.
function dateFieldValue(el) {
  const mode = dateFieldMode(el);
  if (mode === 'none') return { played_at: null, time_unknown: false, time_zone: null };
  if (mode === 'day') {
    if (el.value > _localDateTimeValue().slice(0, 10)) return { error: t('Date cannot be in the future.') };
    return { played_at: `${el.value}T00:00:00.000Z`, time_unknown: true, time_zone: browserTimeZone() };
  }
  const d = new Date(el.value);
  if (d > new Date()) return { error: t('Date cannot be in the future.') };
  return { played_at: d.toISOString(), time_unknown: false, time_zone: browserTimeZone() };
}

// A game's date as cards show it: date and time, the date alone for sources
// without times, or "Date unknown".
function fmtGameDate(g) {
  if (!g.played_at) return t('Date unknown');
  if (isDateOnly(g)) {
    return new Date(g.played_at).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  return fmtDateTime(g.played_at);
}

function fmtDuration(min) {
  if (!min) return null;
  if (min < 60) return min + 'm';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

// A calendar day ('2026-10-07') in words: "October 7, 2026" / "7 ottobre 2026".
function fmtDayLong(day) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
}

function fmtDateShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function avg(arr) {
  const valid = arr.filter(x => x != null);
  if (!valid.length) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

// ── DOM HELPERS ───────────────────────────────────────────────────────────────

function _resolveEl(target) {
  return typeof target === 'string' ? document.getElementById(target) : target;
}

// Toggle the .hidden utility class. Call as setVisible(id, true|false).
function setVisible(target, visible) {
  const el = _resolveEl(target);
  if (!el) return;
  el.classList.toggle('hidden', !visible);
}

// Show an error banner (.err element), everywhere the same way: the shake
// animation always re-plays so repeated submits with the same error are still
// noticeable, and a banner out of sight (off screen, under the top bar, or
// scrolled away inside a pop-up) is scrolled into view; one already in view
// stays put.
function showError(target, msg) {
  const el = _resolveEl(target);
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  // Restart the animation by toggling the trigger class through one reflow.
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
  // A jump, not a smooth scroll: the banner appearing shifts the page, and the
  // browser's scroll anchoring can stop a smooth scroll halfway.
  if (!_isInView(el)) el.scrollIntoView({ block: 'center' });
  _clearOnEdit(el);
}

// A banner goes at the next edit around it (typing, a pick, a tap on a
// control in its pop-up, form or section), so a mistake fixed doesn't keep its
// message. Caught before the control's own handler: a Save that fails again
// shows the error again.
function _clearOnEdit(el) {
  if (el._offEdit) return;
  const scope = el.closest('.sheet') || el.parentElement;
  if (!scope) return;
  const evs = ['input', 'change', 'click'];
  const clear = e => {
    if (e.type === 'click' && !e.target.closest('button, select, input, label, a, [onclick]')) return;
    clearError(el);
  };
  el._offEdit = () => { evs.forEach(ev => scope.removeEventListener(ev, clear, true)); el._offEdit = null; };
  // Armed after the tap that showed it has finished.
  setTimeout(() => { if (el._offEdit) evs.forEach(ev => scope.addEventListener(ev, clear, true)); });
}

// Whole in sight: inside the window below the sticky top bar, and inside every
// scrolling box around it (a pop-up's body).
function _isInView(el) {
  const r = el.getBoundingClientRect();
  let top = Math.max(0, document.querySelector('nav')?.getBoundingClientRect().bottom || 0);
  let bottom = window.innerHeight;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (!/(auto|scroll)/.test(getComputedStyle(p).overflowY)) continue;
    const pr = p.getBoundingClientRect();
    top = Math.max(top, pr.top);
    bottom = Math.min(bottom, pr.bottom);
  }
  return r.top >= top && r.bottom <= bottom;
}

function clearError(target) {
  const el = _resolveEl(target);
  el?.classList.remove('show');
  el?._offEdit?.();
}

// An empty page, or one that went wrong: the card with an icon, a title, a line
// of text and an optional action (a button's HTML). One icon per meaning,
// everywhere: ⚔️ no games yet, 🔍 nothing found, 👤 players and nicknames,
// 🔑 sign in, ⚠️ something went wrong. Title and text come translated, and
// escaped where they hold what someone typed.
function emptyStateHTML(icon, title, text = '', action = '') {
  return `<div class="empty"><div class="empty-icon">${icon}</div><h3>${title}</h3>${text ? `<p>${text}</p>` : ''}${action}</div>`;
}

// What couldn't load: ⚠️, its title and to try again. The error itself goes to
// the console (it means nothing to players).
function loadErrorHTML(title, error) {
  if (error) console.warn(title, error);
  return emptyStateHTML('⚠️', title, t('Try reloading the page.'));
}

// ── OVERLAYS ──────────────────────────────────────────────────────────────────

// ── SEPARATED ROWS ────────────────────────────────────────────────────────────

// Lays `items` out in `host` as lines of "a | b | c", never letting a "|" end or
// start a line: if they don't all fit in `maxW` (default: the host's width),
// the list is halved, recursively, until each part fits on its own line.
// Items are HTML strings or elements; elements are moved, not copied, so their
// event listeners survive. Returns false (markup untouched) when the host has
// no width yet, e.g. while hidden. Used by the New Game legend and the game
// cards' details line.
function layoutSeparatedRows(host, items, maxW = host.getBoundingClientRect().width) {
  if (!maxW || !items.length) return false;
  const html = it => typeof it === 'string' ? it : it.outerHTML;
  // Measure inside the host itself (out of the flow), with the same markup as a
  // real row, so the font, emoji and spacing are exactly the ones shown: a probe
  // elsewhere in the page can come out narrower on some browsers (Safari), and
  // the browser then wraps the "fitting" row by itself, unevenly (3 + 1).
  const meas = document.createElement('span');
  meas.className = 'sep-row';
  meas.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;left:0;top:0;';
  host.appendChild(meas);
  const rowHTML = arr => arr.map(it => `<span class="sep-item">${html(it)}</span>`).join('<span class="sep-sep"> | </span>');
  // Sub-pixel widths, with 1px to spare: rounded ones can call a row that's a
  // fraction too wide a fit.
  const fits = arr => { meas.innerHTML = rowHTML(arr); return meas.getBoundingClientRect().width + 1 <= maxW; };
  const split = arr => {
    if (arr.length <= 1 || fits(arr)) return [arr];
    const mid = Math.ceil(arr.length / 2);
    return [...split(arr.slice(0, mid)), ...split(arr.slice(mid))];
  };
  const rows = split(items);
  meas.remove();

  host.textContent = '';
  for (const r of rows) {
    const row = document.createElement('span');
    row.className = 'sep-row';
    r.forEach((it, i) => {
      if (i) row.insertAdjacentHTML('beforeend', '<span class="sep-sep"> | </span>');
      const item = document.createElement('span');
      item.className = 'sep-item';
      if (typeof it === 'string') item.innerHTML = it; else item.appendChild(it);
      row.appendChild(item);
    });
    host.appendChild(row);
  }
  return true;
}

// ── BACK LINKS ────────────────────────────────────────────────────────────────
// A page's ← link names where it goes. Back to the page you came from when
// that page lists this one (`from`: its file names; null, any page of ours),
// with the browser's back, so its scroll and filters come back; otherwise up
// to the page's `parent` ({ href, label }): opened from a QR code, another
// site, or a page of its own (a villain's guide), never round in a loop.

// The name a page of ours goes by in a back link; null for one with none (a form).
function _pageName(url) {
  const p = url.searchParams;
  switch (url.pathname.split('/').pop() || 'index.html') {
    case 'index.html':       return t('Home');
    case 'new-game.html':    return t('New Game');
    case 'game-log.html':    return t('Game Log');
    case 'leaderboard.html': return t('Leaderboard');
    case 'charts.html':      return t('Charts');
    case 'villains.html':    return p.get('vil') ? villainName(p.get('vil')) : t('Villains');
    case 'players.html':     return p.get('nick') || getCurrentProfile()?.nickname || t('Player');
    case 'claim.html':       return t('Game');
    case 'faq.html':         return 'F.A.Q.';
    case 'tournaments.html': return p.get('t') ? t('Tournament') : p.has('new') ? null : t('Tournaments');
    default:                 return null;
  }
}

// Where the link goes: { href, label, back } (back: the browser's back).
function backLinkTarget({ parent, from = null }) {
  let ref = null;
  try { if (document.referrer) ref = new URL(document.referrer); } catch (_) {}
  const dir  = u => u.pathname.replace(/[^/]*$/, '');   // the release and the beta apart
  const file = u => u.pathname.split('/').pop() || 'index.html';
  if (ref && ref.origin === location.origin && dir(ref) === dir(location) && history.length > 1
      && (file(ref) !== file(location) || ref.search !== location.search)) {
    // The parent itself (the same query): its own name.
    const up = new URL(parent.href, location.href);
    if (file(ref) === file(up) && ref.search === up.search) return { href: ref.href, label: parent.label, back: true };
    const name = !from || from.includes(file(ref)) ? _pageName(ref) : null;
    if (name) return { href: ref.href, label: name, back: true };
  }
  return { href: parent.href, label: parent.label, back: false };
}

// Points a page's ← link (an element, or its id) where it goes, and shows it.
function setBackLink(target, opts) {
  const el = _resolveEl(target);
  if (!el) return;
  const { href, label, back } = backLinkTarget(opts);
  el.href = href;
  el.textContent = `← ${label}`;
  el.onclick = back ? e => { e.preventDefault(); history.back(); } : null;
  setVisible(el, true);
}

// The same link as HTML, for a page drawn as a string (the F.A.Q.).
function backLinkHTML(opts) {
  const { href, label, back } = backLinkTarget(opts);
  return `<a class="back-link" href="${_esc(href)}"${back ? ' onclick="history.back(); return false;"' : ''}>← ${_esc(label)}</a>`;
}

// ── BUTTON LINES ──────────────────────────────────────────────────────────────
// A row of buttons sharing its width (New Game's Random order + Draw and
// Discard + Start + Save, a tournament game's Discard + Pause + Save) is either
// all on one line or all on two: when any label doesn't fit on one line, every
// button in the row breaks its label in two, at the space nearest the middle.
// Re-run on resize (screen or Text size) and whenever a label changes
// (_setBtnLabel).
let _lineRows = [];

function _splitLabel(label) {
  const words = label.split(' ');
  if (words.length < 2) return _esc(label);
  let best = 1, bestLen = Infinity;
  for (let i = 1; i < words.length; i++) {
    const len = Math.max(words.slice(0, i).join(' ').length, words.slice(i).join(' ').length);
    if (len < bestLen) { best = i; bestLen = len; }
  }
  return `${_esc(words.slice(0, best).join(' '))}<br>${_esc(words.slice(best).join(' '))}`;
}

// The label a button shows: the one we last wrote, unless other code has since
// set its text directly (e.g. Start game → Resume game).
function _btnLabel(b) {
  return b.innerHTML === b.dataset.html ? b.dataset.label : b.textContent.trim();
}

function _setBtnLabel(b, label) {
  if (_btnLabel(b) === label) return;
  b.textContent = label;
  _balanceButtonLines();
}

function _balanceButtonLines() {
  // Not before DOMContentLoaded: the static labels are only translated then
  // (applyI18n), and splitting them first would hide them from the dictionary.
  if (document.readyState === 'loading') return;
  for (const sel of _lineRows) {
    const row = document.querySelector(sel);
    if (!row || !row.offsetParent) continue;   // hidden (live game): next time
    const btns = [...row.querySelectorAll('.btn')].filter(b => b.offsetParent);
    const labels = btns.map(_btnLabel);
    btns.forEach((b, i) => { b.textContent = labels[i]; });
    const two = btns.some(b => b.scrollWidth > b.clientWidth + 1);
    btns.forEach((b, i) => {
      if (two) b.innerHTML = _splitLabel(labels[i]);
      b.dataset.label = labels[i];
      b.dataset.html  = b.innerHTML;
    });
  }
}

function _initButtonLines(rows) {
  _lineRows = rows;
  const run = () => _balanceButtonLines();
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(run);
    rows.forEach(sel => { const el = document.querySelector(sel); if (el) ro.observe(el); });
  }
  window.addEventListener('resize', run);   // the Text size setting fires one too
  document.fonts?.ready.then(run);
  run();
}

// ── DRAG TO CLOSE ─────────────────────────────────────────────────────────────
// Every bottom sheet can be dragged down by its handle or header: let go far
// enough down (or flick it) and it closes the same way its × does, running that
// sheet's own close logic. A sheet with no × (the required "Choose your
// nickname") snaps back, unless its overlay provides `_dragClose()` returning
// true once it has closed.
const SHEET_DRAG_CLOSE_PX = 90;    // or a third of the sheet, whichever is smaller
const SHEET_FLICK_PX_MS   = 0.6;   // a fast downward flick closes too

function _closeSheetByDrag(overlay) {
  const x = overlay.querySelector('.sheet-close');
  if (x) { x.click(); return true; }
  return typeof overlay._dragClose === 'function' && overlay._dragClose() === true;
}

document.addEventListener('pointerdown', e => {
  if (e.button > 0) return;
  const grip = e.target.closest('.sheet-handle, .sheet-header');
  if (!grip || e.target.closest('button, a, input, select, textarea')) return;
  const sheet   = grip.closest('.sheet');
  const overlay = sheet?.closest('.overlay');
  if (!overlay || !overlay.classList.contains('open') || overlay.classList.contains('no-drag')) return;

  const startY = e.clientY, startT = performance.now();
  let dy = 0, lastY = startY, lastT = startT, v = 0;
  sheet.style.transition = 'none';
  try { grip.setPointerCapture(e.pointerId); } catch (_) {}

  const move = ev => {
    dy = Math.max(0, ev.clientY - startY);
    const now = performance.now();
    if (now > lastT) v = (ev.clientY - lastY) / (now - lastT);
    lastY = ev.clientY; lastT = now;
    sheet.style.transform = `translateY(${dy}px)`;
  };
  const end = () => {
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', end);
    grip.removeEventListener('pointercancel', end);
    const far = dy > Math.min(SHEET_DRAG_CLOSE_PX, sheet.offsetHeight / 3);
    sheet.style.transition = 'transform 0.2s ease';
    if (dy > 0 && (far || v > SHEET_FLICK_PX_MS)) {
      sheet.style.transform = 'translateY(100%)';
      setTimeout(() => {
        const closed = _closeSheetByDrag(overlay);
        sheet.style.transition = '';
        sheet.style.transform = closed ? '' : 'translateY(0)';
      }, 180);
    } else {
      sheet.style.transform = 'translateY(0)';
      setTimeout(() => { sheet.style.transition = ''; sheet.style.transform = ''; }, 200);
    }
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
});

// Escape closes the topmost sheet the same way dragging it down does: see the
// keyboard section in shared.js, which handles every key.

function closeOverlay(id) {
  document.getElementById(id).classList.remove('open');
  // Another sheet may still be open underneath (a card opened from the guide).
  if (!document.querySelector('.overlay.open')) document.body.style.overflow = '';
}

function openOverlay(id) {
  document.getElementById(id).classList.add('open');
  document.body.style.overflow = 'hidden';
}

// The avatar zoom lightbox (showAvatarFromEl / showAvatarLightbox /
// closeAvatarLightbox) lives in avatar.js.

// A page's link to share (a QR code): from the site's root, never /beta/: a
// browser that joined the beta goes there by itself (lang.js), anyone else
// stays on the release.
function shareUrl(path) {
  return new URL(path, location.origin + '/').href;
}

function showQRModal(url, codeElId, overlayId) {
  document.getElementById('qrUrlText').textContent = url;
  const el = document.getElementById(codeElId);
  el.innerHTML = '';
  new QRCode(el, { text: url, width: 200, height: 200, colorDark: '#000000', colorLight: '#ffffff' });
  openOverlay(overlayId);
}

// A reusable bottom-sheet confirmation dialog, injected once per `id` and reused
// on later calls. Replaces the per-feature "inject overlay + wire the confirm
// button + manage its loading state" boilerplate (claim, release, delete game…).
//   title        – sheet heading
//   bodyHTML     – inner HTML for the sheet body (already escaped by the caller)
//   confirmLabel – confirm button text (default "Confirm")
//   danger       – style the confirm button as destructive (btn-danger)
//   onConfirm()  – sync/async; the sheet closes when it resolves. The button
//                  is disabled meanwhile, keeping its text; if onConfirm throws, the sheet stays
//                  open with the button reset so the user can retry.
function openConfirmSheet({ id, title, bodyHTML = '', confirmLabel = t('Confirm'), danger = false, onConfirm }) {
  let overlay = document.getElementById(id);
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.id = id;
    overlay.innerHTML = `
      <div class="sheet">
        <div class="sheet-handle"></div>
        <div class="sheet-header">
          <h3 class="confirm-sheet-title"></h3>
          <button class="sheet-close" type="button" aria-label="${t('Close')}">×</button>
        </div>
        <div class="sheet-body confirm-sheet-body"></div>
        <div class="sheet-footer sheet-footer-row">
          <button class="btn btn-ghost confirm-sheet-cancel" type="button">${t('Cancel')}</button>
          <button class="btn confirm-sheet-ok" type="button"></button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => closeOverlay(id);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    overlay.querySelector('.sheet-close').addEventListener('click', close);
    overlay.querySelector('.confirm-sheet-cancel').addEventListener('click', close);
  }

  overlay.querySelector('.confirm-sheet-title').textContent = title;
  overlay.querySelector('.confirm-sheet-body').innerHTML = bodyHTML;

  const okBtn = overlay.querySelector('.confirm-sheet-ok');
  okBtn.className = `btn confirm-sheet-ok ${danger ? 'btn-danger' : 'btn-primary'}`;
  okBtn.textContent = confirmLabel;
  okBtn.disabled = false;
  okBtn.onclick = async () => {
    okBtn.disabled = true;
    try {
      await onConfirm?.();
    } catch (_) {
      okBtn.disabled = false;
      return;
    }
    closeOverlay(id);
  };

  openOverlay(id);
}

// ── DRAG TO REORDER ───────────────────────────────────────────────────────────
// Rows reordered by their ⠿ handle (.drag-handle): the grabbed row follows the
// finger, the rows it passes slide out of its way, and on release it settles
// into its slot before onDrop(from, to) reorders the caller's data and redraws
// (same feel as dragging a sheet to close). New Game's play order, a
// tournament table's ranking. canStart(): true to drag, false to ignore the
// touch, 'block' to swallow it (rows busy).
function attachRowDrag(container, { rowSelector, canStart = () => true, onDrop }) {
  let src = null, rows = [], rects = [], si = 0, target = 0, startY = 0, gap = 4, dragH = 0;

  const offsetTo = idx => {
    let off = 0;
    if (idx > si) for (let i = si + 1; i <= idx; i++) off += rects[i].height + gap;
    if (idx < si) for (let i = idx; i < si; i++) off -= rects[i].height + gap;
    return off;
  };

  container.addEventListener('pointerdown', e => {
    const handle = e.target.closest('.drag-handle');
    if (!handle || src) return;
    const ok = canStart(e);
    if (ok === false) return;
    e.preventDefault();
    if (ok === 'block') return;
    src    = handle.closest(rowSelector);
    rows   = [...container.querySelectorAll(rowSelector)];
    rects  = rows.map(r => r.getBoundingClientRect());
    si     = target = rows.indexOf(src);
    gap    = rows.length > 1 ? rects[1].top - rects[0].bottom : 4;
    dragH  = rects[si].height + gap;
    startY = e.clientY;
    rows.forEach(r => { r.style.transition = r === src ? 'none' : 'transform 0.18s ease'; });
    src.classList.add('dragging');
    document.body.style.touchAction = 'none';
    try { container.setPointerCapture(e.pointerId); } catch (_) {}
  });

  container.addEventListener('pointermove', e => {
    if (!src) return;
    const minDy = rects[0].top - rects[si].top;
    const maxDy = rects[rects.length - 1].bottom - rects[si].bottom;
    const dy = Math.max(minDy, Math.min(maxDy, e.clientY - startY));
    src.style.transform = `translateY(${dy}px)`;
    const center = rects[si].top + rects[si].height / 2 + dy;
    target = si;
    for (let i = si + 1; i < rows.length; i++) if (center >= rects[i].top + rects[i].height / 2) target = i;
    for (let i = si - 1; i >= 0; i--)          if (center <= rects[i].top + rects[i].height / 2) target = i;
    rows.forEach((r, i) => {
      if (r === src) return;
      const shift = (i > si && i <= target) ? -dragH : (i < si && i >= target) ? dragH : 0;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  });

  function end() {
    if (!src) return;
    const moved = src;
    src = null;
    document.body.style.touchAction = '';
    moved.style.transition = 'transform 0.15s ease';
    moved.style.transform  = `translateY(${offsetTo(target)}px)`;
    setTimeout(() => {
      rows.forEach(r => { r.style.transition = ''; r.style.transform = ''; });
      moved.classList.remove('dragging');
      onDrop(si, target);
    }, 160);
  }
  container.addEventListener('pointerup',     end);
  container.addEventListener('pointercancel', end);
}

// ── FILTER HELPERS ────────────────────────────────────────────────────────────

function updateFilterPills(selector, value) {
  document.querySelectorAll(selector).forEach((btn, i) => {
    btn.classList.toggle('on', (i === 0 ? 'all' : i + 1) === value);
  });
}

// The active location-filter pill ("<loc> | Clear"), shared by the game log and
// the player profile. `onClear` is the global handler name the button calls.
function locationFilterPillHTML(loc, onClear) {
  return `<button class="pill on" type="button" onclick="${onClear}()">${_esc(loc)} | ${t('Clear')}</button>`;
}

// The stat table (renderStatTableHTML + statBoxesHTML + sort/rank/bar helpers)
// lives in stats-table.js. The search box (attachSearchBox + autocomplete)
// lives in search.js. The achievements system lives in achievements.js.

// ── QR URL COPY ───────────────────────────────────────────────────────────────

function copyQrUrl() {
  const url = document.getElementById('qrUrlText')?.textContent?.trim();
  if (!url) return;
  navigator.clipboard.writeText(url).then(() => {
    const btn = document.querySelector('.qr-url-row .pf-btn');
    if (!btn) return;
    const prev = btn.textContent;
    btn.textContent = '✓';
    btn.classList.add('copy-success');
    setTimeout(() => { btn.textContent = prev; btn.classList.remove('copy-success'); }, 1500);
  });
}

// The game card (buildGameCard / buildGameCardHTML) and the gameUserRole helper
// live in game-card.js.
