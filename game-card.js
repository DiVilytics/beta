// ── GAME CARD ─────────────────────────────────────────────────────────────────
// The shared game-card markup used by the game log and the player profile, plus
// the role helper that decides what a given user may do with a game. Depends on
// `fmtDuration` / `fmtDateTime` / `charImgHTML` (ui.js) and `_esc` (db.js).

// ── GAME RULES (beta: GAME_RULES_SPEC.md) ────────────────────────────────────
// How a game was set up: one of three presets, or not recorded (null: every
// game before them, and imports that don't say). games.rules / tournaments.rules:
//   { preset: 'wtia' }   The Worst Takes It All: leftmost location, power by seat
//   { preset: 'i2e' }    Introduction to Evil: portrait, 2 power each
//   { preset: 'competitive', location: 'portrait'|'leftmost', power: 0|2,
//     plus1: bool, mulligan: bool }   1 vs 1 only: the 2nd player's compensation
// The boxes' names stay in English in every language.
const GAME_RULES = {
  wtia:        { name: 'The Worst Takes It All', short: 'WTIA', hint: 'Start on the leftmost location. Power by seat: the 1st player 0, the 2nd +1, the 3rd and 4th +2, the 5th and 6th +3.' },
  i2e:         { name: 'Introduction to Evil',   short: 'I2E',  hint: 'Start on your villain\'s portrait. 2 power each.' },
  competitive: { name: 'Competitive (1 vs 1)',   short: 'Competitive', hint: 'For 2 players: choose where both start, their starting power, and what the 2nd player gets (+1 power, a mulligan).' },
};
const GAME_RULES_DEFAULT = { preset: 'wtia' };   // New Game's first choice
const GAME_RULES_COMPETITIVE = { preset: 'competitive', location: 'portrait', power: 0, plus1: true, mulligan: false };
const _rulesName = id => id === 'competitive' ? t(GAME_RULES[id].name) : GAME_RULES[id].name;   // boxes: as printed

// The rules in words: the preset's name, and Competitive's details.
function gameRulesText(r) {
  if (!r || !GAME_RULES[r.preset]) return t('Not recorded');
  if (r.preset !== 'competitive') return _rulesName(r.preset);
  const parts = [r.location === 'leftmost' ? t('leftmost location') : t('portrait'), t('{n} power each', { n: r.power })];
  const comp = [r.plus1 ? t('+1 power') : null, r.mulligan ? t('mulligan') : null].filter(Boolean);
  parts.push(comp.length ? t('2nd player: {what}', { what: comp.join(t(' and ')) }) : t('nothing for the 2nd player'));
  return `${_rulesName('competitive')}: ${parts.join(', ')}`;
}
// The rules, compact, each part's name in bold (as the tournament form's
// summary): "Rules: Competitive (1 vs 1) | Location: Portrait | Power: 0 | 2nd
// player: +1 power, mulligan". Parts, to join or to add to another summary.
function gameRulesSummaryParts(r) {
  const b = (label, value) => `<strong>${_esc(t(label))}:</strong> ${_esc(value)}`;
  const parts = [b('Rules', r && GAME_RULES[r.preset] ? _rulesName(r.preset) : t('Not recorded'))];
  if (r?.preset === 'competitive') {
    const comp = [r.plus1 ? t('+1 power') : null, r.mulligan ? t('mulligan') : null].filter(Boolean);
    parts.push(b('Location', r.location === 'leftmost' ? t('Leftmost') : t('Portrait')), b('Power', String(r.power)),
      b('2nd player', comp.length ? comp.join(', ') : t('nothing')));
  }
  return parts;
}
const gameRulesSummaryHTML = r => gameRulesSummaryParts(r).join(' | ');

// A card's or a page's tag: the short name, the whole rules on hover.
function gameRulesTagHTML(r) {
  if (!r || !GAME_RULES[r.preset]) return '';
  const short = r.preset === 'competitive' ? t(GAME_RULES.competitive.short) : GAME_RULES[r.preset].short;
  return `<span class="rules-tag" title="${_esc(gameRulesText(r))}">${_esc(short)}</span>`;
}

