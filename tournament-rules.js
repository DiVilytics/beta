// ── TOURNAMENT RULES ──────────────────────────────────────────────────────────
// The rules of a tournament (tournaments.js), each kind a registry keyed by the
// id the database stores (tournaments.table_split, .pairing, .scoring, .bye,
// .play_order): a new
// option is one entry here plus its translations, no database change. The
// database keeps the facts (who sat where, with which villain, in which place)
// and checks every draw; points and standings are computed here from the facts.
// Draws use the browser's cryptographic random source (as the solo die does).
// Depends on t (lang.js) and LOCALE (lang.js).
//
//   TOURNAMENT_SPLITS[id]         { name, hint, sizes(n, size) }: the table
//                                 sizes of a stage (1 = a bye)
//   TOURNAMENT_PAIRINGS[id]       { name, hint, tables(players, ctx) }: the
//                                 stage's tables, [[playerId, ...], ...]
//   TOURNAMENT_SCORINGS[id]       { name, hint, points(place, n, size, seat, tour) }
//   TOURNAMENT_BYES[id]           { name, hint, points(win) }: a bye's points
//   TOURNAMENT_PLAY_ORDERS[id]    { name, hint, order(table, ctx) }
//   TOURNAMENT_TIEBREAKS[id]      { name, hint, value(row), note(row) }; a
//                                 tournament's, in its order: tournamentTiebreaks(tour)
//   TOURNAMENT_VILLAIN_REPEATS[id] { name, hint }: avoid | allow (villain_repeats)
//
//   tournamentSplit(n, size, split)          the table sizes of a stage
//   tournamentStandings(tour, tables, opts)  the ranking, from saved tables
//   tournamentDrawStage(tour, players, tables)  the next stage's tables, play
//                                            order included (start: no tables)
//   tournamentPlaying(players, stage, tour, tables)  who plays a stage (late ones
//                                            once joined; a knockout's: who advanced)
//   TOURNAMENT_FORMATS[id]                   { name, hint }: points | knockout
//   tournamentIsLastTable(tour, stage)       the final table's stage, or a knockout's last
//   tournamentIsKnockout(tour), tournamentKoTables(tour, stage), tournamentKoMin(tour),
//   tournamentKoMax(tour), tournamentKoValid(size, advance, stages),
//   tournamentKoStartSizes(tour, n)          the knockout format's bracket
//   tournamentStageVillains(tour, tables, before) a stage's villains, for its tables
//   tournamentVillainsFit(pool, sizes)       whether tables of these sizes can all
//                                            have different villains from the pool
//   tournamentPoolCopies(pool)               { villain: copies }
//   TOURNAMENT_VILLAIN_MATCHES[id]           { name, hint }: any | pace | pace-plus (villain_match)
//   tournamentRedrawVillains(tour, stage, before, ids, paceOf)
//                                            new villains for some seats of a drawn stage
//   tournamentDrawFinal(tour, players, tables) the final table, when there is one
//   tournamentLastStage(tour)                the last stage (null: open, not ended)
//   tournamentIsFinal(tour, stage)           whether a stage is the final table's
//   tournamentMoreStages(tour)               whether a stage can still be drawn
//   fmtTournamentPoints(p)                   "1.5" / "1,5"
//
// A tour is a tournaments row ({ format ('points' | 'knockout'), advance (a
// knockout's: how many advance from each table), table_size, stages (null: open), ended_stage
// (the stages ended there, early), pairing, scoring,
// villain_pool: a villain once per copy at hand }); a table is { stage, saved_at, seats: [{ player_id,
// position, character, place, minutes, round, dropped }] }; a player is a
// tournament_players row ({ id, name, user_id, withdrawn_after, joined_stage
// (a late player: the first stage they play) }): players are
// their ids here, claimed or not.

// ── Stages ───────────────────────────────────────────────────────────────────
// Stages: a number, or open (null: drawn one after the other, up to
// TN_OPEN_STAGES, until an organizer ends them). The stages can end early,
// after any stage (ended_stage): Draw the final, or End tournament without one.

const TN_OPEN_STAGES = 50;
const tournamentLastStage = tour => tour.ended_stage ?? tour.stages ?? null;
const tournamentIsFinal = (tour, stage) => { const last = tournamentLastStage(tour); return last != null && stage > last; };
const tournamentMoreStages = tour => !tour.finished_at && tour.ended_stage == null && tour.current_stage > 0
  && tour.current_stage < (tour.stages ?? TN_OPEN_STAGES);

// ── Knockout ─────────────────────────────────────────────────────────────────
// A fixed bracket: table size T, the top P of each table advance (P divides T)
// and F stages, the last one the final. Each stage has (T/P)^(F - stage)
// tables; table j takes those who advanced from tables (j - 1)·T/P + 1 …
// j·T/P before it (table_no). Stage 1 is drawn at random, with empty seats
// spread out when fewer than T × (T/P)^(F - 1) play (at least P + 1 a table).

const TOURNAMENT_FORMATS = {
  points:   { name: 'Points',   hint: 'Every stage, everyone still in plays and scores points by their place; the standings decide.' },
  knockout: { name: 'Knockout', hint: 'A bracket: the top of each table go on to the next stage, down to the final.' },
};
const tournamentIsKnockout = tour => tour?.format === 'knockout';
// The tournament's last table: the final table's stage, or a knockout's last.
const tournamentIsLastTable = (tour, stage) => tournamentIsFinal(tour, stage) || (tournamentIsKnockout(tour) && stage === tour.stages);
const _tnKoGroup = tour => tour.table_size / tour.advance;   // the tables that feed one
const tournamentKoTables = (tour, stage) => _tnKoGroup(tour) ** (tour.stages - stage);
const tournamentKoMax = tour => tour.table_size * tournamentKoTables(tour, 1);
const tournamentKoMin = tour => (tour.advance + 1) * tournamentKoTables(tour, 1);
// Whether a knockout's T, P and F make a bracket (and how many play it, at
// most): P divides T, below it, 2 stages or more.
const tournamentKoValid = (size, advance, stages) => advance >= 1 && advance < size && size % advance === 0 && stages >= 2;
// Stage 1's tables for n players: as even as they come.
const tournamentKoStartSizes = (tour, n) => _tnEvenSizes(n, tournamentKoTables(tour, 1));

