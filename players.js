// ── STATE ─────────────────────────────────────────────────────────────────────

let pfNick      = '';
let pfGames     = [];   // official games this nickname appeared in
let pfPlayers   = [];   // all players for those games
let pfSolo      = { games: [], players: [] };   // their solo games (solo.js), a world of their own
let pfCharBoxMap  = {};
let pfAllChars  = [];
let pfAch       = new Map();
let pfBoxInfo   = {};
let pfGlobal    = null;
let pfXp        = null;   // their XP, all time (the Leaderboard's), once the games are in
let pfProfile   = undefined;   // the profile the identity was last drawn with
let pfOnFire    = false;  // on their max win streak (render): the avatar's ring is gold
let pfFriends   = [];   // top co-players by shared games (filter-independent)
let pfTournaments = { list: [] };   // the tournaments they organized or played in, their medals (filter-independent)
let pfLoaded    = false;  // the filters show before the games: render() waits for them
// Digital Villainous (beta): on your own page, with your account linked, a
// switch between All games (AI matches neither counted nor listed) and
// Digital Villainous (its matches only, AI included, with how you do against
// people and against each AI level). No achievements, XP or co-players there.
let pfDv        = { games: [], players: [] };
let pfDvLinked  = false;
let pfDvMode    = false;

let pfMode           = 'pct';   // 'chance' (Δ Wins, first) | 'pct' (the default) | 'count' | 'games'
let pfWinsOnly       = false;
let pfAchAll         = false;   // achievements: the earned ones, or (Show all) every one
let pfLocationFilter = null;

// The table size, All / 2p…6p / Solo (size-filter.js), and the period, All
// time / Year / Month (period-filter.js), its menus starting from this player's
// first dated game. They filter the stats, the villain table and the games;
// achievements and Most played with stay all-time. Solo shows the solo games
// only, without achievements or Most played with (solo games have neither).
const size   = createSizeFilter('pfSize', { onChange: () => { if (size.isSolo() && pfDvMode) { pfDvMode = false; _renderDvSwitch(); } render(); } });
const period = createPeriodFilter('pfPeriod', { onChange: () => render() });

let pfDisplayLimit   = PAGE_SIZE;   // the games they played
let pfRecordedLimit  = PAGE_SIZE;   // the games they recorded without playing

// ── INIT ──────────────────────────────────────────────────────────────────────

async function init() {
  setActiveNav('players.html');
  const authReady = initAuth();
  _attachPlayerSearch();

  const params = new URLSearchParams(location.search);
  pfNick = (params.get('nick') || '').trim();

  // The nickname in the link is enough for the name, Share and the filters: they
  // show at once, the avatar as soon as the profile arrives, the stats last. Your
  // own page (no nickname in the link) waits for the sign-in, which brings your
  // profile along.
  let profileReady;
  if (pfNick) {
    profileReady = fetchProfile({ nickname: pfNick }, 'avatar_url, default_avatar, created_at');
  } else {
    await authReady;
    const loggedUser    = getCurrentUser();
    const loggedProfile = getCurrentProfile();
    if (loggedUser && loggedProfile?.nickname) {
      pfNick = loggedProfile.nickname;
      profileReady = Promise.resolve(loggedProfile);
      history.replaceState(null, '', `players.html?nick=${encodeURIComponent(pfNick)}`);
    } else if (loggedUser && !loggedProfile) {
      document.title = `DiVilytics | ${t('Player')}`;
      document.getElementById('pfRoot').className = '';
      document.getElementById('pfRoot').innerHTML = emptyStateHTML('👤', t('Welcome!'), t('Choose a nickname before you can record games.'),
        `<button class="btn btn-primary btn-sm" onclick="_openNicknameModal(newNick => { location.href = 'players.html?nick=' + encodeURIComponent(newNick); })">${t('Set nickname')}</button>`);
      return;
    } else {
      document.getElementById('pfRoot').className = '';
      document.getElementById('pfRoot').innerHTML =
        emptyStateHTML('👤', t('No player selected'), t('Open a profile by tapping a nickname on the leaderboard or a game card.'));
      return;
    }
  }

  document.title = `DiVilytics | ${pfNick}`;
  _renderIdentity();
  setVisible('pfControls', true);
  profileReady.then(_renderIdentity);

  // A language switch brings back the filters and the games loaded (lang.js).
  const saved = takeViewState();
  if (saved) {
    pfMode = saved.mode; pfWinsOnly = saved.winsOnly; pfLocationFilter = saved.location; pfAchAll = !!saved.achAll;
    size.set(saved.filter);
    size.setLevel(saved.level);
    period.set(saved.period);
    pfDvMode = !!saved.dv;
  }
  keepViewState(() => ({
    filter: size.value(), level: size.level(), mode: pfMode, winsOnly: pfWinsOnly, location: pfLocationFilter, achAll: pfAchAll,
    period: period.get(), limit: pfDisplayLimit, dv: pfDvMode,
  }));

  const [chars, boxInfo] = await Promise.all([loadCharacters(), loadBoxInfo(), authReady]);
  tournamentSetPaces(Object.fromEntries(chars.map(c => [c.name, c.pace || null])));   // a tournament's Wins by pace (its medals here)
  pfAllChars   = chars;
  pfBoxInfo    = boxInfo || {};
  pfCharBoxMap = Object.fromEntries(chars.map(c => [c.name, c.box]));

  await load();
  if (saved?.limit > pfDisplayLimit && document.getElementById('pfGamesList')) {
    pfDisplayLimit = saved.limit;
    _renderGamesList();
  }
}

