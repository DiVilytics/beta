// ── GAMES CSV ────────────────────────────────────────────────────────────────
// The account page's games file, both ways: Download my data writes it
// (account.js) and Upload games reads it back. One row per player per game,
// these columns in this order (GAMES_CSV_HEADER), values in English whatever
// the page's language. An upload is checked whole before anything is written:
// one wrong row and nothing goes in. Then a summary, and only on Upload are the
// games added, recorded by you (created_by), with source 'upload' and their
// file (uploads, games.upload_id): Your uploads on the account page lists the
// files, and deleting one takes its games with it.
//   Game ID   groups a game's rows; any label for a new game (1, 2, 3...). One
//             already in DiVilytics (its id, from a download) is skipped.
//   Date      YYYY-MM-DD HH:MM, YYYY-MM-DD (the day without a time:
//             time_unknown) or empty (no date); not in the future.
//   Time zone where it was played (Europe/Rome): the time is on its clock and
//             it's saved with the game; empty: no time zone saved (the time
//             read on this browser's clock), so Day and hour leaves it out.
//   Player    your nickname on your villain (claims it), empty, or (the beta)
//             another DiVilytics player's nickname (case aside): a pending
//             player of the upload, one per player across its games, invited
//             on upload, not shown until they accept (PLAYERS_SPEC.md). A name
//             that isn't a nickname stops the file (they're listed).
//   Seat      the play order, 1 to the players, or empty on every row.
//   Winner    yes / no, one yes (Solo: yes is won, no is lost).
//   Solo      yes / no; a solo game is one row, yours, with its Solo Difficulty.
//   Solo Difficulty  Easy / Medium / Hard, solo only.
//   Rules     (the beta) how it was set up: wtia, i2e, or competitive; leftmost;
//             2; +1; mulligan (2 players); empty: not recorded (game-card.js).
// Depends on db.js, ui.js (overlays), solo.js (SOLO_LEVELS) and shared.js
// (the signed-in user and profile).

const GAMES_CSV_HEADER = ['Game ID', 'Date', 'Time zone', 'Location', 'Duration (min)', 'Rounds', 'Player', 'Villain', 'Seat', 'Winner', 'Solo', 'Solo Difficulty', ...(IS_BETA ? ['Rules'] : [])];   // Rules: the beta's game rules
const GAMES_CSV_MAX_GAMES = 2000;   // per file: larger files go in parts
const GAMES_CSV_LEVELS    = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };   // a solo game's level, as written

// A CSV field, quoted when it has to be.
function csvField(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Rows of fields from CSV text: quoted fields (commas, quotes, line breaks
// inside), \r\n or \n, a leading BOM (spreadsheets add one). Each row keeps the
// line it starts on, for the error messages.
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false, line = 1, rowLine = 1;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else { if (c === '\n') line++; field += c; }
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push({ line: rowLine, cells: row });
      row = []; field = ''; line++; rowLine = line;
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push({ line: rowLine, cells: row }); }
  return rows.filter(r => r.cells.some(c => c.trim() !== ''));   // blank lines
}