// A knockout stage's tables in bracket order (an empty one keeps its place).
function _tnKnockoutTables(tour, players, tables, stage) {
  const n = tournamentKoTables(tour, stage);
  if (stage === 1) {
    const ids = _tnShuffle(tournamentPlaying(players, 1).map(p => p.id));
    let i = 0;
    return _tnShuffle(tournamentKoStartSizes(tour, ids.length).map(m => ids.slice(i, i += m)));   // the larger tables anywhere in the bracket
  }
  const playing = new Set(tournamentPlaying(players, stage, tour, tables).map(p => p.id));
  const k = _tnKoGroup(tour);
  const prev = tables.filter(tb => tb.stage === stage - 1).sort((a, b) => a.table_no - b.table_no);
  return Array.from({ length: n }, (_, j) => prev.filter(tb => Math.floor((tb.table_no - 1) / k) === j)
    .flatMap(tb => [...tb.seats].sort((a, b) => (a.place ?? 99) - (b.place ?? 99)).map(s => s.player_id))
    .filter(id => playing.has(id)));
}

// A knockout's ranking: whoever went furthest first, then by their place at
// their last table (a shared rank for the same stage and place). Rows as
// tournamentStandings' (no points): { player_id, points: 0, firsts, played,
// byes, opponents: 0, reached, place, rank }.
function _tnKnockoutRanking(tour, tables, players, stage) {
  const rows = new Map();
  const row = id => rows.get(id) || rows.set(id, { player_id: id, points: 0, firsts: 0, played: 0, byes: 0, opponents: 0, reached: 0, place: null }).get(id);
  for (const p of players) row(p.id);
  for (const tb of tables.filter(x => x.saved_at && x.stage <= stage)) {
    for (const s of tb.seats) {
      const r = row(s.player_id);
      if (tb.seats.length === 1) r.byes++;
      else if (!tournamentTableNotPlayed(tb)) { r.played++; if (s.place === 1) r.firsts++; }
      if (tb.stage >= r.reached) { r.reached = tb.stage; r.place = s.place; }
    }
  }
  const cmp = (a, b) => b.reached - a.reached || (a.place ?? 99) - (b.place ?? 99);
  const sorted = [...rows.values()].sort(cmp);
  sorted.forEach((r, i) => { r.rank = i && cmp(sorted[i - 1], r) === 0 ? sorted[i - 1].rank : i + 1; });
  return sorted;
}

// ── Random ───────────────────────────────────────────────────────────────────

function _tnRandInt(n) {
  // Uniform in 0…n-1, without the modulo bias.
  const max = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= max);
  return buf[0] % n;
}

function _tnShuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = _tnRandInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ── Table sizes ──────────────────────────────────────────────────────────────
// sizes(n, size): the tables of a stage for n players, largest first, a bye
// (a table of 1) last.

const TOURNAMENT_SPLITS = {
  // As few tables as the size allows, as balanced as possible: 14 at 4 → 4, 4, 3,
  // 3; 5 at 4 → 3, 2. Only tables of 2 can leave one player alone (a bye).
  even: {
    name: 'Balanced',
    hint: 'As many tables as needed, as balanced as possible (9 players at tables of 4: 3, 3, 3).',
    sizes: (n, size) => _tnEvenSizes(n, Math.ceil(n / size)),
  },
  // Every table full; whoever is left has a bye (9 at 4 → 4, 4, 1; up
  // to size - 1 byes). Fewer players than a table: they all play together.
  full: {
    name: 'Full',
    hint: 'Every table full, the players left over have a bye (9 players at tables of 4: 4, 4, 1).',
    sizes(n, size) {
      const k = Math.floor(n / size);
      if (!k) return [n];
      return [...Array(k).fill(size), ...Array(n % size).fill(1)];
    },
  },
};

// n players at k tables, as even as they come, the larger first (10 at 3: 4, 3, 3).
function _tnEvenSizes(n, k) {
  const base = Math.floor(n / k), extra = n % k;
  return Array.from({ length: k }, (_, i) => base + (i < extra ? 1 : 0));
}

function tournamentSplit(n, size, split = 'even') {
  if (n < 1) return [];
  return (TOURNAMENT_SPLITS[split] || TOURNAMENT_SPLITS.even).sizes(n, size);
}

// Seats the players, given in pairing order (best first), at the stage's
// tables: the byes first go to whoever had the fewest so far (the last in the
// order among them), then the others fill the tables in order.
function _tnSeat(order, { size, split, byes }) {
  const sizes = tournamentSplit(order.length, size, split);
  const byeCount = sizes.filter(x => x === 1).length;
  const sitOut = order.map((id, i) => ({ id, i, b: byes.get(id) || 0 }))
    .sort((a, b) => a.b - b.b || b.i - a.i).slice(0, byeCount).map(x => x.id);
  const rest = order.filter(id => !sitOut.includes(id));
  const tables = [];
  let i = 0;
  for (const n of sizes.filter(x => x > 1)) { tables.push(rest.slice(i, i + n)); i += n; }
  return [...tables, ...sitOut.map(id => [id])];
}

// ── History ──────────────────────────────────────────────────────────────────