// Avatar, nickname, "Since" with their total XP, and Share. Called first
// without the profile: an empty circle holds the avatar's place and a blank
// line the date's, so nothing moves when they arrive. A name without a profile
// gets the default avatar and keeps the blank line (its XP, once known).
function _renderIdentity(profile) {
  pfProfile = profile;
  const avatar = profile === undefined
    ? '<span class="player-avatar-lg pf-avatar-ph"></span>'
    : avatarHTML(resolveAvatar(profile), { cls: 'player-avatar-lg', extraClass: `zoomable${pfOnFire ? ' on-fire' : ''}`, id: 'pfAvatar', lightbox: true });
  const since = [
    profile?.created_at ? t('Since {date}', { date: fmtDateShort(profile.created_at) }) : null,
    pfXp ? `<span class="pf-xp">${t('{n} XP', { n: pfXp })}</span>` : null,
  ].filter(Boolean).join(' | ') || '&nbsp;';
  document.getElementById('pfIdentity').innerHTML =
    `<div class="pf-identity-row">
      <span class="pf-identity">${avatar}<span class="pf-name-block"><span class="pf-nick">${_esc(pfNick)}</span><span class="pf-since">${since}</span></span></span>
      <button class="btn btn-ghost btn-sm pf-share-btn" onclick="showProfileQR()">${t('Share')}</button>
    </div>`;
}

async function load() {
  // The games this nickname played and the games they recorded, also those
  // without their villain claimed (no 👤 in New Game, a claim released, a
  // tournament's they organized): those go in a list of their own (render).
  const me        = getCurrentUser();
  const profile   = getCurrentProfile();
  const own       = me && profile && profile.nickname === pfNick;
  const creatorId = own ? me.id : (await fetchProfile({ nickname: pfNick }, 'id'))?.id;
  const [{ rows: myRows, error }, created] = await Promise.all([
    _fetchAllRows(() => db.from('game_players').select('game_id').eq('nickname', pfNick)),
    creatorId ? _fetchAllRows(() => db.from('games').select('id').eq('created_by', creatorId)) : null,
  ]);

  if (error) {
    setVisible('pfControls', false);
    document.getElementById('pfRoot').className = '';
    document.getElementById('pfRoot').innerHTML = loadErrorHTML(t("Couldn't load the games"), error);
    return;
  }

  const gameIds = [...new Set(myRows.map(r => r.game_id).concat((created?.rows || []).map(r => r.id)))];

  const all = await fetchGamesWithPlayers(gameIds, { orderByPlayedAtDesc: true, variant: 'any' });
  await attachTournaments(all.games);   // their cards' tournament tag
  const { games, players } = gamesOfVariant(all);
  pfGames   = games;
  pfPlayers = players;
  pfSolo    = gamesOfVariant(all, 'solo');
  await _loadDv(all, own);
  pfAch     = computeCharacterAchievements(players.filter(p => p.nickname === pfNick));
  pfGlobal  = computeGlobalAchievements(games, players, p => p.nickname === pfNick, pfAllChars);
  // Total XP, all time whatever the filters, as on the Leaderboard: every
  // official game with their villain claimed, plus their achievements.
  const claims = {};
  for (const p of players) if (p.nickname) claims[p.game_id] = (claims[p.game_id] || 0) + 1;
  pfXp = players.filter(p => p.nickname === pfNick).reduce((sum, p) => sum + gameXp(claims[p.game_id], p.is_winner), 0)
       + achievementXp(pfAch, pfAllChars, pfBoxInfo, pfGlobal);
  _renderIdentity(pfProfile);
  [pfFriends, pfTournaments] = await Promise.all([_loadFriends(), _loadTournaments()]);
  pfLoaded  = true;
  // Oldest first: the games come newest first, undated ones last.
  period.setFirst(all.games.map(g => g.played_at).filter(Boolean).sort()[0] || null);

  document.getElementById('pfRoot').className = '';

  // If we just came back from opening a game, scroll that card into view once
  // the list has rendered.
  try {
    _pfScrollToId = sessionStorage.getItem('pfReturnGameId');
    if (_pfScrollToId) sessionStorage.removeItem('pfReturnGameId');
  } catch (_) { _pfScrollToId = null; }

  render();
}