// The rules' field (New Game, Edit details, the tournament form): the preset's
// menu, its explanation, and Competitive's choices. r: the rules shown; two:
// 2 players (Competitive is offered only then); fn: the page's handlers,
// `${fn}Preset(id)` ('none': not recorded) and `${fn}Option(key, value)`.
function gameRulesFieldHTML(r, { two = true, fn, note = '' }) {
  const on = r?.preset ?? 'none';
  const opt = (id, label, dis) => `<option value="${id}"${on === id ? ' selected' : ''}${dis ? ' disabled' : ''}>${_esc(label)}</option>`;
  const seg = (key, opts) => `<div class="seg seg-sm">${opts.map(([v, label]) =>
    `<button class="seg-btn${r[key] === v ? ' on' : ''}" type="button" onclick='${fn}Option("${key}", ${JSON.stringify(v)})'>${_esc(label)}</button>`).join('')}</div>`;
  const check = (key, label) => `<label class="rules-check"><input type="checkbox"${r[key] ? ' checked' : ''} onchange="${fn}Option('${key}', this.checked)"> ${_esc(label)}</label>`;
  const hint = note || (r ? t(GAME_RULES[r.preset].hint) : t('The rules aren\'t saved with the game.'));
  return `
    <select class="rules-select" onchange="${fn}Preset(this.value)" aria-label="${_esc(t('Rules'))}">
      ${opt('wtia', GAME_RULES.wtia.name)}${opt('i2e', GAME_RULES.i2e.name)}
      ${opt('competitive', t(GAME_RULES.competitive.name) + (two ? '' : ` (${t('2 players')})`), !two && on !== 'competitive')}
      ${opt('none', t('Not recorded'))}
    </select>
    <p class="modal-hint rules-hint">${hint}</p>
    ${r?.preset === 'competitive' && two ? `
      <div class="rules-row"><span class="rules-lbl">${t('Starting location')}</span>${seg('location', [['portrait', t('Portrait')], ['leftmost', t('Leftmost')]])}</div>
      <div class="rules-row"><span class="rules-lbl">${t('Starting power')}</span>${seg('power', [[0, '0'], [2, '2']])}</div>
      <div class="rules-row"><span class="rules-lbl">${t('2nd player')}</span>${check('plus1', t('+1 power'))}${check('mulligan', t('Mulligan'))}</div>` : ''}`;
}
// The CSV's Rules column (games-csv.js, account.js): '' not recorded, 'wtia',
// 'i2e', or 'competitive' with its parts after ';' in any order: 'leftmost'
// (else portrait), '2' (else 0 power), '+1', 'mulligan'. Read: { rules } or
// undefined for a value it isn't; written as it reads back.
function gameRulesFromCsv(v) {
  const parts = String(v || '').toLowerCase().split(';').map(x => x.trim()).filter(Boolean);
  if (!parts.length) return { rules: null };
  const [preset, ...rest] = parts;
  if ((preset === 'wtia' || preset === 'i2e') && !rest.length) return { rules: { preset } };
  if (preset !== 'competitive') return undefined;
  const r = { preset, location: 'portrait', power: 0, plus1: false, mulligan: false };
  for (const x of rest) {
    if (x === 'leftmost' || x === 'portrait') r.location = x;
    else if (x === '0' || x === '2') r.power = Number(x);
    else if (x === '+1') r.plus1 = true;
    else if (x === 'mulligan') r.mulligan = true;
    else return undefined;
  }
  return { rules: r };
}
function gameRulesToCsv(r) {
  if (!r || !GAME_RULES[r.preset]) return '';
  if (r.preset !== 'competitive') return r.preset;
  return ['competitive', r.location, String(r.power), r.plus1 ? '+1' : null, r.mulligan ? 'mulligan' : null].filter(Boolean).join('; ');
}

// The rules after picking a preset: Competitive with its last details.
const gameRulesPick = (id, lastCompetitive = GAME_RULES_COMPETITIVE) =>
  id === 'none' ? null : id === 'competitive' ? { ...lastCompetitive } : { preset: id };

// Centralizes "what's this user's relationship to this game?" so callers
// don't re-derive the same booleans inline. Pass the current user object
// (typically `getCurrentUser()`); a missing user yields all-false.
// A tournament game (g.tournament, attachTournaments in db.js) is changed only
// from its tournament: being its creator (the organizer) gives nothing here.
function gameUserRole(g, gp, user) {
  if (!user) return { isCreator: false, isClaimant: false, isParticipant: false };
  const isCreator  = g.created_by === user.id && !g.tournament;
  const isClaimant = gp.some(p => p.user_id === user.id);
  return { isCreator, isClaimant, isParticipant: isCreator || isClaimant };
}