// Over the given tables: who met whom (how many times), who had a bye, and
// where each player sat (0 = first, 1 = last, at any table size; byes aside).
function _tnHistory(tables) {
  const met = new Map(), byes = new Map(), seats = new Map();
  for (const tb of tables) {
    const ids = tb.seats.map(s => s.player_id);
    if (ids.length === 1) byes.set(ids[0], (byes.get(ids[0]) || 0) + 1);
    else for (const s of tb.seats) (seats.get(s.player_id) || seats.set(s.player_id, []).get(s.player_id)).push(s.position / (ids.length - 1));
    for (const a of ids) {
      if (!met.has(a)) met.set(a, new Map());
      for (const b of ids) if (a !== b) met.get(a).set(b, (met.get(a).get(b) || 0) + 1);
    }
  }
  return { met, byes, seats };
}

// How many pairs at the same table already met (each meeting counted).
function _tnRematches(table, met) {
  let n = 0;
  for (let i = 0; i < table.length; i++)
    for (let j = i + 1; j < table.length; j++) n += met.get(table[i])?.get(table[j]) || 0;
  return n;
}


// ── Pairing ──────────────────────────────────────────────────────────────────
// tables(players, ctx): players are the ids of those still playing; ctx is
// { size, split, stage (the one being drawn), standings (tournamentStandings
// rows), met, byes }. Returns the tables, play order not yet drawn.

const TN_RANDOM_TRIES = 200;
const TOURNAMENT_PAIRINGS = {
  // At random, avoiding rematches: of up to TN_RANDOM_TRIES shuffles, the one
  // with the fewest players at a table who already met (the first with none).
  random: {
    name: 'Random',
    hint: 'New random tables every stage, avoiding rematches where possible.',
    tables(players, ctx) {
      let best = null, bestCost = Infinity;
      for (let i = 0; i < TN_RANDOM_TRIES && bestCost > 0; i++) {
        const tables = _tnSeat(_tnShuffle(players), ctx);
        const cost = tables.reduce((n, tb) => n + _tnRematches(tb, ctx.met), 0);
        if (cost < bestCost) { best = tables; bestCost = cost; }
      }
      return best;
    },
  },
  swiss: {
    name: 'Swiss',
    hint: 'Stage 1 at random, then players with similar points at the same table, avoiding rematches where possible.',
    tables(players, ctx) {
      if (ctx.stage === 1) return TOURNAMENT_PAIRINGS.random.tables(players, ctx);
      // By standing, ties in random order: the leaders together.
      const rank = new Map(ctx.standings.map(r => [r.player_id, r.rank]));
      const order = _tnShuffle(players).sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9));
      const tables = _tnSeat(order, ctx);
      // Then swaps between neighboring tables while they cut the rematches.
      for (let pass = 0, better = true; better && pass < 20; pass++) {
        better = false;
        for (let ti = 0; ti + 1 < tables.length; ti++) {
          const A = tables[ti], B = tables[ti + 1];
          if (A.length === 1 || B.length === 1) continue;   // the bye stays put
          for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) {
            const before = _tnRematches(A, ctx.met) + _tnRematches(B, ctx.met);
            [A[i], B[j]] = [B[j], A[i]];
            if (_tnRematches(A, ctx.met) + _tnRematches(B, ctx.met) < before) better = true;
            else [A[i], B[j]] = [B[j], A[i]];
          }
        }
      }
      return tables;
    },
  },
};

// ── Scoring ──────────────────────────────────────────────────────────────────
// points(place, n, size, seat, tour): what place (1 = first) at a table of n
// players scores (n ≥ 2), size being the tournament's largest table.
// seat.dropped: the place was a drop (the last free one when they left). A
// bye (n = 1) is TOURNAMENT_BYES' (tournamentSeatPoints).

const TOURNAMENT_SCORINGS = {
  borda: {
    name: 'Borda count',
    hint: '1st scores the most, then one point less per place, down to 0 for last; a smaller table scales to the largest.',
    points(place, n, size) {
      return (n - place) / (n - 1) * (size - 1);
    },
  },
  // The organizer's points for each place at every table size (custom_points,
  // tournamentCustomRows).
  custom: {
    name: 'Custom',
    hint: 'Your points for each place, at every table size.',
    points(place, n, size, seat, tour) {
      const row = tournamentCustomRows(tour)[n];
      return row ? row[place - 1] : 0;
    },
  },
};

// Custom scoring, the smaller tables' rows filled from the largest table's:
// 'ends' keeps 1st's and last's points and spreads the places in between
// along the row (5 3 1 0 at 4 → 5 2 0 at 3, 5 0 at 2); 'average' keeps the
// average, each place scoring the average of the largest table's places it
// stands for (5 3 1 0 → 4.5 2 0.25 at 3, 4 0.5 at 2).
const TOURNAMENT_CUSTOM_FILLS = {
  ends: {
    name: 'Same win',
    row(top, n) {
      return Array.from({ length: n }, (_, i) => {
        const at = i / (n - 1) * (top.length - 1), lo = Math.floor(at), hi = Math.ceil(at);
        return top[lo] + (at - lo) * (top[hi] - top[lo]);
      });
    },
  },
  average: {
    name: 'Same average',
    row(top, n) {
      const span = top.length / n;
      return Array.from({ length: n }, (_, i) => {
        let sum = 0;
        top.forEach((v, j) => { sum += v * Math.max(0, Math.min(j + 1, (i + 1) * span) - Math.max(j, i * span)); });
        return sum / span;
      });
    },
  },
};

// A filled row, rounded to hundredths (what the form shows and saves).
function tournamentCustomFill(top, n, fill) {
  return (TOURNAMENT_CUSTOM_FILLS[fill] || TOURNAMENT_CUSTOM_FILLS.ends).row(top, n).map(v => Math.round(v * 100) / 100);
}