// Digital Villainous (beta): your linked account's matches, AI included, and
// the switch (only on your own page, once linked).
async function _loadDv(all, own) {
  pfDvLinked = false;
  if (IS_BETA && own) {
    const { data } = await db.from('pending_players').select('id').eq('origin', 'digital-villainous').eq('user_id', getCurrentUser().id).maybeSingle();
    pfDvLinked = !!data;
  }
  if (!pfDvLinked) pfDvMode = false;
  const ids = new Set(all.games.filter(g => g.source === 'digital-villainous' && g.variant !== 'solo').map(g => g.id));
  pfDv = { games: all.games.filter(g => ids.has(g.id)), players: all.players.filter(p => ids.has(p.game_id)) };
  _renderDvSwitch();
}

function _renderDvSwitch() {
  const box = document.getElementById('pfDvSwitch');
  if (!box) return;
  setVisible('pfDvSwitch', pfDvLinked);
  if (!pfDvLinked) return;
  box.innerHTML = `
    <div class="seg seg-sm">
      <button class="seg-btn${pfDvMode ? '' : ' on'}" type="button" onclick="pfSetDv(false)">${t('All games')}</button>
      <button class="seg-btn${pfDvMode ? ' on' : ''}" type="button" onclick="pfSetDv(true)">Digital Villainous</button>
    </div>
    <p class="results-hint pf-dv-hint">${pfDvMode
      ? t('Your Digital Villainous matches only, against the AI too. Only you see this.')
      : t("Matches against the AI don't count here: you find them in Digital Villainous.")}</p>`;
}

function pfSetDv(on) {
  pfDvMode = on;
  if (on && size.isSolo()) size.set('all');
  _renderDvSwitch();
  render();
}

// How you do in Digital Villainous: against people, against the AI, and
// against each AI level (a match's level: its strongest AI).
const _DV_LEVELS = ['easy', 'intermediate', 'experienced', 'elite'];
function _dvSplitHTML(data, mine) {
  const byGame = {};
  for (const p of data.players) (byGame[p.game_id] ||= []).push(p);
  const tally = {};
  const add = (k, won) => { (tally[k] ||= { w: 0, l: 0 })[won ? 'w' : 'l']++; };
  for (const p of mine) {
    const ais = (byGame[p.game_id] || []).filter(x => x.is_ai);
    if (!ais.length) { add('people', p.is_winner); continue; }
    add('ai', p.is_winner);
    const lvl = ais.map(x => _DV_LEVELS.indexOf(x.ai_level)).reduce((a, b) => Math.max(a, b), -1);
    if (lvl >= 0) add(_DV_LEVELS[lvl], p.is_winner);
  }
  const box = (label, k) => tally[k] ? `<div class="pf-dv-box"><span class="pf-dv-label">${_esc(label)}</span><span class="pf-dv-val">${tally[k].w}–${tally[k].l}</span></div>` : '';
  const boxes = [box(t('vs people'), 'people'), box(t('vs AI'), 'ai'),
    ..._DV_LEVELS.map(l => box(`${t('AI')} · ${t(AI_LEVELS[l])}`, l))].join('');
  return boxes ? `<div class="pf-dv-split" title="${_esc(t('Wins–losses'))}">${boxes}</div>` : '';
}