// Pure HTML builder for a game card. The result is meant to be injected into
// a `<div class="game-card">…</div>` host. Pass `locationClickable: true` to
// render the location as a button (the caller wires the click handler).
// `layout: 'rows'` lists the players one per row in play order (seat numbers
// when the order was recorded, crown at the row's end) instead of wrapping chips. The purple highlight
// always marks the signed-in player (`isSelf`), on every page. A solo game
// (solo.js) says Solo and its level where the others give the table size
// (just the level with `soloLabel: false`, in a list of solo games only), and
// its rounds out of the level's; its card is dashed.
// A seat with `pending` ({ name }: a pending player, PLAYERS_SPEC.md, shown
// only to who may see it) reads as pending: ⏳ and the name in gray italics.
// A game's rounds as its card and its page say them: "12 rounds"; a solo game
// out of its level's ("12/20 rounds") when won, "Game over" when lost (the
// Phantom's last round came and went), whatever its rounds.
function gameRoundsLabel(g, seats) {
  const level = g.variant === 'solo' ? soloLevelOf(g) : null;
  if (level && !(seats || []).some(p => p.is_winner)) return t('Game over');
  if (!g.num_turns) return null;
  return level ? t('{n}/{max} rounds', { n: g.num_turns, max: SOLO_LEVELS[level].turns }) : tn(g.num_turns, '{n} round', '{n} rounds');
}

// A Digital Villainous match (beta, PLAYERS_SPEC.md): its source, "vs AI"
// (seen only by its player: the database shows it to nobody else), and how
// it ended when not by the objective. Empty for every other game.
const GAME_END_REASONS = { concession: 'Conceded', time: 'Lost on time', disconnect: 'Disconnected' };
const AI_LEVELS = { easy: 'Easy', intermediate: 'Intermediate', experienced: 'Experienced', elite: 'Elite' };
function gameSourceTags(g) {
  if (g.source !== 'digital-villainous') return [];
  return [
    '<span class="dv-tag">Digital Villainous</span>',
    g.variant === 'ai' ? `<span class="rules-tag">${_esc(t('vs AI'))}</span>` : null,
    GAME_END_REASONS[g.end_reason] ? `<span class="rules-tag">${_esc(t(GAME_END_REASONS[g.end_reason]))}</span>` : null,
  ].filter(Boolean);
}
// An AI seat's line under its villain: AI, and its level when known.
const aiSeatLabel = p => [t('AI'), AI_LEVELS[p.ai_level] ? t(AI_LEVELS[p.ai_level]) : null].filter(Boolean).join(' · ');