// custom_points: the rows one after the other, the largest table's first,
// then one player fewer each, down to 2 (at 4: 4 + 3 + 2 numbers), 1st first
// in each. Only the largest table's row (the tournaments before 2026-10-15):
// the others keep 1st and last. → { n: row }
function tournamentCustomRows(tour) {
  const flat = (tour?.custom_points || []).map(Number), size = tour?.table_size || flat.length;
  const rows = {};
  if (flat.length < 2) return rows;
  if (flat.length === size) {
    for (let n = size; n >= 2; n--) rows[n] = n === size ? flat : TOURNAMENT_CUSTOM_FILLS.ends.row(flat, n);
    return rows;
  }
  let at = 0;
  for (let n = size; n >= 2; n--) { rows[n] = flat.slice(at, at + n); at += n; }
  return rows;
}

// A table's points, 1st to last (the form's preview of a custom scoring).
function tournamentPointsRow(tour, n) {
  const scoring = TOURNAMENT_SCORINGS[tour.scoring] || TOURNAMENT_SCORINGS.borda;
  return Array.from({ length: n }, (_, i) => scoring.points(i + 1, n, tour.table_size, {}, tour));
}

// What a bye scores, measured on a full table (the tournament's table size),
// whatever the stage's tables: its 1st place's points (win) and its last's
// (last: 0 with Borda count, maybe more with Custom). Never a 1st place for
// the tiebreaks.
const TOURNAMENT_BYES = {
  last: { name: 'Last',       hint: 'A bye scores what last place does at a full table.', points: (win, last) => last },
  half: { name: 'Half a win', hint: 'A bye scores halfway between last and 1st place at a full table.', points: (win, last) => (win + last) / 2 },
  win:  { name: 'A win',      hint: 'A bye scores what 1st place does at a full table (as in Swiss chess).', points: (win, last) => win },
};

// What a seat scored: its place at its table (n players), or the bye's.
function tournamentSeatPoints(tour, n, seat) {
  const scoring = TOURNAMENT_SCORINGS[tour.scoring] || TOURNAMENT_SCORINGS.borda;
  if (n === 1) {
    const full = tour.table_size;   // the reference: a full table
    const win  = scoring.points(1, full, full, {}, tour), last = scoring.points(full, full, full, {}, tour);
    return (TOURNAMENT_BYES[tour.bye] || TOURNAMENT_BYES.last).points(win, last);
  }
  return scoring.points(seat.place, n, tour.table_size, seat, tour);
}

// ── Final table ──────────────────────────────────────────────────────────────
// The final table, an on / off option drawn like the rules.
const TN_FINAL = {
  off: { name: 'Off', hint: 'The standings after the last stage are the final ranking.' },
  on:  { name: 'On',  hint: 'After the last stage, the top of the standings play one final table, which decides the top places.' },
};

// ── Play order ───────────────────────────────────────────────────────────────
// order(table, ctx): a table's players in their play order; ctx.seats maps a
// player to where they sat so far (0 = first, 1 = last, at any table size),
// ctx.size is the largest table.

const TOURNAMENT_PLAY_ORDERS = {
  random: {
    name: 'Random',
    hint: 'A new random play order at every table.',
    order: table => _tnShuffle(table),
  },
  // Every seat in turn: of all a table's orders (up to 720), the one where the
  // players sit least where they already sat (each repeat counts); among those,
  // the one where whoever sat later so far, on average, plays earlier. Seats
  // compare across table sizes by where they fall between first and last.
  rotation: {
    name: 'Rotation',
    hint: 'Everyone takes turns at every seat: the order with the fewest players back in a seat they already had.',
    order(table, { seats, size }) {
      const n = table.length;
      if (n < 2) return table;
      const bucket = x => Math.round(x * (size - 1));   // 0 (first) … size - 1 (last)
      const sat = id => (seats.get(id) || []).map(bucket);
      const avg = id => { const l = seats.get(id) || []; return l.length ? l.reduce((a, b) => a + b) / l.length : 0.5; };
      const repeats = order => order.reduce((sum, id, i) => sum + sat(id).filter(b => b === bucket(i / (n - 1))).length, 0);
      // How far each sits from the opposite of their average so far.
      const spread  = order => order.reduce((sum, id, i) => sum + (i / (n - 1) - (1 - avg(id))) ** 2, 0);
      let best = null, bestCost = Infinity, bestSpread = Infinity;
      const permute = (done, rest) => {
        if (!rest.length) {
          const c = repeats(done), d = spread(done);
          if (c < bestCost || (c === bestCost && d < bestSpread - 1e-9)) { best = done; bestCost = c; bestSpread = d; }
          return;
        }
        rest.forEach((id, i) => permute([...done, id], [...rest.slice(0, i), ...rest.slice(i + 1)]));
      };
      permute([], _tnShuffle(table));   // ties: the first found, at random
      return best;
    },
  },
};