// Top co-players by shared games, the people this player plays with most. Only
// counts games where THIS player actually had a seat, and ignores the page's
// player-count / location / wins-only filters (it's an all-time relationship).
async function _loadFriends() {
  const myGameIds = new Set(pfPlayers.filter(p => p.nickname === pfNick).map(p => p.game_id));
  const tally = new Map();   // co-player nickname → shared game count
  for (const p of pfPlayers) {
    if (!p.nickname || p.nickname === pfNick || !myGameIds.has(p.game_id)) continue;
    tally.set(p.nickname, (tally.get(p.nickname) || 0) + 1);
  }
  const top = [...tally.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([nick, games]) => ({ nick, games }));
  if (!top.length) return [];

  // One small query for just these nicknames' avatars.
  const { data } = await db.from('profiles')
    .select('nickname, avatar_url, default_avatar')
    .in('nickname', top.map(f => f.nick));
  const avatarByNick = Object.fromEntries((data || []).map(p => [p.nickname, resolveAvatar(p)]));
  return top.map(f => ({ ...f, avatar: avatarByNick[f.nick] || 'asset/players/default.svg' }));
}

// The tournaments this player organized or played in (a name they claimed),
// newest first, with their final place in the finished ones they played (by
// the tournament's own rules, tournament-rules.js): { list, medals: [gold,
// silver, bronze], played }. Nothing when there are none or they can't load.
async function _loadTournaments() {
  const none = { list: [], medals: [0, 0, 0], played: 0 };
  try {
    const prof = await fetchProfile({ nickname: pfNick }, 'id');
    if (!prof) return none;
    const [org, played] = await Promise.all([
      db.from('tournament_organizers').select('tournament_id').eq('user_id', prof.id),
      db.from('tournament_players').select('id, tournament_id').eq('user_id', prof.id),
    ]);
    const myPlayer  = new Map((played.data || []).map(r => [r.tournament_id, r.id]));
    const organized = new Set((org.data || []).map(r => r.tournament_id));
    const ids       = [...new Set([...organized, ...myPlayer.keys()])];
    const tours     = ids.length ? (await db.from('tournaments').select('*, tournament_players!tournament_players_tournament_id_fkey(count), tournament_organizers(user_id, added_at)').in('id', ids)).data || [] : [];
    // The organizers of the ones they only played, by nickname, the longest-standing first.
    const orgsOf = x => (x.tournament_organizers || []).slice().sort((a, b) => a.added_at.localeCompare(b.added_at)).map(o => o.user_id);
    const orgIds = [...new Set(tours.filter(x => !organized.has(x.id)).flatMap(orgsOf))];
    const nicks  = new Map();
    if (orgIds.length) {
      const { data } = await db.from('profiles').select('id, nickname').in('id', orgIds);
      for (const p of data || []) nicks.set(p.id, p.nickname);
    }
    const names = x => new Intl.ListFormat(LOCALE, { type: 'conjunction' }).format(orgsOf(x).map(id => nicks.get(id)).filter(Boolean));

    // Final places: the finished tournaments they played, ranked from their tables.
    const ranks    = new Map();
    const finished = tours.filter(x => x.finished_at && myPlayer.has(x.id));
    if (finished.length) {
      const rows = await _fetchInChunks(finished.map(x => x.id), chunk => db.from('tournament_tables')
        .select('tournament_id, stage, saved_at, tournament_seats(player_id, position, place, dropped, character)').in('tournament_id', chunk));
      for (const tour of finished) {
        const tables = rows.filter(r => r.tournament_id === tour.id).map(r => ({ ...r, seats: r.tournament_seats || [] }));
        const me = tournamentStandings(tour, tables).find(r => r.player_id === myPlayer.get(tour.id));
        if (me) ranks.set(tour.id, me.rank);
      }
    }
    const medals = [1, 2, 3].map(n => [...ranks.values()].filter(r => r === n).length);

    const list = tours.map(x => organized.has(x.id) ? { tour: x, isOrganizer: true } : { tour: x, organizer: names(x) })
     .map(x => ({ ...x, rank: ranks.get(x.tour.id) || null, played: myPlayer.has(x.tour.id) }))
     .sort((a, b) => b.tour.created_at.localeCompare(a.tour.created_at));
    return { list, medals, played: myPlayer.size };
  } catch (_) {
    return none;
  }
}

// The tournaments, as the games: those they played (organized or not), with
// the medals and tournaments played as stat boxes, then those they organized
// without playing; the cards of the tournaments page (game-card.js).
function _tournamentsSectionHTML() {
  const list = pfTournaments.list || [];
  const played = list.filter(x => x.played), organized = list.filter(x => !x.played);
  const [gold, silver, bronze] = pfTournaments.medals || [0, 0, 0];
  const cards = xs => `<div class="tn-list">${xs.map(x => tournamentCardHTML(x.tour, x)).join('')}</div>`;
  return `
    ${played.length ? `
      <div class="pf-games-header"><span class="pf-games-title">${t('Tournaments')}</span></div>
      <div class="summary tn-summary">${statBoxesHTML([
        { val: gold,   lbl: `<span class="tn-medal">${TOURNAMENT_MEDALS[0]}</span>` },
        { val: silver, lbl: `<span class="tn-medal">${TOURNAMENT_MEDALS[1]}</span>` },
        { val: bronze, lbl: `<span class="tn-medal">${TOURNAMENT_MEDALS[2]}</span>` },
        { val: pfTournaments.played, lbl: t('Played') },
      ])}</div>
      ${cards(played)}` : ''}
    ${organized.length ? `
      <div class="pf-games-header"><span class="pf-games-title">${t('Organized, not played')}</span></div>
      ${cards(organized)}` : ''}`;
}