function buildGameCardHTML(g, gp, { isSelf = () => false, actions = '', locationClickable = false, layout = 'chips', soloLabel = true } = {}) {
  const rows = layout === 'rows';
  if (rows) gp = gp.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  // Seat numbers only when the play order was recorded: every seat has its own
  // position. Imported games without it keep the column, empty, and so does a
  // solo game (one seat).
  const ordered = g.variant !== 'solo' && gp.every(p => p.position != null) && new Set(gp.map(p => p.position)).size === gp.length;
  const locationPart = g.location
    ? (locationClickable ? `<button class="card-loc-btn">${_esc(g.location)}</button>` : _esc(g.location))
    : null;
  const level = g.variant === 'solo' ? soloLevelOf(g) : null;
  const meta = [
    ...gameSourceTags(g),
    fmtDuration(g.duration_minutes),
    gameRoundsLabel(g, gp),
    locationPart,
    level ? (soloLabel ? t('Solo') : null) : `${gp.length}p`,
    level ? soloLevelTagHTML(level) : null,
    gameRulesTagHTML(g.rules) || null,
  ].filter(Boolean);
  // Rows layout: the details may wrap, so they go in as separate items that
  // layoutGameCardMeta() splits into lines without a "|" at either end.
  const metaHTML = rows
    ? `<span class="sep-row">${meta.map(m => `<span class="sep-item">${m}</span>`).join('<span class="sep-sep"> | </span>')}</span>`
    : meta.join(' | ');

  const chipsHTML = gp.map((p, i) => {
    const cls = `chip ${p.is_winner ? 'winner' : ''}${isSelf(p) ? ' self' : ''}`;
    const star = p.is_winner ? '<span class="win-star">👑</span>' : '';
    return `<div class="${cls}">
      ${rows ? `<span class="chip-seat">${ordered ? i + 1 : ''}</span>` : star}
      <a class="char-link chip-img" href="villains.html?vil=${encodeURIComponent(p.character)}">${charImgHTML(p.character)}</a>
      <div class="chip-body">
        <div class="chip-char"><a class="char-link" href="villains.html?vil=${encodeURIComponent(p.character)}">${villainNameHTML(p.character)}</a></div>
        ${p.is_ai ? `<div class="chip-nick chip-ai">${_esc(aiSeatLabel(p))}</div>`
          : p.nickname ? `<div class="chip-nick"><a class="nick-link" href="players.html?nick=${encodeURIComponent(p.nickname)}">${_esc(p.nickname)}</a></div>`
          : p.pending ? `<div class="chip-nick chip-pending" title="${_esc(t('Pending: not confirmed yet'))}">⏳ ${_esc(p.pending.name)}</div>` : ''}
      </div>
      ${rows ? star : ''}
    </div>`;
  }).join('');

  return `
    <div class="card-body">
      <div class="card-top${rows ? ' card-top-wrap' : ''}">
        <div class="card-date">${g.tournament ? _tournamentMarkHTML(g.tournament) : ''}${fmtGameDate(g)}</div>
        <div class="card-meta">${metaHTML}</div>
      </div>
      <div class="card-players${rows ? ' rows' : ''}">${chipsHTML}</div>
    </div>
    ${actions}`;
}

// 🏟️ before a tournament game's date, to its tournament.
function _tournamentMarkHTML(tour) {
  const title = [tour.name, t('Stage {n}', { n: tour.stage }), t('Table {n}', { n: tour.tableNo })].join(' | ');
  return `<a class="tn-mark" href="tournaments.html?t=${tour.id}" title="${_esc(title)}">🏟️</a>`;
}

// ── TOURNAMENT CARD ───────────────────────────────────────────────────────────
// A tournament in a list (tournaments.html, a player page): its name and
// status, then who organized it (or "Organizer" on the organizer's own page),
// its players, its date and, on a player page, their final place. A running
// one has the accent border. tour: a tournaments row with tournament_players(count).

// 1st, 2nd, 3rd… (1º, 2º… in Italian), and the top three's medals.
function fmtPlace(n) {
  if (LANG === 'it') return `${n}º`;
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  return `${n}${tail}`;
}
const TOURNAMENT_MEDALS = ['🥇', '🥈', '🥉'];

// The tournament's day, set by its organizer (the creation day before it had one).
function fmtTournamentDate(tour) {
  return tour.event_date ? fmtDayLong(tour.event_date) : fmtDateShort(tour.created_at);
}

function tournamentStatus(tour) {
  if (tour.finished_at)    return t('Finished');
  if (!tour.current_stage) return t('Not started');
  return tournamentStageName(tour, tour.current_stage);
}

// A stage's name: "Stage 2 of 3" (of the stage the stages ended at, once
// ended early; "Stage 2" while open), or "Final" for the final table (and a
// knockout's last stage).
function tournamentStageName(tour, stage) {
  if (tournamentIsLastTable(tour, stage)) return t('Final');
  const last = tournamentLastStage(tour);
  return last ? t('Stage {n} of {m}', { n: stage, m: last }) : t('Stage {n}', { n: stage });
}

// 'lobby' (not started), 'running' or 'finished'.
const tournamentState = tour => tour.finished_at ? 'finished' : tour.current_stage ? 'running' : 'lobby';

// The status as cards and the tournament's page show it: running with the
// live game's pulsing dot, finished with 🏁.
function tournamentStatusHTML(tour) {
  const state = tournamentState(tour);
  return `<span class="tn-status ${state}">${state === 'finished' ? '🏁 ' : ''}${tournamentStatus(tour)}</span>`;
}