// ── Database answers ─────────────────────────────────────────────────────────
// The tournament functions' error codes, shown by both tournament pages.
const TN_ERRORS = {
  not_organizer:          'Only an organizer can do this.',
  already_started:        'The tournament has already started.',
  too_few_players:        'A tournament needs at least 2 players.',
  too_many_players:       'Too many players for this knockout: Edit tournament changes its table size or stages.',
  invalid_pool:           'The draw pool needs at least as many copies of villains as there are players.',
  invalid_villains:       "The villains couldn't be drawn. Try again.",
  invalid_tables:         "The tables couldn't be drawn. Try again.",
  name_claimed:           'Someone else just claimed this name.',
  already_in_tournament:  'You already have a name in this tournament.',
  no_profile:             'You need a nickname first.',
  not_your_name:          "This name isn't yours to release.",
  not_running:            "The tournament isn't running.",
  stage_not_done:         'Every table of this stage has to be saved first.',
  table_not_saved:        'Only a saved table can be edited.',
  not_at_table:           'Only the players at this table who claimed their name, or an organizer, can record it.',
  table_taken:            'Another phone is already recording this table.',
  not_recorder:           'Another phone records this table now.',
  table_saved:            'This table has already been saved.',
  result_entered:         'An organizer has already entered this table\'s result: discard the game on this phone.',
  invalid_results:        'Every villain needs a place before saving.',
  stage_has_games:        'A game of this stage is already saved: its draw can no longer be undone.',
  wrong_code:             'This link can\'t claim names: scan the tournament\'s QR code from an organizer.',
  no_table:               'This table no longer exists: its stage was drawn again, or the tournament was deleted. Discard the game on this phone.',
  saved_from_phone:       'This table was just saved from the phone recording it.',
  tournament_locked:      'A game has started: only the name and the date can change.',
  needs_redraw:           'The players change only with stage 1 drawn again.',
  invalid_players:        'Every player needs a name.',
  last_organizer:         'A tournament needs at least one organizer.',
  wrong_organizer_code:   'This QR code can\'t make you an organizer any more: ask an organizer for the Organizer QR again.',
  nothing_to_edit:        'Every table of this stage has started: its draw can no longer change.',
  no_tournament:          'This tournament no longer exists.',
};
function _tnErrorMsg(error) {
  if (error?.code === '23505') return t('There is already a player with this name.');
  return TN_ERRORS[error?.message] ? t(TN_ERRORS[error.message]) : (error?.message || '');
}

// ── Villains ─────────────────────────────────────────────────────────────────

// Villains at a table: any, or of the same pace (tournaments.villain_match).
const TOURNAMENT_VILLAIN_MATCHES = {
  any:  { name: 'Any',       hint: 'Any villains at a table.' },
  pace: { name: 'Same pace', hint: 'Every table\'s villains of one pace, as the pool allows (else the neighboring paces).' },
  // The beta's (the release draws it as Any until it has it).
  'pace-plus': { name: 'Same pace+', hint: 'Every table\'s villains of one pace or its neighbors (yellow: green, yellow, orange), as the pool allows.', beta: true },
};
// Same pace+: a table's pace takes its neighbors too.
const _tnPacePlus = tour => tour?.villain_match === 'pace-plus';
// A villain a player already played: avoided while the pool allows, or not.
const TOURNAMENT_VILLAIN_REPEATS = {
  avoid: { name: 'Avoid', hint: 'Nobody gets a villain they already played, while the pool allows it.' },
  allow: { name: 'Allow', hint: 'The villains are drawn without looking at who already played them.' },
};
const TN_PACES = ['green', 'yellow', 'orange', 'red'];
// How far apart two paces are (0 the same, 1 neighbors); a villain with no
// pace is a neighbor of every pace.
const _tnPaceGap = (a, b) => (!a || !b) ? 1 : Math.abs(TN_PACES.indexOf(a) - TN_PACES.indexOf(b));

// Each table's pace, from the pool (Same pace): the tables, largest first
// (equal ones in random order), each take the pace with the most different
// villains still free, among those with enough for the whole table (else the
// one with the most); its villains are then counted as taken, the ones with
// the most copies left first, so the next tables see what's really left.
// paceOf: villain → pace. Returns a pace per table (null: no pace in the pool).
// plus (Same pace+): a pace's villains are its own and its neighbors'.
function _tnTablePaces(tables, copies, paceOf, plus = false) {
  const left = { ...copies };
  const out = new Array(tables.length).fill(null);
  const order = _tnShuffle(tables.map((tb, i) => i)).sort((a, b) => tables[b].length - tables[a].length);
  for (const ti of order) {
    const n = tables[ti].length;
    const free = pace => Object.keys(left).filter(v => left[v] > 0 && (plus ? _tnPaceGap(pace, paceOf[v]) <= 1 : paceOf[v] === pace));
    const options = _tnShuffle(TN_PACES).map(p => ({ p, free: free(p) })).filter(o => o.free.length);
    if (!options.length) continue;
    const fits = options.filter(o => o.free.length >= n);
    const pick = (fits.length ? fits : options).sort((a, b) => b.free.length - a.free.length)[0];
    out[ti] = pick.p;
    pick.free.sort((a, b) => left[b] - left[a]).slice(0, n).forEach(v => left[v]--);
  }
  return out;
}

// The pool names a villain once per copy at hand (Ursula twice: two copies).
function tournamentPoolCopies(pool) {
  const copies = {};
  for (const v of pool || []) copies[v] = (copies[v] || 0) + 1;
  return copies;
}