// The "Played with" section: a ranked list of the top co-players. Empty string
// when this player has no nicknamed co-players (solo / all-unclaimed opponents).
function _friendsSectionHTML() {
  if (!pfFriends.length) return '';
  const rows = pfFriends.map((f, i) => `
    <a class="pf-friend" href="players.html?nick=${encodeURIComponent(f.nick)}">
      <span class="pf-friend-rank">${i + 1}</span>
      ${playerAvatarHTML(f.avatar)}
      <span class="pf-friend-nick">${_esc(f.nick)}</span>
      <span class="pf-friend-count">${tn(f.games, '{n} game', '{n} games')}</span>
    </a>`).join('');
  return `
    <div class="pf-games-header"><span class="pf-games-title">${t('Most played with')}</span></div>
    <div class="pf-friends">${rows}</div>`;
}

// The achievements: the earned ones, or every one with Show all (the pill in
// their header, like Wins only on the games).
function _achievementsHTML() {
  return achievementsSectionHTML({
    ach: pfAch, chars: pfAllChars, boxInfo: pfBoxInfo, global: pfGlobal,
    onlyEarned: !pfAchAll,
    header: (earned, total) => `
      <div class="pf-games-header">
        <span class="pf-games-title">${t('Achievements')} | ${earned} / ${total}</span>
        <button class="pill${pfAchAll ? ' on' : ''}" onclick="pfToggleAchAll()" type="button">${t('Show all')}</button>
      </div>`,
  });
}

function pfToggleAchAll() {
  pfAchAll = !pfAchAll;
  const box = document.getElementById('pfAch');
  if (box) box.innerHTML = _achievementsHTML();
}

// ── CONTROLS ──────────────────────────────────────────────────────────────────

function pfSetMode(m) {
  pfMode = m;
  render();
}

function pfToggleWinsOnly() {
  pfWinsOnly = !pfWinsOnly;
  const btn = document.getElementById('pfWinsOnlyBtn');
  if (btn) btn.classList.toggle('on', pfWinsOnly);
  pfDisplayLimit = PAGE_SIZE;
  _renderGamesList();
}

function pfJump(ev) {
  ev.preventDefault();
  const v = document.getElementById('pfJumpInput').value.trim();
  if (!v) return false;
  location.href = `players.html?nick=${encodeURIComponent(v)}`;
  return false;
}

function _attachPlayerSearch() {
  const goTo = nick => { location.href = `players.html?nick=${encodeURIComponent(nick)}`; };
  attachSearchBox({
    inputId:    'pfJumpInput',
    dropdownId: 'pfDropdown',
    debounceMs: 200,
    fetchOptions: dbSearchSource(q => db
      .from('profiles')
      .select('nickname, avatar_url, default_avatar')
      .ilike('nickname', `${q}%`)
      .not('nickname', 'is', null)
      .limit(8)),
    renderOption: p => `
      <div class="cs-option" data-nick="${_esc(p.nickname)}">
        ${playerAvatarHTML(resolveAvatar(p))}
        <span>${_esc(p.nickname)}</span>
      </div>`,
    onSelect:      opt => goTo(opt.dataset.nick),
    onDirectEnter: v   => goTo(v),
  });
}

// The games the page is showing: the official ones, or on Solo the solo ones
// of the level picked.
const _pfSolo = () => size.isSolo() && !pfDvMode;
const _pfData = () => pfDvMode ? pfDv : _pfSolo() ? soloOfLevel(pfSolo, size.level()) : { games: pfGames, players: pfPlayers };

