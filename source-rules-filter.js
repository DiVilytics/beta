// ── SOURCES AND RULES FILTER ──────────────────────────────────────────
// Two folded panels like the Game Log's Villains, shared by the Game Log and
// the Charts: Sources (DiVilytics, Villainous Italia, Digital Villainous,
// Competitive community, Wicked League, Historical, and apart Tournament games
// only) and Rules (the presets,
// game-card.js, and Not recorded). Each a set of pills, none picked at first:
// no filter, every game; picking some keeps only their games. Picking doesn't
// change the page: closing a panel (Done or its toggle) does, through
// onChange, when its picks changed.
//
//   const f = createSourceRulesFilter(rootId, { onChange })
//   f.params()          the Game Log's RPC parameters (source_filter,
//                       rules_filter, tournament_only), only those picked
//   f.matches(g)        whether a game passes (the Charts: g.source, g.rules,
//                       g.tournament)
//   f.get() / f.set(v)  the picks, for keepViewState
//   f.setHidden(bool)   hidden on Solo (its games have neither)
//
// The groups are the database's (get_game_page's source_filter): DiVilytics is
// recorded here and uploaded, Historical whatever isn't one of the others.
// Competitive community and Wicked League: import_community.py's two sources.

const SRF_SOURCES = ['divilytics', 'villainous-italia', 'digital-villainous', 'competitive-1v1', 'wicked-league', 'historical'];
const SRF_RULES   = ['wtia', 'i2e', 'competitive', 'none'];
const srfSourceGroup = source => source === 'divilytics' || source === 'upload' ? 'divilytics'
  : SRF_SOURCES.includes(source) ? source : 'historical';
const _srfSourceName = id => ({ divilytics: 'DiVilytics', 'villainous-italia': 'Villainous Italia', 'digital-villainous': 'Digital Villainous',
  'competitive-1v1': t('Competitive community'), 'wicked-league': 'Wicked League' })[id] || t('Historical');
const _srfRulesName  = id => id === 'none' ? t('Not recorded') : id === 'competitive' ? t(GAME_RULES.competitive.name) : GAME_RULES[id].name;

function createSourceRulesFilter(rootId, { onChange }) {
  const st = { sources: new Set(), rules: new Set(), tour: false };
  const root = document.getElementById(rootId);
  if (!root) {
    return { params: () => ({}), matches: () => true, get: () => null, set() {}, setHidden() {} };
  }
  const picks = () => JSON.stringify([[...st.sources].sort(), [...st.rules].sort(), st.tour]);
  const atOpen = {};

  const pill = (kind, id, on, label) =>
    `<button class="char-pill${on ? '' : ' excluded'}" type="button" aria-pressed="${on}" data-srf-pick="${kind}" data-srf-id="${id}">${_esc(label)}</button>`;
  const panel = (k, title, hint, pills) => `
    <button class="filter-char-toggle" type="button" data-srf-toggle="${k}">
      <span class="gl-char-label"><span>${_esc(t(title))}</span><span class="gl-char-summary" data-srf-summary="${k}"></span></span>
      <div class="toggle-right"><span class="chevron" data-srf-chevron="${k}">▼</span></div>
    </button>
    <div class="filter-char-panel" data-srf-panel="${k}">
      <div class="filter-top">
        <p class="gl-filter-hint src-hint">${_esc(t(hint))}</p>
        <button class="btn btn-primary btn-sm filter-apply-btn" type="button" data-srf-toggle="${k}">${_esc(t('Done'))}</button>
      </div>
      ${pills}
    </div>`;

  function render() {
    root.innerHTML =
      panel('src', 'Sources', 'Only the games of the sources picked. None picked: every game.',
        `<div class="src-pills">${SRF_SOURCES.map(id => pill('source', id, st.sources.has(id), _srfSourceName(id))).join('')}</div>
         <div class="src-pills src-tour">${pill('tour', 'tour', st.tour, `🏟️ ${t('Tournament games only')}`)}</div>`) +
      panel('rules', 'Rules', 'Only the games played with the rules picked. None picked: every game.',
        `<div class="src-pills">${SRF_RULES.map(id => pill('rules', id, st.rules.has(id), _srfRulesName(id))).join('')}</div>`);
    sync();
  }
  // The pills' state and each toggle's summary of its picks
  // ("Sources | DiVilytics, Tournaments"), without redrawing the panels.
  function sync() {
    root.querySelectorAll('[data-srf-pick]').forEach(b => {
      const { srfPick: kind, srfId: id } = b.dataset;
      const on = kind === 'tour' ? st.tour : (kind === 'source' ? st.sources : st.rules).has(id);
      b.classList.toggle('excluded', !on);
      b.setAttribute('aria-pressed', on);
    });
    const sum = names => names.length ? `<span class="sep"> | </span>${_esc(names.join(', '))}` : '';
    root.querySelector('[data-srf-summary="src"]').innerHTML = sum([
      ...SRF_SOURCES.filter(id => st.sources.has(id)).map(_srfSourceName), ...(st.tour ? [t('Tournaments')] : [])]);
    root.querySelector('[data-srf-summary="rules"]').innerHTML = sum(SRF_RULES.filter(id => st.rules.has(id)).map(_srfRulesName));
  }
  function toggle(k, open = null) {
    const p = root.querySelector(`[data-srf-panel="${k}"]`);
    const now = p.classList.toggle('open', open ?? !p.classList.contains('open'));
    root.querySelector(`[data-srf-chevron="${k}"]`).classList.toggle('open', now);
    if (now) atOpen[k] = picks();
    else if (atOpen[k] !== undefined && picks() !== atOpen[k]) { atOpen[k] = undefined; onChange(); }
  }
  root.addEventListener('click', e => {
    const tg = e.target.closest('[data-srf-toggle]');
    if (tg) return toggle(tg.dataset.srfToggle);
    const b = e.target.closest('[data-srf-pick]');
    if (!b) return;
    const { srfPick: kind, srfId: id } = b.dataset;
    if (kind === 'tour') st.tour = !st.tour;
    else { const set = kind === 'source' ? st.sources : st.rules; set.has(id) ? set.delete(id) : set.add(id); }
    sync();
  });
  render();

  return {
    params: () => ({
      ...(st.sources.size ? { source_filter: [...st.sources] } : {}),
      ...(st.rules.size ? { rules_filter: [...st.rules] } : {}),
      ...(st.tour ? { tournament_only: true } : {}),
    }),
    matches: g => (!st.sources.size || st.sources.has(srfSourceGroup(g.source)))
      && (!st.rules.size || st.rules.has(g.rules?.preset && GAME_RULES[g.rules.preset] ? g.rules.preset : 'none'))
      && (!st.tour || !!g.tournament),
    get: () => ({ sources: [...st.sources], rules: [...st.rules], tour: st.tour }),
    set(v) {
      if (!v) return;
      st.sources = new Set(v.sources || []); st.rules = new Set(v.rules || []); st.tour = !!v.tour;
      sync();
    },
    setHidden(hidden) {
      if (hidden) for (const k of ['src', 'rules']) toggle(k, false);
      root.classList.toggle('hidden', hidden);
    },
  };
}