// A stage's villains, drawn once its tables are (each table a list of player
// ids, a bye a table of one), as a min-cost flow: player → (table, villain) →
// villain → end, the (table, villain) step letting one copy at most to a table
// and the villain step its copies. So no table has the same villain twice and
// no villain is played more often than its copies; among those draws, the
// cheapest: a second copy of a villain in the stage costs most (TN_DUP_COST,
// a third twice as much: no duplicate when distinct villains are enough, and
// as few as possible otherwise), then a villain the player already played
// (none repeats while the pool allows), then the villains played most so far,
// then chance. With table paces (Same pace), a villain off its table's pace
// costs after duplicates and before repeats: a neighbor TN_PACE_COST, further
// ones that times the square of the gap. Each cost outweighs every one below
// it put together. played: player → { villain: times }; used:
// { villain: times } (everyone); paces: { tables: [pace per table], of:
// villain → pace }. Returns player → villain, or null when the tables can't
// all have different villains.
const TN_DUP_COST  = 1e12;   // over every pace cost a stage could hold
const TN_PACE_COST = 1e8;    // over every repeat a stage could hold (1000 each)
// A redraw also passes banned (per table, the villains of its seats kept) and
// current (player → the villain they had: kept only when nothing else fits,
// after repeats).
function _tnAssignVillains(tables, copies, played = new Map(), used = {}, paces = null, banned = null, current = null) {
  const villains = Object.keys(copies);
  const P = tables.reduce((n, tb) => n + tb.length, 0), V = villains.length, T = tables.length;
  // Nodes: 0 start, 1..P players, then (table, villain), then villains, end.
  const tvAt = (ti, vi) => 1 + P + ti * V + vi, vAt = vi => 1 + P + T * V + vi, END = 1 + P + T * V + V;
  const graph = Array.from({ length: END + 1 }, () => []);
  const edge = (a, b, cap, cost) => {
    graph[a].push({ to: b, cap, cost, rev: graph[b].length });
    graph[b].push({ to: a, cap: 0, cost: -cost, rev: graph[a].length - 1 });
  };
  const who = [];
  tables.forEach((tb, ti) => tb.forEach(id => {
    const pi = 1 + who.length;
    who.push(id);
    edge(0, pi, 1, 0);
    const want = paces?.tables[ti];
    const gap = v => Math.max(0, _tnPaceGap(want, paces.of[v]) - (paces.plus ? 1 : 0));
    villains.forEach((v, vi) => {
      if (banned?.[ti]?.has(v)) return;   // at this table already (a redraw's seats kept)
      edge(pi, tvAt(ti, vi), 1, (want ? TN_PACE_COST * gap(v) ** 2 : 0)
        + 1000 * (played.get(id)?.[v] || 0) + 100 * (current?.get(id) === v ? 1 : 0) + 10 * (used[v] || 0) + _tnRandInt(10));
    });
  }));
  for (let ti = 0; ti < T; ti++) villains.forEach((_, vi) => edge(tvAt(ti, vi), vAt(vi), 1, 0));
  // One edge per copy, the extra ones ever dearer: copies only when needed.
  villains.forEach((v, vi) => { for (let j = 0; j < copies[v]; j++) edge(vAt(vi), END, 1, j * TN_DUP_COST); });
  // One player at a time along the cheapest path (Bellman-Ford with a queue).
  let flow = 0;
  while (flow < P) {
    const dist = new Array(END + 1).fill(Infinity), prev = new Array(END + 1).fill(null), inQ = new Array(END + 1).fill(false);
    dist[0] = 0;
    const q = [0];
    inQ[0] = true;
    while (q.length) {
      const a = q.shift();
      inQ[a] = false;
      graph[a].forEach((e, k) => {
        if (e.cap > 0 && dist[a] + e.cost < dist[e.to]) {
          dist[e.to] = dist[a] + e.cost;
          prev[e.to] = [a, k];
          if (!inQ[e.to]) { inQ[e.to] = true; q.push(e.to); }
        }
      });
    }
    if (dist[END] === Infinity) return null;
    for (let b = END; b !== 0; ) {
      const [a, k] = prev[b], e = graph[a][k];
      e.cap--;
      graph[b][e.rev].cap++;
      b = a;
    }
    flow++;
  }
  const out = new Map();
  who.forEach((id, i) => {
    const e = graph[1 + i].find(x => x.to > P && x.cap === 0 && x.to < 1 + P + T * V);
    out.set(id, villains[(e.to - 1 - P) % V]);
  });
  return out;
}

// A stage's villains, [{ player_id, character }], for its tables (play order
// drawn already), given the tables before it (each player's villains so far);
// null when the pool's copies can't give every table different villains.
// paceOf (villain → pace) for Same pace (tour.villain_match).
function _tnPaces(tour, tables, copies, paceOf) {
  if (!['pace', 'pace-plus'].includes(tour.villain_match) || !paceOf) return null;
  const plus = _tnPacePlus(tour);
  return { tables: _tnTablePaces(tables, copies, paceOf, plus), of: paceOf, plus };
}

// A drawn stage's villains drawn again for some seats (Edit draw's 🎲: a seat,
// a table, or every open table), by the stage's own rules: the pool's copies
// (the seats kept count), never twice at a table, the table's pace (Same pace,
// Same pace+: a table with seats kept keeps the pace of their villains, one
// drawn whole gets one again), no villain a player already played (Avoid),
// and if possible not the villain the seat had. stage: the stage's tables
// [{ seats: [{ player_id, character }] }], the seats in ids drawn again, the
// others kept; before: the stages before. → { player_id: villain }, or null
// when the pool can't.
function tournamentRedrawVillains(tour, stage, before, ids, paceOf = null) {
  const want = new Set(ids);
  const copies = tournamentPoolCopies(tour.villain_pool);
  for (const tb of stage) for (const s of tb.seats) if (!want.has(s.player_id) && s.character) copies[s.character] = (copies[s.character] || 0) - 1;
  for (const v of Object.keys(copies)) if (copies[v] <= 0) delete copies[v];
  const tables = [], banned = [], kept = [];
  for (const tb of stage) {
    const ids = tb.seats.filter(s => want.has(s.player_id)).map(s => s.player_id);
    if (!ids.length) continue;
    tables.push(ids);
    banned.push(new Set(tb.seats.filter(s => !want.has(s.player_id)).map(s => s.character)));
    kept.push(tb.seats.filter(s => !want.has(s.player_id)).map(s => s.character));
  }
  if (!tables.length) return {};
  const played = new Map(), used = {};
  if (tour.villain_repeats !== 'allow') {
    for (const tb of before) for (const s of tb.seats) {
      const p = played.get(s.player_id) || played.set(s.player_id, {}).get(s.player_id);
      p[s.character] = (p[s.character] || 0) + 1;
      used[s.character] = (used[s.character] || 0) + 1;
    }
  }
  // The tables' paces: from the seats kept (the commonest pace among them);
  // a table drawn whole, one at random among those with villains enough for
  // it (a redraw should change: the stage's draw takes the fullest), else as
  // the stage's draw.
  let paces = _tnPaces(tour, tables, copies, paceOf);
  if (paces) {
    paces.tables = paces.tables.map((p, i) => {
      const counts = {};
      for (const v of kept[i]) if (paceOf[v]) counts[paceOf[v]] = (counts[paceOf[v]] || 0) + 1;
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (top) return top[0];
      const fits = TN_PACES.filter(pace => Object.keys(copies).filter(v => paces.plus ? _tnPaceGap(pace, paceOf[v]) <= 1 : paceOf[v] === pace).length >= tables[i].length);
      return fits.length ? fits[_tnRandInt(fits.length)] : p;
    });
  }
  const current = new Map(stage.flatMap(tb => tb.seats.filter(s => want.has(s.player_id)).map(s => [s.player_id, s.character])));
  const pick = _tnAssignVillains(tables, copies, played, used, paces, banned, current);
  return pick && Object.fromEntries(pick);
}
function tournamentStageVillains(tour, tables, before = [], paceOf = null) {
  const played = new Map(), used = {};
  for (const tb of before) for (const s of tb.seats) {
    const p = played.get(s.player_id) || played.set(s.player_id, {}).get(s.player_id);
    p[s.character] = (p[s.character] || 0) + 1;
    used[s.character] = (used[s.character] || 0) + 1;
  }
  const copies = tournamentPoolCopies(tour.villain_pool);
  const live = tables.filter(tb => tb.length);
  // Allow: nothing played so far counts, neither by whom nor how often.
  const allow = tour.villain_repeats === 'allow';
  const pick = _tnAssignVillains(live, copies, allow ? new Map() : played, allow ? {} : used, _tnPaces(tour, live, copies, paceOf));
  return pick && [...pick].map(([player_id, character]) => ({ player_id, character }));
}