function pfFilteredGameIds(data = _pfData()) {
  let { games, players } = data;
  const n = size.value();
  if (typeof n === 'number') {
    const countMap = {};
    for (const p of players) countMap[p.game_id] = (countMap[p.game_id] || 0) + 1;
    games = games.filter(g => countMap[g.id] === n);
  }
  if (pfLocationFilter) games = games.filter(g => g.location === pfLocationFilter);
  if (!period.isAll()) {
    const { from_ts, to_ts } = period.range();
    const from = new Date(from_ts), to = new Date(to_ts);
    games = games.filter(g => g.played_at && new Date(g.played_at) >= from && new Date(g.played_at) < to);
  }
  return new Set(games.map(g => g.id));
}

function pfSetLocationFilter(loc) {
  pfLocationFilter = pfLocationFilter === loc ? null : loc;
  render();
}

function pfClearLocationFilter() {
  pfLocationFilter = null;
  render();
}

// ── RENDER ────────────────────────────────────────────────────────────────────

function render() {
  if (!pfLoaded) return;
  pfDisplayLimit  = PAGE_SIZE;
  pfRecordedLimit = PAGE_SIZE;
  const root = document.getElementById('pfRoot');

  const solo    = _pfSolo();
  const data    = _pfData();
  const keepIds = pfFilteredGameIds();
  const games   = data.games.filter(g => keepIds.has(g.id));
  const mine    = data.players.filter(p => keepIds.has(p.game_id) && p.nickname === pfNick);

  const wins   = mine.filter(p => p.is_winner).length;
  const nGames = mine.length;
  const winPct = nGames ? Math.round((wins / nGames) * 100) : 0;

  // Longest run of consecutive wins, chronological, within the current filter.
  const atById = {};
  for (const g of data.games) atById[g.id] = g.played_at;
  let bestStreak = 0, streakRun = 0;
  for (const p of [...mine].sort((a, b) => new Date(atById[a.game_id]) - new Date(atById[b.game_id]))) {
    if (p.is_winner) { streakRun++; if (streakRun > bestStreak) bestStreak = streakRun; }
    else streakRun = 0;
  }
  // The loop ends on the latest game, so streakRun is the current streak. When it
  // equals the best one the player is on their record run right now: only said
  // for a period that reaches today (All time, this year, this month).
  const { to_ts } = period.range();
  const reachesToday = !to_ts || new Date(to_ts) > new Date();
  const onBestStreak = reachesToday && bestStreak > 0 && streakRun === bestStreak;
  // On fire: the avatar's ring turns gold with the Wins (streak) box.
  pfOnFire = onBestStreak;
  document.getElementById('pfAvatar')?.classList.toggle('on-fire', pfOnFire);

  // Δ Wins (chanceDelta, stats-table.js): each game by its number of players,
  // shown from the % Wins minimum, as on the Leaderboard. Not on Solo.
  const seatsIn = {};
  for (const p of data.players) seatsIn[p.game_id] = (seatsIn[p.game_id] || 0) + 1;
  const chance = { wins, exp: 0, vari: 0 };
  for (const p of mine) { const k = seatsIn[p.game_id]; if (k >= 2) { chance.exp += 1 / k; chance.vari += 1 / k * (1 - 1 / k); } }
  const chanceBox = nGames >= MIN_GAMES_FOR_PCT
    ? { chance: fmtChance(chanceDelta(chance)) }
    : { chanceTitle: t('Shown from {n} games.', { n: MIN_GAMES_FOR_PCT }) };

  const avgDur   = avg(games.map(g => g.duration_minutes));
  // Solo: the rounds of the games won (a lost one runs to its last round).
  const wonIds   = solo && soloWonIds(mine);
  const avgTurns = avg((solo ? games.filter(g => wonIds.has(g.id)) : games).map(g => g.num_turns));

  setAchievementsContext({
    ach: pfAch, chars: pfAllChars, boxInfo: pfBoxInfo, global: pfGlobal,
    title: pfNick ? `${t('Achievements')} | ${pfNick}` : t('Achievements'),
  });
  // All-time sections, shown whatever the filters (not on Solo).
  const own     = solo || pfDvMode;   // a world of its own: no all-time sections
  const achHTML = own ? '' : `<div id="pfAch">${_achievementsHTML()}</div>`;

  const soloHint = solo ? soloHintHTML() : pfDvMode ? _dvSplitHTML(data, mine) : '';
  const friends  = own ? '' : _friendsSectionHTML();
  const tours    = own ? '' : _tournamentsSectionHTML();

  // The games, under everything else, in two lists (_renderGamesList): those
  // they played, a villain claimed whoever recorded them, then those they
  // recorded without playing. The location filter's pill heads the first.
  const playedIds = new Set(mine.map(p => p.game_id));
  const nRecorded = games.filter(g => !playedIds.has(g.id)).length;
  const locPill   = pfLocationFilter ? locationFilterPillHTML(pfLocationFilter, 'pfClearLocationFilter') : '';
  const gamesSection = `
    ${nGames ? `<div class="pf-games-header">
      <span class="pf-games-title">${t('Games')}</span>
      ${locPill}
      <button class="pill${pfWinsOnly ? ' on' : ''}" id="pfWinsOnlyBtn" onclick="pfToggleWinsOnly()" type="button">${t('Wins only')}</button>
    </div>
    <div class="games-list" id="pfGamesList"></div>` : ''}
    ${nRecorded ? `<div class="pf-games-header">
      <span class="pf-games-title">${t('Recorded, not played')}</span>
      ${nGames ? '' : locPill}
    </div>
    <div class="games-list" id="pfRecordedList"></div>` : ''}`;

  // Only games they recorded without playing: no stats, just those.
  if (!nGames && !solo && nRecorded) {
    root.innerHTML = `${friends}${achHTML}${tours}${gamesSection}`;
    _renderGamesList(keepIds);
    return;
  }

  // No games: the sentence takes the place of the stats, the filters stay. A
  // player who never played has no achievements to show either.
  if (!nGames) {
    root.innerHTML = solo && !pfSolo.games.length
      ? soloHint + emptyStateHTML('⚔️', t('No solo games yet'), t("{nick} hasn't recorded any solo games.", { nick: _esc(pfNick) }))
      : data.games.length || solo
      ? `${soloHint}${emptyStateHTML('🔍', t('No games for this filter'), t('Try adjusting the filters.'))}
        ${friends}
        ${achHTML}
        ${tours}`
      : emptyStateHTML('⚔️', t('No games yet'), t("{nick} hasn't played any recorded games.", { nick: _esc(pfNick) })) + tours;
    return;
  }

  // Character tally
  // Each villain's games and wins, and for Δ Wins its chances: 1/k a game at k
  // players (seatsIn, the summary's).
  const charMap = {};
  for (const p of mine) {
    if (!charMap[p.character]) charMap[p.character] = { character: p.character, games: 0, wins: 0, exp: 0, vari: 0 };
    const r = charMap[p.character], k = seatsIn[p.game_id];
    r.games++;
    if (p.is_winner) r.wins++;
    if (k >= 2) { r.exp += 1 / k; r.vari += 1 / k * (1 - 1 / k); }
  }
  const charRows = Object.values(charMap);
  // Δ Wins first (not on Solo), % Wins the default; Δ Wins ranks a villain
  // from the % Wins minimum (one win at a table of 5 is already +2.0), the
  // others under the divider.
  const mode = solo && pfMode === 'chance' ? 'pct' : pfMode;
  const minGames = mode === 'chance' ? MIN_GAMES_FOR_PCT : 0;

  root.innerHTML = `
    ${soloHint}
    <div class="summary">
      ${summaryBoxesHTML({ games: nGames, wins, dur: avgDur, turns: avgTurns, solo, streak: bestStreak, hot: onBestStreak, ...chanceBox })}
    </div>

    ${statModeSegHTML(mode, 'pfSetMode', { chance: !solo })}
    ${statModeHintHTML(mode)}
    ${mode === 'chance' ? chanceHintHTML() : ''}
    ${mode === 'chance' && charRows.some(r => r.games < minGames) ? `<p class="results-hint">${t('Ranked only with at least {n} games.', { n: minGames })}</p>` : ''}

    ${renderStatTableHTML(charRows, {
      mode,
      minGames,
      headLabel:   t('Villain'),
      getKey:      r   => r.character,
      getName:     villainName,
      getNameHTML: villainNameInline,
      getHref:     key => `villains.html?vil=${encodeURIComponent(key)}`,
      getIdentity: key => charImgHTML(key),
      getSub:      key => pfCharBoxMap[key],
      getSubHref:  key => pfCharBoxMap[key] ? `villains.html?box=${boxAnchorId(pfCharBoxMap[key])}` : '',
      wrapClass:   'mb-1-25',
    })}

    ${friends}

    ${achHTML}

    ${tours}

    ${gamesSection}
  `;

  _renderGamesList(keepIds);
}