// rank: a player page's final place in it (a medal for the top three).
// winners: a finished one's ([{ name, nick }]), under its details with 🥇, a
// claimed one linked to their profile. The card opens the tournament through
// its name's link stretched over it (.tn-card-link), so the winner's own link
// can sit on top.
function tournamentCardHTML(tour, { organizer = null, isOrganizer = false, rank = null, winners = null } = {}) {
  const n = tour.tournament_players?.[0]?.count ?? 0;
  const meta = [
    isOrganizer ? t('Organizer') : organizer ? _esc(organizer) : null,
    tn(n, '{n} player', '{n} players'),
    fmtTournamentDate(tour),
    rank ? (rank <= 3 ? TOURNAMENT_MEDALS[rank - 1] : fmtPlace(rank)) : null,
  ].filter(Boolean).join(' | ');
  const winner = w => w.nick
    ? `<a class="tn-card-winner-link" href="players.html?nick=${encodeURIComponent(w.nick)}">${_esc(w.name)}</a>` : _esc(w.name);
  return `
    <div class="game-card tn-card ${tournamentState(tour)}">
      <div class="card-body">
        <div class="card-top">
          <a class="card-date tn-card-link" href="tournaments.html?t=${tour.id}">${_esc(tour.name)}</a>
          <div class="card-meta">${tournamentStatusHTML(tour)}</div>
        </div>
        <div class="tn-card-meta">${meta}</div>
        ${winners?.length ? `<div class="tn-card-winner">${TOURNAMENT_MEDALS[0]} ${new Intl.ListFormat(LOCALE, { type: 'conjunction' }).format(winners.map(winner))}</div>` : ''}
      </div>
    </div>`;
}

// Wrap the HTML in a <div class="game-card"> and attach the optional
// location-click handler. Callers that just need HTML should call
// buildGameCardHTML directly.
function buildGameCard(g, gp, { isSelf, actions, onLocationClick, layout, soloLabel } = {}) {
  const card = document.createElement('div');
  card.className = g.variant === 'solo' ? 'game-card solo' : 'game-card';
  card.innerHTML = buildGameCardHTML(g, gp, {
    isSelf,
    actions,
    locationClickable: !!onLocationClick,
    layout,
    soloLabel,
  });
  if (onLocationClick && g.location) {
    card.querySelector('.card-loc-btn')?.addEventListener('click', e => {
      e.stopPropagation();
      onLocationClick(g.location);
    });
  }
  return card;
}

// ── GAME LIST HELPERS ───────────────────────────────────────────────────────
// Shared bits of the game-log / player-profile lists (the lists themselves
// paginate differently, server-side vs client-side, so only these are shared).

// A game's player rows in display order: by position, then id as a stable
// tiebreaker. Returns a new array (never mutates the input).
function sortGamePlayers(rows) {
  return [...rows].sort((a, b) => (a.position ?? 999) - (b.position ?? 999) || (a.id < b.id ? -1 : 1));
}

// Append a "Load more" button that disables itself on click, then runs onLoadMore.
function appendLoadMore(container, onLoadMore) {
  const btn = document.createElement('button');
  btn.className = 'btn-load-more';
  btn.textContent = t('Load more');
  btn.onclick = () => { btn.disabled = true; onLoadMore(); };
  container.appendChild(btn);
}

// Rows layout: split each card's details into lines that fit beside the date,
// a "|" never ending or starting a line (same logic as the New Game legend).
// Call after the cards are in the page; it re-runs by itself when the window
// width changes and once the web font has loaded.
let _cardMetaResize = null;
function layoutGameCardMeta(root = document) {
  if (!_cardMetaResize) {
    _cardMetaResize = true;
    let t = null;
    window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => layoutGameCardMeta(), 150); });
    // A first pass may measure the fallback font: redo it once the web font is in.
    document.fonts?.ready.then(() => layoutGameCardMeta());
  }
  for (const top of root.querySelectorAll('.card-top-wrap')) {
    const date = top.querySelector('.card-date');
    const meta = top.querySelector('.card-meta');
    if (!date || !meta) continue;
    const items = [...meta.querySelectorAll('.sep-item')].map(it => it.firstChild && it.childNodes.length === 1 && it.firstChild.nodeType === 1 ? it.firstChild : it.innerHTML);
    const gap = parseFloat(getComputedStyle(top).columnGap) || 8;
    layoutSeparatedRows(meta, items, top.clientWidth - date.offsetWidth - gap);
  }
}