// A time zone's name as the browser knows it (europe/rome → Europe/Rome), or
// null for one it doesn't.
function csvTimeZone(z) {
  try { return new Intl.DateTimeFormat('en-US', { timeZone: z }).resolvedOptions().timeZone; } catch (_) { return null; }
}
// A moment's YYYY-MM-DD HH:MM on the clock of zone z (null: this browser's).
function csvDateTimeIn(iso, z) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: z || undefined, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${String(Number(p.hour) % 24).padStart(2, '0')}:${p.minute}`;
}
// The moment that reads y-m-d h:mi on the clock of zone z (null: this
// browser's): from the UTC reading, less the zone's offset then (twice, for a
// daylight saving change in between).
function _csvZoned(y, mo, d, h, mi, z) {
  if (!z) return new Date(y, mo - 1, d, h, mi);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  const offset = ts => { const [a, b] = csvDateTimeIn(new Date(ts).toISOString(), z).split(' '); return Date.parse(`${a}T${b}:00Z`) - ts; };
  let ts = want - offset(want);
  ts = want - offset(ts);
  return new Date(ts);
}

// "YYYY-MM-DD HH:MM" (or with a T) on the clock of zone z (null: this
// browser's), as New Game; "YYYY-MM-DD" the day alone, as New Game's Unknown
// time (00:00 UTC, time_unknown); '' no date. Returns { played_at,
// time_unknown, future }, or undefined when it isn't a date (in that zone:
// the hour skipped when daylight saving starts isn't).
function _csvParseDate(s, z = null) {
  if (!s) return { played_at: null, time_unknown: false, future: false };
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/);
  if (!m) return undefined;
  const [y, mo, d, h, mi] = m.slice(1).map(x => x === undefined ? undefined : Number(x));
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) return undefined;
  if (h === undefined) return { played_at: day.toISOString(), time_unknown: true, future: s > _localDateTimeValue().slice(0, 10) };
  const dt = _csvZoned(y, mo, d, h, mi, z);
  if (csvDateTimeIn(dt.toISOString(), z) !== `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`) return undefined;
  return { played_at: dt.toISOString(), time_unknown: false, future: dt > new Date() };
}

// Checks a whole file. Returns { errors: [line, message][], games (to add),
// skipped (already in DiVilytics), seats, mine (games with your villain) }.
async function checkGamesCsv(text) {
  const errors = [];
  const err = (line, msg) => errors.push([line, msg]);
  const rows = parseCsv(text);
  const head = (rows.shift()?.cells || []).map(c => c.trim());
  if (head.join('|') !== GAMES_CSV_HEADER.join('|')) {
    err(1, t('The first row must be exactly: {header}', { header: GAMES_CSV_HEADER.join(', ') }));
    return { errors };
  }

  const profile = getCurrentProfile();
  const nick    = (profile?.nickname || '').toLowerCase();
  const names   = new Set((await loadCharacters()).map(c => c.name));
  const col     = Object.fromEntries(GAMES_CSV_HEADER.map((h, i) => [h, i]));
  const yesNo   = v => ({ yes: true, no: false })[v.toLowerCase()];

  // A game's rows, in file order.
  const byId = new Map();
  for (const r of rows) {
    if (r.cells.length !== GAMES_CSV_HEADER.length) { err(r.line, t('Expected {n} columns, found {m}.', { n: GAMES_CSV_HEADER.length, m: r.cells.length })); continue; }
    const v = Object.fromEntries(GAMES_CSV_HEADER.map(h => [h, r.cells[col[h]].trim()]));
    if (!v['Game ID']) { err(r.line, t('Game ID is empty.')); continue; }
    if (!byId.has(v['Game ID'])) byId.set(v['Game ID'], []);
    byId.get(v['Game ID']).push({ line: r.line, v });
  }
  if (byId.size > GAMES_CSV_MAX_GAMES) err(2, t('At most {n} games per file: split it in parts.', { n: GAMES_CSV_MAX_GAMES }));

  // Game IDs already in DiVilytics: those games are skipped.
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const asIds = [...byId.keys()].filter(id => uuid.test(id));
  const existing = new Set(asIds.length
    ? (await _fetchInChunks(asIds, chunk => db.from('games').select('id').in('id', chunk))).map(g => g.id.toLowerCase())
    : []);

  const games = [], skipped = [];
  let seats = 0, mine = 0;
  for (const [id, rs] of byId) {
    if (existing.has(id.toLowerCase())) { skipped.push(id); continue; }
    const first = rs[0], at = first.line;
    const sameGame = ['Date', 'Time zone', 'Location', 'Duration (min)', 'Rounds', 'Solo', 'Solo Difficulty', ...(IS_BETA ? ['Rules'] : [])];
    const differ = sameGame.find(h => rs.some(r => r.v[h] !== first.v[h]));
    if (differ) { err(at, t('Game {id}: its rows have different values in {column}.', { id, column: differ })); continue; }

    const g = first.v;
    const zone = g['Time zone'] ? csvTimeZone(g['Time zone']) : null;
    if (g['Time zone'] && !zone) err(at, t('Game {id}: {value} is not a time zone (like Europe/Rome).', { id, value: g['Time zone'] }));
    const when = _csvParseDate(g.Date, zone);
    if (when === undefined) err(at, t('Game {id}: {value} is not a date (YYYY-MM-DD HH:MM or YYYY-MM-DD).', { id, value: g.Date }));
    else if (when.future) err(at, t('Game {id}: the date is in the future.', { id }));
    const whole = (h, max = Infinity) => {
      if (!g[h]) return null;
      const n = Number(g[h]);
      if (!Number.isInteger(n) || n < 1 || n > max) {
        err(at, max < Infinity ? t('Game {id}: {column} must be a whole number from 1 to {max} (a solo game on {level}).', { id, column: h, max, level: GAMES_CSV_LEVELS[level] })
                               : t('Game {id}: {column} must be a whole number from 1.', { id, column: h }));
        return null;
      }
      return n;
    };
    const solo = yesNo(g.Solo);
    if (solo === undefined) { err(at, t('Game {id}: Solo must be yes or no.', { id })); continue; }
    const level = Object.keys(GAMES_CSV_LEVELS).find(k => GAMES_CSV_LEVELS[k].toLowerCase() === g['Solo Difficulty'].toLowerCase());
    if (solo && !level) err(at, t('Game {id}: a solo game needs its Solo Difficulty: Easy, Medium or Hard.', { id }));
    if (!solo && g['Solo Difficulty']) err(at, t('Game {id}: only a solo game has a Solo Difficulty.', { id }));
    const dur   = whole('Duration (min)');
    const turns = whole('Rounds', solo && level ? SOLO_LEVELS[level].turns : Infinity);
    if (g.Location.length > 60) err(at, t('Game {id}: the location is longer than 60 characters.', { id }));
    // The beta's game rules: one of the presets, none in Solo, Competitive at 2.
    const rules = IS_BETA ? gameRulesFromCsv(g.Rules) : { rules: null };
    if (!rules) err(at, t('Game {id}: {value} is not a rule set (wtia, i2e, or competitive; leftmost; 2; +1; mulligan).', { id, value: g.Rules }));
    else if (rules.rules && solo) err(at, t('Game {id}: a solo game has no Rules.', { id }));
    else if (rules.rules?.preset === 'competitive' && rs.length !== 2) err(at, t('Game {id}: competitive is for 2 players.', { id }));

    // Its seats.
    const ps = [];
    for (const { line, v } of rs) {
      if (!names.has(v.Villain)) err(line, t('{villain} is not a DiVilytics villain (as written on its page, e.g. Captain Hook [I2E]).', { villain: v.Villain || '-' }));
      const won = yesNo(v.Winner);
      if (won === undefined) err(line, t('Winner must be yes or no.'));
      const isMe = v.Player !== '' && v.Player.toLowerCase() === nick;
      if (v.Player && !isMe && !IS_BETA) err(line, t("{player} isn't you: Player is your nickname on your villain, or empty (the others claim theirs with the game's QR code).", { player: v.Player }));
      ps.push({ line, character: v.Villain, is_winner: !!won, isMe, seat: v.Seat, name: v.Player && !isMe ? v.Player : null });
    }
    if (solo) {
      if (ps.length !== 1) err(at, t('Game {id}: a solo game has one row, yours.', { id }));
    } else {
      if (ps.length < 2 || ps.length > 6) err(at, t('Game {id}: a game has 2 to 6 players.', { id }));
      if (new Set(ps.map(p => p.character)).size !== ps.length) err(at, t('Game {id}: each player must use a different villain.', { id }));
      if (ps.filter(p => p.is_winner).length !== 1) err(at, t('Game {id}: exactly one winner (yes).', { id }));
      if (ps.filter(p => p.isMe).length > 1) err(at, t('Game {id}: your nickname is on more than one row.', { id }));
      const named = ps.filter(p => p.name).map(p => p.name.toLowerCase());
      const twice = named.find((n, i) => named.indexOf(n) !== i);
      if (twice) err(at, t('Game {id}: {player} is on more than one row.', { id, player: ps.find(p => p.name?.toLowerCase() === twice).name }));
    }
    // The play order: 1 to the players, each once, or empty on every row.
    const seatsGiven = ps.filter(p => p.seat !== '');
    if (seatsGiven.length && (seatsGiven.length !== ps.length
        || [...ps.map(p => Number(p.seat))].sort((a, b) => a - b).join() !== ps.map((_, i) => i + 1).join())) {
      err(at, t('Game {id}: Seat is the play order, 1 to {n}, each once, or empty on every row.', { id, n: ps.length }));
    }

    games.push({
      game: { ...(rules?.rules ? { rules: rules.rules } : {}), played_at: when?.played_at ?? null, time_unknown: !!when?.time_unknown, time_zone: when?.played_at ? zone : null, duration_minutes: dur, num_turns: turns, location: g.Location || null,
              ...(solo ? { variant: 'solo', solo_level: level } : {}) },
      // Solo: the one seat is yours, as in New Game.
      seats: ps.map(p => ({ character: p.character, is_winner: p.is_winner, mine: solo || p.isMe, name: solo ? null : p.name, line: p.line,
                            position: solo ? 0 : seatsGiven.length ? Number(p.seat) - 1 : null })),
    });
    seats += ps.length;
    if (solo || ps.some(p => p.isMe)) mine++;
  }
  // The other players named: DiVilytics nicknames, case aside (unique whatever
  // the case); any other name is an error, and listed (unknown).
  const named = [...new Set(games.flatMap(x => x.seats).filter(s => s.name).map(s => s.name.toLowerCase()))];
  const found = {};
  for (let i = 0; i < named.length; i += 20) {
    const rows = await Promise.all(named.slice(i, i + 20).map(n =>
      db.from('profiles').select('id, nickname').ilike('nickname', n.replace(/[%_\\]/g, '\\$&')).limit(1).then(r => r.data?.[0] || null)));
    rows.forEach((p, k) => { if (p) found[named[i + k]] = p; });
  }
  const unknown = new Map();   // lowercase → as first written
  const people = new Map();    // profile id → { id, nickname, games }
  for (const x of games) for (const s of x.seats) if (s.name) {
    const p = found[s.name.toLowerCase()];
    if (!p) {
      if (!unknown.has(s.name.toLowerCase())) unknown.set(s.name.toLowerCase(), s.name);
      err(s.line, t('{player} is not a DiVilytics player: write their nickname, or leave Player empty (they claim theirs with the game\'s QR code).', { player: s.name }));
      continue;
    }
    s.invitee = p.id; s.nick = p.nickname;
    (people.get(p.id) || people.set(p.id, { id: p.id, nickname: p.nickname, games: 0 }).get(p.id)).games++;
  }
  errors.sort((a, b) => a[0] - b[0]);
  return { errors, unknown: [...unknown.values()], games, skipped, seats, mine,
           people: [...people.values()].sort((a, b) => b.games - a.games || a.nickname.localeCompare(b.nickname)) };
}

// Adds the checked games: the file's row first (uploads), then its games 100 at
// a time. A failure deletes the file's row, which takes every game added so far
// with it (and their seats), so a file goes in whole or not at all.
async function uploadGames(games, fileName) {
  const user = getCurrentUser(), profile = getCurrentProfile();
  const uploadId = crypto.randomUUID();
  const { error: fileErr } = await db.from('uploads').insert({ id: uploadId, created_by: user.id, file_name: fileName.slice(0, 200) || 'games.csv', games: games.length });
  if (fileErr) return { error: fileErr };
  try {
    // The other players named: one pending player each (their nickname), for its seats below.
    const pendingOf = {};   // profile id → pending player id
    const people = [...new Map(games.flatMap(x => x.seats).filter(s => s.invitee).map(s => [s.invitee, s.nick])).entries()];
    for (let i = 0; i < people.length; i += 100) {
      const chunk = people.slice(i, i + 100);
      const { data, error } = await db.from('pending_players')
        .insert(chunk.map(([, name]) => ({ origin: 'upload', name, upload_id: uploadId }))).select('id, name');
      if (error) throw error;
      for (const p of data) pendingOf[chunk.find(([, name]) => name === p.name)[0]] = p.id;
    }
    for (let i = 0; i < games.length; i += 100) {
      const batch = games.slice(i, i + 100).map(x => ({ ...x, id: crypto.randomUUID() }));
      const { error } = await db.from('games').insert(batch.map(x => ({ id: x.id, ...x.game, created_by: user.id, source: 'upload', upload_id: uploadId })));
      if (error) throw error;
      const { error: seatsErr } = await db.from('game_players').insert(batch.flatMap(x => x.seats.map(s => ({
        game_id: x.id, character: s.character, is_winner: s.is_winner, position: s.position,
        user_id: s.mine ? user.id : null, nickname: s.mine ? profile.nickname : null,
        ...(s.invitee ? { pending_player_id: pendingOf[s.invitee] } : {}),
      }))));
      if (seatsErr) throw seatsErr;
    }
    // Their invitations (the games are in either way: People in this file can send them again).
    for (const [id] of people) await db.rpc('invite_pending_player', { target: pendingOf[id], invitee: id });
    return { error: null, uploadId };
  } catch (error) {
    await db.from('uploads').delete().eq('id', uploadId);
    return { error };
  }
}

// ── THE SHEET (Upload games, account page) ───────────────────────────────────
// What the file is, an example, the empty file to fill in, then the file
// picked: what's wrong (nothing uploaded), or the summary and Upload.

const _GAMES_CSV_EXAMPLE = [
  ['1', '2026-10-12 21:30', 'Europe/Rome', 'Home', '75', '9', '', 'Maleficent', '1', 'no', 'no', '', 'wtia'],
  ['1', '2026-10-12 21:30', 'Europe/Rome', 'Home', '75', '9', 'NICK', 'Captain Hook', '2', 'yes', 'no', '', 'wtia'],
  ['1', '2026-10-12 21:30', 'Europe/Rome', 'Home', '75', '9', '', 'Ursula [I2E]', '3', 'no', 'no', '', 'wtia'],
  ['2', '', '', '', '', '', 'NICK', 'Jafar', '', 'no', 'no', '', 'competitive; +1'],
  ['2', '', '', '', '', '', '', 'Hades', '', 'yes', 'no', '', 'competitive; +1'],
  ['3', '', '', '', '40', '14', 'NICK', 'Yzma', '', 'yes', 'yes', 'Medium', ''],
];
let _gamesCsvChecked = null;

function openUploadGames() {
  const body = infoSheet('uploadGamesOverlay', t('Upload games'));
  const nick = getCurrentProfile()?.nickname || t('your nickname');
  const ex = _GAMES_CSV_EXAMPLE.map(r => r.slice(0, GAMES_CSV_HEADER.length).map(c => c === 'NICK' ? nick : c));   // the release: no Rules
  const p = s => `<p class="modal-hint">${s}</p>`;
  const cols = [
    ['Game ID', t('Groups the rows of one game: any label for a new game (1, 2, 3...). A game already in DiVilytics (its ID from a download) is skipped.')],
    ['Date', t('YYYY-MM-DD HH:MM, YYYY-MM-DD for the day without a time, or empty for no date. Not in the future.')],
    ['Time zone', t('Optional: where it was played, like Europe/Rome; the time is on its clock. Empty: no time zone is saved (the game stays out of Day and hour).')],
    ['Location', t('Optional.')],
    ['Duration (min), Rounds', t('Optional, whole numbers.')],
    ['Player', IS_BETA ? t('Your nickname on your villain, which claims it. On the others, their DiVilytics nickname (they\'re invited: nothing shows until they accept) or empty (they claim theirs with the game\'s QR code).')
                       : t('Your nickname on your villain, which claims it; empty on the others (they claim theirs with the game\'s QR code).')],
    ['Villain', t('As written on its page, e.g. Captain Hook [I2E].')],
    ['Seat', t('The play order, 1 to the players, or empty on every row of the game.')],
    ['Winner', t('yes or no: one yes per game (Solo: yes if you won).')],
    ['Solo', t('yes or no. A solo game is one row, yours.')],
    ['Solo Difficulty', t('Solo only: Easy, Medium or Hard.')],
    ...(IS_BETA ? [['Rules', t('Optional: wtia (The Worst Takes It All), i2e (Introduction to Evil), or competitive (2 players) with leftmost, 2, +1 and mulligan as played, separated by ;. Empty: not recorded.')]] : []),
  ];
  body.innerHTML =
    p(t('Add games from a CSV file in the format of <em>Download my data</em>: one row per player per game, these columns in this order. The file is checked first: if a row is wrong, nothing is uploaded.')) +
    `<dl class="csv-cols">${cols.map(([c, d]) => `<dt>${_esc(c)}</dt><dd>${d}</dd>`).join('')}</dl>` +
    p(t('For example, a game of 3 with its play order, a game of 2 without date or play order, and a solo game:')) +
    `<div class="csv-example-wrap"><table class="csv-example"><thead><tr>${GAMES_CSV_HEADER.map(h => `<th>${_esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${ex.map(r => `<tr>${r.map(c => `<td>${_esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` +
    `<div class="acct-actions csv-actions">
      <button class="btn btn-ghost" type="button" onclick="downloadGamesTemplate()">${t('Download empty file')}</button>
      <label class="btn btn-primary">${t('Choose file')}<input type="file" accept=".csv,text/csv" hidden onchange="pickGamesCsv(this)"></label>
    </div>
    <div id="uploadGamesResult" role="status"></div>`;
  _gamesCsvChecked = null;
  openOverlay('uploadGamesOverlay');
}

function downloadGamesTemplate() {
  const csv = GAMES_CSV_HEADER.map(csvField).join(',') + '\r\n';
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'DiVilytics-games.csv';
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

async function pickGamesCsv(input) {
  const file = input.files?.[0];
  input.value = '';   // the same file can be picked again after a fix
  const out = document.getElementById('uploadGamesResult');
  if (!file) return;
  _gamesCsvChecked = null;
  if (file.size > 2 * 1024 * 1024) { out.innerHTML = `<div class="err show">${t('The file is larger than 2 MB: split it in parts.')}</div>`; return; }
  out.innerHTML = `<p class="modal-hint">${t('Checking {file}…', { file: _esc(file.name) })}</p>`;
  let res;
  try { res = await checkGamesCsv(await file.text()); }
  catch (e) { out.innerHTML = `<div class="err show">${t("Couldn't check the file. Retry.")}</div>`; return; }

  if (res.errors.length) {
    const shown = res.errors.slice(0, 12);
    out.innerHTML = `<div class="err show"><strong>${t('Nothing was uploaded.')}</strong>
      ${res.unknown?.length ? `<p class="csv-unknown">${t('Not DiVilytics players: {names}', { names: `<strong>${res.unknown.map(_esc).join(', ')}</strong>` })}</p>` : ''}
      ${t('Fix these rows and pick the file again:')}
      <ul class="csv-errors">${shown.map(([line, msg]) => `<li>${t('Row {n}', { n: line })}: ${_esc(msg)}</li>`).join('')}</ul>
      ${res.errors.length > shown.length ? t('…and {n} more.', { n: res.errors.length - shown.length }) : ''}</div>`;
    return;
  }
  const summary = [
    tn(res.games.length, '{n} game to add', '{n} games to add') + ` (${tn(res.seats, '{n} seat', '{n} seats')})`,
    res.games.length ? t('your villain in {n}', { n: res.mine }) : null,
    res.people.length ? t('players invited: {list}', { list: res.people.slice(0, 6).map(p => `${_esc(p.nickname)} (${p.games})`).join(', ') + (res.people.length > 6 ? ', …' : '') }) : null,
    res.skipped.length ? tn(res.skipped.length, '{n} already in DiVilytics, skipped', '{n} already in DiVilytics, skipped') : null,
  ].filter(Boolean).join(' | ');
  _gamesCsvChecked = { ...res, fileName: file.name };
  out.innerHTML = `<p class="modal-hint"><strong>${_esc(file.name)}</strong>: ${summary}.</p>
    ${res.games.length ? `<button class="btn btn-primary" id="uploadGamesBtn" type="button" onclick="confirmUploadGames()">${tn(res.games.length, 'Upload {n} game', 'Upload {n} games')}</button>` : ''}`;
}

async function confirmUploadGames() {
  const res = _gamesCsvChecked;
  if (!res?.games.length) return;
  const btn = document.getElementById('uploadGamesBtn');
  btn.disabled = true;
  btn.textContent = t('Uploading…');
  const { error, uploadId } = await uploadGames(res.games, res.fileName);
  const out = document.getElementById('uploadGamesResult');
  _gamesCsvChecked = null;
  out.innerHTML = error
    ? `<div class="err show">${t("Couldn't upload the games, nothing was added: {error}", { error: _esc(error.message || String(error)) })}</div>`
    : `<p class="modal-hint">${tn(res.games.length, '{n} game added.', '{n} games added.')} <a class="char-guide-link" href="players.html?nick=${encodeURIComponent(getCurrentProfile()?.nickname || '')}">${t('Open your page')} ›</a></p>
       ${res.people.length ? `<div class="up-people" id="upPeopleNew"></div>` : ''}`;
  if (!error) { renderMyUploads(); if (res.people.length) renderUploadPeople(uploadId, document.getElementById('upPeopleNew')); }
}

// ── PEOPLE IN THIS FILE (beta) ───────────────────────────────────────────────
// An upload's other players (its pending players, PLAYERS_SPEC.md: DiVilytics
// nicknames, invited on upload), each with its games, for its uploader: the
// invitation (Cancel), their answer, Invite again, or Someone else (the wrong
// player was written). Shown after an upload and under Your uploads' People.
const UP_ERRORS = {
  declined:        'This player declined these games: they can still claim them with each game\'s QR code.',
  already_in_game: 'This player already has a villain in one of these games.',
  invite_self:     "That's you: your games are yours already.",
  already_claimed: 'Someone claimed these games already.',
  not_yours:       'Only the uploader can invite to these games.',
};
const _upError = e => { const k = Object.keys(UP_ERRORS).find(x => e?.message?.includes(x)); return t(k ? UP_ERRORS[k] : 'Something went wrong. Try again.'); };

// box: where (the upload's result, or its row under Your uploads); later
// calls for the same upload redraw it there.
const _upBoxes = {};
async function renderUploadPeople(uploadId, box = _upBoxes[uploadId]) {
  if (!box) return;
  _upBoxes[uploadId] = box;
  const key = box.id;   // the box's own ids (both boxes can be in the page)
  const { data: pp, error } = await db.from('pending_players').select('id, name, user_id').eq('upload_id', uploadId).order('name');
  if (error || !pp?.length) { box.innerHTML = ''; return; }
  const ids = pp.map(p => p.id);
  const [seats, invites] = await Promise.all([
    _fetchInChunks(ids, ch => db.from('game_players').select('pending_player_id, user_id').in('pending_player_id', ch)),
    _fetchInChunks(ids, ch => db.from('pending_invites').select('id, pending_player_id, invited_user').in('pending_player_id', ch)),
  ]);
  // Nicknames: who was invited, who claimed; and the player named (to invite again).
  const userIds = [...new Set(invites.map(i => i.invited_user).concat(seats.map(s => s.user_id)).filter(Boolean))];
  const [people, matches] = await Promise.all([
    _fetchInChunks(userIds, ch => db.from('profiles').select('id, nickname').in('id', ch)),
    // The player whose nickname the name is (case aside, unique whatever the case).
    Promise.all(pp.map(p => db.from('profiles').select('id, nickname').ilike('nickname', p.name.replace(/[%_\\]/g, '\\$&')).limit(1)
      .then(r => r.data?.[0] || null))),
  ]);
  const nick = Object.fromEntries(people.map(p => [p.id, p.nickname]));
  const me = getCurrentUser()?.id;
  box.innerHTML = `
    <div class="acct-uploads-title">${t('People in this file')}</div>
    <p class="modal-hint">${t('They were invited on upload: nothing shows until they accept.')}</p>
    ${pp.map((p, k) => {
      const mine = seats.filter(s => s.pending_player_id === p.id);
      const taken = mine.filter(s => s.user_id);
      const inv = invites.find(i => i.pending_player_id === p.id);
      const match = matches[k] && matches[k].id !== me && !inv ? matches[k] : null;
      let status;
      if (mine.length && taken.length === mine.length) status = `<span class="up-done">✓ ${_esc([...new Set(taken.map(s => nick[s.user_id]).filter(Boolean))].join(', '))}</span>`;
      else if (inv) status = `<span class="up-sent">${t('Invitation sent to {player}', { player: `<strong>${_esc(nick[inv.invited_user] || '')}</strong>` })}</span>
        <button class="btn btn-ghost btn-sm" type="button" onclick="upCancelInvite('${uploadId}', '${inv.id}')">${t('Cancel')}</button>`;
      else status = `<span class="up-sent">${t('Not invited')}</span>
        ${match ? `<button class="btn btn-ghost btn-sm up-suggest" type="button" onclick="upInvite('${uploadId}', '${p.id}', '${match.id}')">${t('Invite {player}', { player: _esc(match.nickname) })}</button>` : ''}
        <button class="btn btn-ghost btn-sm" type="button" onclick="upOpenInvite('${uploadId}', '${p.id}', '${key}')">${t('Someone else')}</button>`;
      return `
      <div class="up-person" data-pid="${p.id}">
        <div class="up-person-head">
          <span class="chip-pending up-name">⏳ ${_esc(p.name)}</span>
          <span class="up-games">${tn(mine.length, '{n} game', '{n} games')}${taken.length && taken.length < mine.length ? ` | ${t('{n} accepted', { n: taken.length })}` : ''}</span>
        </div>
        <div class="up-person-actions">${status}</div>
        <div class="cs-search up-search hidden"><input type="text" id="${key}-inv-${p.id}" placeholder="${_esc(t('Search player…'))}" maxlength="30" autocomplete="off"><div class="cs-dropdown" id="${key}-drop-${p.id}"></div></div>
        <p class="modal-hint nt-error hidden"></p>
      </div>`;
    }).join('')}`;
}

// Invite: a search under the name (not you).
function upOpenInvite(uploadId, pid, key) {
  const row = document.querySelector(`#${key} [data-pid="${pid}"]`);
  row.querySelector('.up-search').classList.remove('hidden');
  const input = document.getElementById(`${key}-inv-${pid}`);
  if (!input.dataset.wired) {
    input.dataset.wired = '1';
    attachSearchBox({
      inputId: `${key}-inv-${pid}`, dropdownId: `${key}-drop-${pid}`, debounceMs: 200,
      fetchOptions: async q => ((await db.from('profiles').select('id, nickname, avatar_url, default_avatar').ilike('nickname', `${q}%`).limit(9)).data || [])
        .filter(p => p.id !== getCurrentUser()?.id).slice(0, 8),
      renderOption: p => `<div class="cs-option" data-id="${p.id}">${playerAvatarHTML(resolveAvatar(p))}<span>${_esc(p.nickname)}</span></div>`,
      onSelect: opt => upInvite(uploadId, pid, opt.dataset.id),
    });
  }
  input.focus();
}

async function upInvite(uploadId, pid, playerId) {
  const { error } = await db.rpc('invite_pending_player', { target: pid, invitee: playerId });
  if (error) {
    const msg = _upBoxes[uploadId]?.querySelector(`[data-pid="${pid}"] .nt-error`);
    if (msg) { msg.textContent = _upError(error); msg.classList.remove('hidden'); }
    return;
  }
  renderUploadPeople(uploadId);
}

async function upCancelInvite(uploadId, inviteId) {
  await db.rpc('cancel_invite', { target: inviteId });
  renderUploadPeople(uploadId);
}

// ── YOUR UPLOADS (account page) ──────────────────────────────────────────────
// Each file you uploaded, newest first: its name, games and day, and Delete,
// which asks first (naming the players who have claimed a seat in its games
// since, as Delete game does) and then deletes the file and its games.
async function renderMyUploads() {
  const el = document.getElementById('myUploads');
  if (!el) return;
  const { data, error } = await db.from('uploads').select('id, file_name, games, uploaded_at').order('uploaded_at', { ascending: false });
  if (error || !data?.length) { el.innerHTML = ''; return; }
  // The beta: how many other players each file names (People).
  const named = {};
  if (IS_BETA) {
    const rows = await _fetchInChunks(data.map(u => u.id), ch => db.from('pending_players').select('upload_id').in('upload_id', ch));
    for (const r of rows) named[r.upload_id] = (named[r.upload_id] || 0) + 1;
  }
  el.innerHTML = `
    <div class="acct-uploads-title">${t('Your uploads')}</div>
    ${data.map(u => `
      <div class="acct-upload">
        <span class="acct-upload-name">${_esc(u.file_name)}</span>
        <span class="acct-upload-meta">${tn(u.games, '{n} game', '{n} games')} | ${fmtDateShort(u.uploaded_at)}</span>
        ${named[u.id] ? `<button class="btn btn-ghost btn-sm" type="button" onclick="toggleUploadPeople('${u.id}')">${t('People ({n})', { n: named[u.id] })}</button>` : ''}
        <button class="btn btn-ghost btn-sm" type="button" data-id="${u.id}" data-name="${_esc(u.file_name)}" data-games="${u.games}" onclick="deleteUpload(this.dataset)">${t('Delete')}</button>
      </div>
      <div class="up-people hidden" id="upPeople-${u.id}"></div>`).join('')}`;
}

function toggleUploadPeople(id) {
  const box = document.getElementById(`upPeople-${id}`);
  if (!box) return;
  box.classList.toggle('hidden');
  if (!box.classList.contains('hidden')) renderUploadPeople(id, box);
}

async function deleteUpload({ id, name, games }) {
  const me = getCurrentUser();
  // Who else has a seat in these games: the games leave their pages too.
  const { data: seats } = await db.from('game_players').select('nickname, user_id, games!inner(upload_id)').eq('games.upload_id', id).not('user_id', 'is', null);
  const others = [...new Set((seats || []).filter(s => s.user_id !== me?.id && s.nickname).map(s => s.nickname))];
  openConfirmSheet({
    id:           'deleteUploadOverlay',
    title:        t('Delete {file}?', { file: name }),
    bodyHTML:     `<p class="confirm-text">${tn(Number(games), 'Its game is deleted, from the Game Log and every page.', 'Its {n} games are deleted, from the Game Log and every page.')}
                   ${others.length ? ` ${t('Also from the pages of {players}, who claimed a seat in them.', { players: `<strong class="text-emph">${others.map(_esc).join(', ')}</strong>` })}` : ''}</p>`,
    confirmLabel: t('Delete'),
    danger:       true,
    onConfirm:    async () => {
      const { error } = await db.from('uploads').delete().eq('id', id);
      if (error) throw error;
      renderMyUploads();
    },
  });
}