let _pfScrollToId = null;

// Both lists of games (render): played (Wins only applies) and recorded
// without playing, each PAGE_SIZE at a time.
function _renderGamesList(keepIds = pfFilteredGameIds()) {
  const data   = _pfData();
  const games  = data.games.filter(g => keepIds.has(g.id));
  const mine   = data.players.filter(p => p.nickname === pfNick);
  const played = new Set(mine.map(p => p.game_id));
  const won    = new Set(mine.filter(p => p.is_winner).map(p => p.game_id));
  // Pre-group players by game_id so each card is an O(1) lookup, not an O(n) scan.
  const byGame = {};
  for (const p of data.players) (byGame[p.game_id] ||= []).push(p);
  pfDisplayLimit  = _fillGamesList('pfGamesList', games.filter(g => played.has(g.id) && (!pfWinsOnly || won.has(g.id))), byGame, pfDisplayLimit, pfLoadMore);
  pfRecordedLimit = _fillGamesList('pfRecordedList', games.filter(g => !played.has(g.id)), byGame, pfRecordedLimit, pfLoadMoreRecorded);

  if (_pfScrollToId) {
    const target = _pfScrollToId;
    _pfScrollToId = null;
    requestAnimationFrame(() => {
      document.getElementById(`pf-game-${target}`)?.scrollIntoView({ block: 'center' });
    });
  }
}

