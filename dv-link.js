// ── DIGITAL VILLAINOUS: LINK THE ACCOUNT (Account, beta) ─────────────────────
// Your Digital Villainous matches become yours with a one-time code
// (PLAYERS_SPEC.md): Link makes it (create_dv_link_code, 30 minutes), you
// enter it in Digital Villainous' settings, and their feed reports it; the
// next check of the feed (DiVilytics-Sync's dv_sync) links the account, every
// match past and to come. The section shows where that stands:
//   - linked: the matches, Unlink (unlink_digital_villainous: hidden again);
//   - a code waiting: the code, until when, Copy, New code; checked again every
//     minute while the page is open;
//   - the last code's answer when it didn't link (late, taken);
//   - nothing yet: what it does, Link.
// The feed's own names never show (only yours, your nickname).

const DV_SECTION = 'dvSection';
let _dvState = null;   // { player, matches, code } as loaded
let _dvTimer = null;

async function renderDvLink() {
  const box = document.getElementById(DV_SECTION);
  if (!box) return;
  const me = getCurrentUser()?.id;
  if (!me) return;
  const [playerRes, codeRes] = await Promise.all([
    db.from('pending_players').select('id, name, claimed_at').eq('origin', 'digital-villainous').eq('user_id', me).maybeSingle(),
    db.from('dv_link_codes').select('code, created_at, expires_at, result, answered_at').eq('user_id', me).order('created_at', { ascending: false }).limit(1),
  ]);
  const player = playerRes.data || null;
  let matches = 0;
  if (player) {
    const { count } = await db.from('game_players').select('id', { count: 'exact', head: true }).eq('pending_player_id', player.id);
    matches = count || 0;
  }
  _dvState = { player, matches, code: codeRes.data?.[0] || null };
  box.innerHTML = _dvSectionHTML();
  _dvWatch();
}

// A code still waiting for its answer, not expired yet.
const _dvWaiting = c => !!c && !c.result && new Date(c.expires_at) > new Date();

function _dvSectionHTML() {
  const { player, matches, code } = _dvState;
  const row = (meta, actions) => `
    <div class="identity-row">
      <span class="identity-logo dv-logo" aria-hidden="true">🎮</span>
      <div class="identity-text">
        <div class="identity-name">Digital Villainous</div>
        ${meta ? `<div class="identity-meta">${meta}</div>` : ''}
      </div>
      <div class="identity-actions">${actions}</div>
    </div>`;
  const head = `<div class="section-label">Digital Villainous</div><div class="err" id="dvErr"></div>`;
  if (player) {
    return head + row(_esc(tn(matches, '{n} match', '{n} matches')),
      `<span class="identity-linked-badge">${t('Linked')}</span>
       <button class="btn btn-ghost btn-sm" type="button" onclick="unlinkDv()">${t('Unlink')}</button>`)
      + `<p class="acct-note dv-note">${t('Your Digital Villainous matches count here like table games. Those against the AI count for nothing: you find them on your player page, under Digital Villainous.')}</p>`;
  }
  if (_dvWaiting(code)) {
    return head + row(_esc(t('Waiting for your code')), `<button class="btn btn-ghost btn-sm" type="button" onclick="newDvCode()">${t('New code')}</button>`) + `
      <div class="dv-code-box">
        <div class="dv-code" id="dvCode">${_esc(code.code)}</div>
        <button class="btn btn-ghost btn-sm" id="dvCopyBtn" type="button" onclick="copyDvCode()">${t('Copy')}</button>
      </div>
      <p class="acct-note dv-note">${t('Enter it in Digital Villainous (Settings, Link DiVilytics) by {time}. Your matches arrive at the next check of the feed, within about 15 minutes.', { time: `<strong>${_esc(new Date(code.expires_at).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }))}</strong>` })}</p>`;
  }
  const last = code?.result === 'late' ? t('Your last code was entered too late: get a new one.')
             : code?.result === 'taken' ? t('That Digital Villainous account is linked to another DiVilytics account.')
             : code && !code.result ? t('Your last code expired before it was entered: get a new one.')
             : '';
  return head + row(_esc(t('Not linked')), `<button class="btn btn-primary btn-sm" type="button" onclick="newDvCode()">${t('Link')}</button>`)
    + `<p class="acct-note dv-note">${last ? `${_esc(last)} ` : ''}${t('Link your Digital Villainous account and your online matches become yours here, past ones included. You get a code to enter there.')}</p>`;
}

// While a code waits, the section looks again every minute (and when the page
// comes back into view): the link arrives with the feed's next check.
function _dvWatch() {
  clearInterval(_dvTimer);
  _dvTimer = null;
  if (_dvState && !_dvState.player && _dvWaiting(_dvState.code)) _dvTimer = setInterval(renderDvLink, 60000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && _dvTimer) renderDvLink(); });

const DV_ERRORS = {
  already_linked: 'Your account is already linked to Digital Villainous.',
  not_linked:     'Your account isn\'t linked to Digital Villainous.',
};
function _dvError(error) {
  const key = Object.keys(DV_ERRORS).find(k => error?.message?.includes(k));
  showError('dvErr', key ? t(DV_ERRORS[key]) : t('Something went wrong. Try again.'));
}

async function newDvCode() {
  clearError('dvErr');
  const { error } = await db.rpc('create_dv_link_code');
  if (error) return _dvError(error);
  await renderDvLink();
}

async function copyDvCode() {
  const code = _dvState?.code?.code;
  if (!code) return;
  try { await navigator.clipboard.writeText(code); } catch (_) { return; }
  // As the QR link's copy: a ✓ for a moment.
  const btn = document.getElementById('dvCopyBtn');
  if (!btn) return;
  const prev = btn.textContent;
  btn.textContent = '✓';
  btn.classList.add('copy-success');
  setTimeout(() => { btn.textContent = prev; btn.classList.remove('copy-success'); }, 1500);
}

function unlinkDv() {
  clearError('dvErr');
  openConfirmSheet({
    id: 'dvUnlinkSheet',
    title: t('Unlink Digital Villainous?'),
    bodyHTML: `<p class="confirm-text">${t('Your Digital Villainous matches stop being yours here (hidden again). You can link again with a new code.')}</p>`,
    confirmLabel: t('Unlink'),
    danger: true,
    onConfirm: async () => {
      const { error } = await db.rpc('unlink_digital_villainous');
      if (error) { _dvError(error); throw error; }
      await renderDvLink();
    },
  });
}