// Whether tables of these sizes (tournamentSplit) can all have different
// villains from the pool's copies.
function tournamentVillainsFit(pool, sizes) {
  let id = 0;
  return !!_tnAssignVillains(sizes.map(n => Array.from({ length: n }, () => id++)), tournamentPoolCopies(pool));
}

// Who plays a stage: not withdrawn, and joined by then (a late player plays
// from their joined_stage).
function tournamentPlaying(players, stage, tour = null, tables = []) {
  const on = players.filter(p => p.withdrawn_after == null && (p.joined_stage ?? 1) <= stage);
  if (!tournamentIsKnockout(tour) || stage === 1) return on;
  // A knockout's, after stage 1: the top `advance` of each table before.
  const advanced = new Set(tables.filter(tb => tb.stage === stage - 1 && tb.saved_at)
    .flatMap(tb => tb.seats.filter(s => s.place != null && s.place <= tour.advance).map(s => s.player_id)));
  return on.filter(p => advanced.has(p.id));
}

// ── Standings ────────────────────────────────────────────────────────────────

// After the points, the tournament's tiebreaks in its order (tournaments.
// tiebreaks: their ids; none: the default). value(row): a number, or a list
// compared in order (2 firsts beat 1 first and 5 seconds); note(row): how
// it reads under a tied name.
const TN_PLACE_PACES = ['red', 'orange', 'yellow', 'green'];   // Wins by pace: the fastest first
const TOURNAMENT_TIEBREAKS = {
  firsts:     { name: '1st places', hint: 'Most 1st places.',
                value: r => r.firsts, note: r => fmtTournamentPoints(r.firsts) },
  opponents:  { name: 'Buchholz', hint: 'The points of the opponents faced, added up (once for each time they met).',
                value: r => r.opponents, note: r => fmtTournamentPoints(r.opponents) },
  placements: { name: 'Placements', hint: 'Most 1st places, then most 2nd places, then 3rd, and so on.',
                value: r => r.places, note: r => r.places.map((n, i) => n ? `${fmtPlace(i + 1)}×${n}` : '').filter(Boolean).join(' ') || '0' },
  pace_wins:  { name: 'Wins by pace', hint: 'Most wins with red villains, then orange, yellow and green.',
                value: r => r.paceWins, note: r => r.paceWins.map((n, i) => n ? `${['🔴', '🟠', '🟡', '🟢'][i]}${n}` : '').filter(Boolean).join(' ') || '0' },
};
const TN_TIEBREAKS_DEFAULT = ['firsts', 'opponents'];
const tournamentTiebreaks = tour => (tour?.tiebreaks?.length ? tour.tiebreaks : TN_TIEBREAKS_DEFAULT).filter(id => TOURNAMENT_TIEBREAKS[id]);
// Each villain's pace, for Wins by pace (the page sets it once the villains are in).
let _tnPaceMap = {};
function tournamentSetPaces(paceOf) { _tnPaceMap = paceOf || {}; }
// Two tiebreak values compared: numbers, or lists in order (b first: higher ranks first).
function _tnCompareValues(a, b) {
  if (!Array.isArray(a)) return b - a;
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (b[i] || 0) - (a[i] || 0); if (d) return d; }
  return 0;
}

// A table whose players all withdrew before its game: saved without a game,
// everyone in last place (the database settles it, _tournament_settle_table).
function tournamentTableNotPlayed(tb) {
  return tb.seats.length > 1 && tb.seats.every(s => s.dropped) && !tb.game_id;
}