// One list's cards, up to `limit`, then Load more (onMore); returns the
// limit, grown to reach the game being returned to (_pfScrollToId).
function _fillGamesList(id, games, byGame, limit, onMore) {
  const list = document.getElementById(id);
  if (!list) return limit;
  if (_pfScrollToId) {
    const idx = games.findIndex(g => g.id === _pfScrollToId);
    if (idx >= limit) limit = Math.ceil((idx + 1) / PAGE_SIZE) * PAGE_SIZE;
  }
  const visible = games.slice(0, limit);
  list.innerHTML = '';
  for (const g of visible) list.appendChild(buildProfileCard(g, sortGamePlayers(byGame[g.id] || [])));
  layoutGameCardMeta(list);
  if (games.length > visible.length) appendLoadMore(list, onMore);
  return limit;
}

function pfLoadMore() {
  pfDisplayLimit += PAGE_SIZE;
  _renderGamesList();
}
function pfLoadMoreRecorded() {
  pfRecordedLimit += PAGE_SIZE;
  _renderGamesList();
}
function buildProfileCard(g, gp) {
  const role    = gameUserRole(g, gp, getCurrentUser());
  const actions = role.isParticipant ? `
    <div class="card-actions">
      <a class="btn btn-ghost btn-sm" href="claim.html?game=${g.id}" onclick="pfRememberReturn('${g.id}')">${t('Open')}</a>
      ${role.isCreator ? `<button class="btn btn-danger btn-sm" onclick="pfDeleteGame('${g.id}')">${t('Delete')}</button>` : ''}
    </div>` : '';
  const me = getCurrentUser();
  const card = buildGameCard(g, gp, { isSelf: p => me && p.user_id === me.id, actions, onLocationClick: pfSetLocationFilter, layout: 'rows', soloLabel: !_pfSolo() });
  card.id = `pf-game-${g.id}`;   // so we can scroll back to it after opening a game
  return card;
}

// ── GAME ACTIONS ──────────────────────────────────────────────────────────────

// Remember which game we're opening so we can scroll back to it on return.
function pfRememberReturn(id) {
  try { sessionStorage.setItem('pfReturnGameId', id); } catch (_) {}
}

function pfDeleteGame(id) {
  openConfirmSheet({
    id:           'pfDeleteGameOverlay',
    title:        t('Delete game?'),
    bodyHTML:     `<p class="confirm-text">${t('This will permanently delete the game and all player records. This action cannot be undone.')}</p>`,
    confirmLabel: t('Delete game'),
    danger:       true,
    onConfirm:    () => _pfDeleteGame(id),
  });
}

async function _pfDeleteGame(id) {
  const { error } = await db.from('games').delete().eq('id', id);
  if (error) { alert(error.message); return; }
  await load();
}

// ── SHARE PROFILE QR ─────────────────────────────────────────────────────────

function showProfileQR() {
  if (!pfNick) return;
  const title = document.getElementById('pfQrTitle');
  if (title) title.textContent = t('Share {nick}', { nick: pfNick });
  showQRModal(shareUrl(`players.html?nick=${encodeURIComponent(pfNick)}`), 'pfQrCode', 'pfQrOverlay');
}

function closeProfileQR() {
  closeOverlay('pfQrOverlay');
}

// The achievement detail overlay handlers (_showAchDetail / _showBoxDetail /
// _showGlobalDetail / _closeAchOverlay) are shared from achievements.js and read
// the context set via setAchievementsContext() in render().

// ── BOOT ──────────────────────────────────────────────────────────────────────
init();