// The ranking from the saved tables (up to opts.stage, if given), one row per
// player: { player_id, points, firsts, played, byes, opponents, rank } with
// rank shared by rows equal on points and every tiebreak (1, 1, 3).
function tournamentStandings(tour, tables, { players = [], stage = Infinity } = {}) {
  if (tournamentIsKnockout(tour)) return _tnKnockoutRanking(tour, tables, players, stage);
  const rows = new Map();
  const row = id => {
    if (!rows.has(id)) rows.set(id, { player_id: id, points: 0, firsts: 0, played: 0, byes: 0, opponents: 0, faced: [], places: [], paceWins: [0, 0, 0, 0] });
    return rows.get(id);
  };
  for (const p of players) row(p.id);
  // The stages' tables (a final table scores no points: it ranks the finalists).
  const counted = tables.filter(tb => tb.saved_at && tb.stage <= stage && !tournamentIsFinal(tour, tb.stage));
  for (const tb of counted) {
    const n = tb.seats.length;
    const notPlayed = tournamentTableNotPlayed(tb);
    for (const s of tb.seats) {
      if (s.place == null) continue;
      const r = row(s.player_id);
      r.points += tournamentSeatPoints(tour, n, s);
      if (n === 1) { r.byes++; continue; }
      if (notPlayed) continue;   // last-place points, but no game, no opponents
      r.played++;
      if (s.place === 1) r.firsts++;
      r.places[s.place - 1] = (r.places[s.place - 1] || 0) + 1;
      const pw = TN_PLACE_PACES.indexOf(_tnPaceMap[s.character]);
      if (s.place === 1 && pw >= 0) r.paceWins[pw]++;
      for (const o of tb.seats) if (o.player_id !== s.player_id) r.faced.push(o.player_id);
    }
  }
  for (const r of rows.values()) r.opponents = r.faced.reduce((sum, id) => sum + (rows.get(id)?.points || 0), 0);

  const keys = [r => r.points, ...tournamentTiebreaks(tour).map(id => TOURNAMENT_TIEBREAKS[id].value)];
  const cmp = (a, b) => {
    for (const k of keys) { const d = _tnCompareValues(k(a), k(b)); if (Math.abs(d) > 1e-9) return d; }
    return 0;
  };
  let sorted = [...rows.values()].sort(cmp);
  sorted.forEach((r, i) => { r.rank = i && cmp(sorted[i - 1], r) === 0 ? sorted[i - 1].rank : i + 1; delete r.faced; });

  // A saved final table decides the top places: its finalists by its ranking
  // (r.final: their place in it), then everyone else as they stood, after them.
  const final = tour.final_table && tournamentIsFinal(tour, stage) && tables.find(tb => tournamentIsFinal(tour, tb.stage) && tb.saved_at);
  if (final) {
    const place = new Map(final.seats.map(s => [s.player_id, s.place]));
    const top  = sorted.filter(r => place.has(r.player_id)).sort((a, b) => place.get(a.player_id) - place.get(b.player_id));
    const rest = sorted.filter(r => !place.has(r.player_id));
    top.forEach((r, i) => { r.final = place.get(r.player_id); r.rank = i + 1; });
    rest.forEach((r, i) => { r.rank = i && cmp(rest[i - 1], r) === 0 ? rest[i - 1].rank : top.length + i + 1; });
    sorted = [...top, ...rest];
  }
  return sorted;
}

// The final table: the top of the standings after the stage just played (the
// last, or the one the stages end at) (as many as
// a table holds, among those still playing; ties in the standings' order),
// each with a villain from the pool they haven't played yet in the tournament
// when possible, all different, seated by the play order rule. Returns
// { players: [ids in play order], villains: [{ player_id, character }] }.
function tournamentDrawFinal(tour, players, tables, paceOf = null) {
  const playing = new Set(tournamentPlaying(players, tour.current_stage + 1).map(p => p.id));
  const finalists = tournamentStandings(tour, tables, { players, stage: tour.current_stage })
    .filter(r => playing.has(r.player_id)).slice(0, tour.table_size).map(r => r.player_id);
  // Villains they haven't played when possible, all different (one table),
  // of one pace with Same pace: the stages' draw on the final's one table.
  const played = new Map(finalists.map(id => [id, {}]));
  for (const tb of tables) for (const s of tb.seats) { const p = played.get(s.player_id); if (p) p[s.character] = (p[s.character] || 0) + 1; }
  const one = Object.fromEntries([...new Set(tour.villain_pool)].map(v => [v, 1]));
  const pick = _tnAssignVillains([finalists], one, tour.villain_repeats === 'allow' ? new Map() : played, {}, _tnPaces(tour, [finalists], one, paceOf)) || new Map();
  const villains = finalists.map(id => ({ player_id: id, character: pick.get(id) }));
  const { seats } = _tnHistory(tables.filter(x => x.saved_at));
  const order = (TOURNAMENT_PLAY_ORDERS[tour.play_order] || TOURNAMENT_PLAY_ORDERS.random).order(finalists, { seats, size: tour.table_size });
  return { players: order, villains };
}

// ── Draws ────────────────────────────────────────────────────────────────────

// The next stage's tables, each in its play order (the tournament's play
// order rule): the players still playing, paired by its pairing rule (a
// knockout: by its bracket).
function tournamentDrawStage(tour, players, tables = []) {
  const pairing = TOURNAMENT_PAIRINGS[tour.pairing] || TOURNAMENT_PAIRINGS.random;
  const stage = Math.max(0, ...tables.map(tb => tb.stage)) + 1;
  const playing = tournamentPlaying(players, stage).map(p => p.id);
  const { met, byes, seats } = _tnHistory(tables.filter(tb => tb.saved_at));
  const standings = tournamentStandings(tour, tables, { players });
  const playOrder = TOURNAMENT_PLAY_ORDERS[tour.play_order] || TOURNAMENT_PLAY_ORDERS.random;
  // A knockout: its bracket (in order, an empty table kept in its place).
  const drawn = tournamentIsKnockout(tour) ? _tnKnockoutTables(tour, players, tables, stage)
    : pairing.tables(playing, { size: tour.table_size, split: tour.table_split || 'even', stage, standings, met, byes });
  return drawn.map(tb => tb.length ? playOrder.order(tb, { seats, size: tour.table_size }) : tb);
}


// Points as shown: up to two decimals, in the page's language (1.5, 1,5).
function fmtTournamentPoints(p) {
  return (Math.round(p * 100) / 100).toLocaleString(LOCALE, { maximumFractionDigits: 2 });
}
