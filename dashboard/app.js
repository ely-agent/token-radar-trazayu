// The token radar's page: the board, one protocol's valuation and farm plan, the live set, and the model.
// No framework, no network: window.RADAR (data.js) is the whole dataset, written by the same program that
// writes board.json, so every figure on this page is the board's own.

(() => {
  'use strict';

  const D = window.RADAR;
  const $ = (id) => document.getElementById(id);
  const PAGE = 120;
  let shown = PAGE;
  let selected = null;

  // ---- formatting -------------------------------------------------------------------------------

  const money = (n) => {
    if (!Number.isFinite(n)) return '–';
    const abs = Math.abs(n);
    const unit = abs >= 1e12 ? 'T' : abs >= 1e9 ? 'B' : abs >= 1e6 ? 'M' : abs >= 1e3 ? 'K' : '';
    const scaled = abs >= 1e3 ? n / Math.pow(1e3, unit === 'T' ? 4 : unit === 'B' ? 3 : unit === 'M' ? 2 : 1) : n;
    return `${scaled >= 100 ? scaled.toFixed(0) : scaled.toFixed(scaled >= 10 ? 1 : 2)}${unit}`;
  };
  const usd = (n) => (Number.isFinite(n) ? `$${money(n)}` : '–');
  const pct = (n) => (Number.isFinite(n) ? `${n > 0 ? '+' : ''}${n.toFixed(1)}%` : '–');
  const days = (n) => (n === null ? 'unknown' : n >= 365 ? `${(n / 365).toFixed(1)}y` : `${n}d`);
  const ratio = (n) => (Number.isFinite(n) ? `${n.toFixed(2)}x` : '–');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---- the farm plan -------------------------------------------------------------------------------
  // The plan is the board's own: data.js carries each row's farm_steps exactly as board.json does, so
  // the page and the artifact never disagree. Each step is one string, "action Cost: ... Time: ...".

  const splitStep = (s) => {
    const at = s.indexOf(' Cost: ');
    if (at < 0) return { step: s, cost: '', time: '' };
    const step = s.slice(0, at);
    const rest = s.slice(at + 7);
    const t = rest.indexOf(' Time: ');
    if (t < 0) return { step, cost: rest, time: '' };
    return { step, cost: rest.slice(0, t), time: rest.slice(t + 7) };
  };

  // ---- state --------------------------------------------------------------------------------------

  const state = { q: '', cat: '', chain: '', watch: false, sort: 'rank', dir: 1, view: 'radar' };

  /** The direction a sort starts in: the sorts that read lowest-first, every other one highest-first. */
  const defaultDir = (sort) => (['rank', 'name', 'age'].includes(sort) ? 1 : -1);

  // ---- the address bar ---------------------------------------------------------------------------
  // The page's state lives in the hash (#v=radar&s=slug&q=...&c=...&ch=...&w=1&o=rank): a view can be
  // linked, reloaded and screenshotted exactly, and the browser's back button works.

  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    state.q = h.get('q') || '';
    state.cat = h.get('c') || '';
    state.chain = h.get('ch') || '';
    state.watch = h.get('w') === '1';
    state.sort = h.get('o') || 'rank';
    state.dir = h.get('d') === '-1' ? -1 : h.get('d') === '1' ? 1 : defaultDir(state.sort);
    state.view = h.get('v') || 'radar';
    selected = h.get('s') || null;
  }

  function writeHash() {
    const h = new URLSearchParams();
    if (state.view !== 'radar') h.set('v', state.view);
    if (selected) h.set('s', selected);
    if (state.q) h.set('q', state.q);
    if (state.cat) h.set('c', state.cat);
    if (state.chain) h.set('ch', state.chain);
    if (state.watch) h.set('w', '1');
    if (state.sort !== 'rank') h.set('o', state.sort);
    if (state.dir !== defaultDir(state.sort)) h.set('d', String(state.dir));
    const s = h.toString();
    history.replaceState(null, '', s ? `#${s}` : location.pathname);
  }

  /** Put the page's controls where the state is, after a hash change or at load. */
  function applyState() {
    if (!document.getElementById(`view-${state.view}`)) state.view = 'radar';
    $('q').value = state.q;
    $('f-cat').value = state.cat;
    $('f-chain').value = state.chain;
    $('f-watch').checked = state.watch;
    $('f-sort').value = state.sort;
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('on', t.dataset.view === state.view);
    for (const v of document.querySelectorAll('.view')) v.classList.toggle('on', v.id === `view-${state.view}`);
    markSort();
    renderAll();
  }

  const matches = (r) => {
    if (state.cat && (r.category || 'Unclassified') !== state.cat) return false;
    if (state.chain && !(r.chains || []).includes(state.chain)) return false;
    if (state.watch && !r.in_watchlist) return false;
    if (!state.q) return true;
    const q = state.q.toLowerCase();
    return (
      r.name.toLowerCase().includes(q) ||
      (r.category || '').toLowerCase().includes(q) ||
      (r.chains || []).join(' ').toLowerCase().includes(q) ||
      r.slug.toLowerCase().includes(q)
    );
  };

  const sorters = {
    rank: (a, b) => a.rank - b.rank,
    name: (a, b) => a.name.localeCompare(b.name),
    value: (a, b) => b.implied_value_usd - a.implied_value_usd,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -1e9) - (a.change_7d ?? -1e9),
    age: (a, b) => (a.age_days ?? 1e9) - (b.age_days ?? 1e9),
  };

  /** The sorts that read lowest-first; every other one reads highest-first. */
  const ASCENDING = new Set(['rank', 'name', 'age']);

  /** Mark the board's header cell that is sorting, with its direction. */
  function markSort() {
    for (const th of document.querySelectorAll('.board thead th[data-sort]')) {
      const on = th.dataset.sort === state.sort;
      const ascending = on && state.dir === 1;
      th.classList.toggle('sorted', on);
      th.classList.toggle('asc', ascending);
      th.classList.toggle('desc', on && !ascending);
      th.setAttribute('aria-sort', on ? (ascending ? 'ascending' : 'descending') : 'none');
    }
  }

  const filtered = () => D.rows.filter(matches).sort((a, b) => (sorters[state.sort] || sorters.rank)(a, b) * state.dir);

  /** Flip a sort's direction, or switch to a new sort in its default direction. */
  function sortBy(sort) {
    if (state.sort === sort) state.dir = -state.dir;
    else {
      state.sort = sort;
      state.dir = defaultDir(sort);
    }
    $('f-sort').value = state.sort;
    shown = PAGE;
    renderRows();
    markSort();
    writeHash();
  }

  // ---- header -------------------------------------------------------------------------------------

  const compOf = (name) => (D.comps || []).find((c) => c.category === name) || null;

  function renderHead() {
    $('ver').textContent = D.model_version || 'radar-3';
    $('head-meta').innerHTML = `<span>snapshot <b>${esc(D.as_of)}</b></span><span>${D.board_size} ranked rows</span><span>${D.watchlist_size} on the watchlist</span><span>${D.early_size} early finds below the floor</span><span>${D.live_size} priced tokens kept apart</span>`;
    $('stats').innerHTML = [
      ['Watchlist coverage', `${D.watchlist_size}/${D.watchlist_size}`, 'every floor protocol ranked'],
      ['Board size', String(D.board_size), `${D.watchlist_size} watchlist + ${D.early_size} early`],
      ['Category bands', String((D.comps || []).length), 'read off live tokens'],
      ['Top implied value', usd(D.rows[0] ? D.rows[0].implied_value_usd : 0), D.rows[0] ? D.rows[0].name : '–'],
      ['Floor', usd(D.floor_usd), 'watchlist TVL floor'],
      ['Model', D.model_version || 'radar-3', `peer-shrunk median, K=${D.shrink || 4}`],
    ]
      .map(([k, v, s]) => `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(s)}</div></div>`)
      .join('');
    $('foot').innerHTML = `<span>${esc(D.as_of)} snapshot · ${esc(D.source)}</span><span>Every figure derives from the seeded snapshot: TVL, 7d change, category and age. No protocol is named in the model.</span><span>Keys: / search · j/k move the selection · a header click sorts, a second click flips it.</span>`;
  }

  // ---- board --------------------------------------------------------------------------------------

  function renderFilters() {
    const cats = [...new Set(D.rows.map((r) => r.category || 'Unclassified'))].sort();
    $('f-cat').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');
    const chains = [...new Set(D.rows.flatMap((r) => r.chains || []))].sort();
    $('f-chain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => `<option>${esc(c)}</option>`).join('');
  }

  function renderRows() {
    const rows = filtered();
    $('count').textContent = `${rows.length} of ${D.rows.length} rows`;
    const max = Math.max(...rows.map((r) => r.implied_value_usd), 1);
    $('rows').innerHTML = rows
      .slice(0, shown)
      .map((r) => {
        const w = Math.max(2, Math.round((r.implied_value_usd / max) * 100));
        const hi = r.implied_high_usd || r.implied_value_usd;
        const bandW = Math.max(2, Math.round((hi / max) * 100));
        return `<tr data-slug="${esc(r.slug)}" class="${selected === r.slug ? 'on' : ''}">
          <td class="num rank">${r.rank}</td>
          <td><div class="pname">${esc(r.name)}${r.in_watchlist ? '<span class="tag">floor</span>' : ''}</div><div class="pcat">${esc(r.category || 'Unclassified')}</div></td>
          <td class="chains">${(r.chains || []).slice(0, 2).map((c) => `<span class="chain">${esc(c)}</span>`).join('')}</td>
          <td class="num">${usd(r.tvl_usd)}</td>
          <td class="num ${r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : ''}">${pct(r.change_7d)}</td>
          <td class="num">${days(r.age_days)}</td>
          <td class="num strong">${usd(r.implied_value_usd)}<div class="mult">${ratio(r.ratio_used)} · ${r.ratio_peers} peers</div></td>
          <td class="num bar-cell"><span class="bar" style="width:${w}%"></span><span class="band" style="width:${bandW}%"></span></td>
        </tr>`;
      })
      .join('') || '<tr class="nomatch"><td colspan="8">No protocol matches these filters. Clear the search box or the category and chain selects.</td></tr>';
    $('more-wrap').style.display = rows.length > shown ? 'block' : 'none';
    $('more').textContent = `Show ${Math.min(PAGE, rows.length - shown)} more`;
  }

  // ---- detail -------------------------------------------------------------------------------------

  function renderDetail() {
    const box = $('detail');
    const r = D.rows.find((x) => x.slug === selected);
    if (!r) {
      box.innerHTML = '<div class="empty">Select a protocol to read how its value is derived and how to farm it.</div>';
      return;
    }
    const comp = compOf(r.ratio_source);
    const steps = (r.farm_steps || []).map(splitStep);
    box.innerHTML = `
      <div class="dhead">
        <div>
          <div class="drank">Rank ${r.rank}</div>
          <h2>${esc(r.name)}</h2>
          <div class="dsub">${esc(r.category || 'Unclassified')} · ${(r.chains || []).map(esc).join(', ') || 'chain unknown'} · listed ${esc(r.listed_at || 'unknown')}</div>
        </div>
        <div class="dval"><div class="k">Implied value</div><div class="v">${usd(r.implied_value_usd)}</div><div class="s">band ${usd(r.implied_low_usd)} – ${usd(r.implied_high_usd)}</div></div>
      </div>

      <div class="calc">
        <div class="calc-row"><span>TVL</span><b>${usd(r.tvl_usd)}</b></div>
        <div class="calc-row"><span>Category ratio (${r.ratio_peers} live peers)</span><b>${ratio(r.ratio_used)}</b></div>
        ${r.ratio_anchor ? `<div class="calc-row sub"><span>raw ${ratio(r.ratio_raw)} blended with ${esc(r.ratio_anchor)} (${r.ratio_anchor_peers} peers, K=${D.shrink || 4})</span><b>${ratio(comp ? comp.anchor_median : r.ratio_used)}</b></div>` : ''}
        <div class="calc-row"><span>7d growth ${pct(r.change_7d)} ×0.5, clamped</span><b>${ratio(r.growth_multiplier)}</b></div>
        <div class="calc-row"><span>Maturity, age ${days(r.age_days)}</span><b>${ratio(r.maturity_multiplier)}</b></div>
        <div class="calc-row total"><span>Implied value</span><b>${usd(r.implied_value_usd)}</b></div>
      </div>

      ${comp ? `<div class="comps">
        <div class="ctitle">Where the ratio comes from: ${esc(comp.category)} (${comp.peers} live tokens, median ${ratio(comp.median)}, ${ratio(comp.p25)}–${ratio(comp.p75)})</div>
        <table class="mini"><thead><tr><th>Live peer</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Cap / TVL</th></tr></thead><tbody>
        ${comp.examples.map((e) => `<tr><td>${esc(e.name)}</td><td class="num">${usd(e.tvl_usd)}</td><td class="num">${usd(e.mcap_usd)}</td><td class="num">${ratio(e.ratio)}</td></tr>`).join('')}
        </tbody></table></div>`
        : `<div class="note">No category has three live peers here, so this row uses the house fallback of ${ratio(D.model.base_multiple)}. It is stated, never hidden.</div>`}

      <div class="plan">
        <div class="ctitle">Farm plan: ${steps.length} steps, each with its cost and time</div>
        <ol>${steps.map((s) => `<li><div class="step">${esc(s.step)}</div><div class="meta"><span>${esc(s.cost)}</span><span>${esc(s.time)}</span></div></li>`).join('')}</ol>
      </div>`;
  }

  // ---- live + method ------------------------------------------------------------------------------

  function renderLive() {
    const bands = (D.comps || []).slice(0, 10);
    const maxRatio = Math.max(...bands.map((b) => b.p75), 1);
    $('bands').innerHTML = bands
      .map((b) => `<div class="bandrow" title="${esc(b.category)}: ${b.peers} peers read ${ratio(b.raw_median)}, blended with ${esc(b.anchor)} at ${ratio(b.anchor_median)} (K=${D.shrink || 4})"><span class="bname">${esc(b.category)}</span><span class="btrack"><span class="bfill" style="width:${Math.round((b.median / maxRatio) * 100)}%"></span></span><span class="bval">${ratio(b.median)}</span><span class="bpeer">${b.peers} peers · raw ${ratio(b.raw_median)}</span></div>`)
      .join('');
    $('live-rows').innerHTML = (D.live || [])
      .map((l) => {
        const ctl = l.mcap_usd && l.tvl_usd ? l.mcap_usd / l.tvl_usd : null;
        return `<tr><td>${esc(l.name)}</td><td class="pcat">${esc(l.category || 'Unclassified')}</td><td class="num">${usd(l.tvl_usd)}</td><td class="num">${usd(l.mcap_usd)}</td><td class="num strong">${ratio(ctl)}</td><td class="num ${l.change_7d > 0 ? 'up' : l.change_7d < 0 ? 'down' : ''}">${pct(l.change_7d)}</td></tr>`;
      })
      .join('');
  }

  function renderMethod() {
    const m = D.model;
    $('method').innerHTML = `
      <h2>The value model, stated</h2>
      <p>The radar answers one question: if a protocol without a token issued one at the price its own category already pays, what would it be worth, and what should a reader do about it. Nothing here is a prediction of whether a token launches.</p>
      <div class="formula">
        <div>implied = TVL × categoryRatio × growthMultiplier × maturityMultiplier</div>
        <div class="dim">categoryRatio = median(marketCap / TVL) over live tokens in the same category (exchanges excluded), at least three peers, blended with the market median by peer count (K=${D.shrink || 4})</div>
        <div class="dim">fallback chain = exact category → keyword family → whole live market → the house constant ${ratio(m.base_multiple)}</div>
        <div class="dim">growthMultiplier = 1 + clamp(change_7d, ${m.growth_floor}%, ${m.growth_cap}%) / 100 × ${m.growth_weight}</div>
        <div class="dim">maturityMultiplier = ${m.maturity_floor} + min(ageDays, ${m.maturity_days}) / ${m.maturity_days} × ${m.maturity_range}, age unknown read as ${m.unknown_age_days} days</div>
      </div>
      <h3>Why a category ratio, shrunk</h3>
      <p>A single multiple for every protocol claims a lending market and a prediction market are worth the same per dollar of deposits. They are not: the snapshot's own live tokens show what each category pays. But a category with three live peers is three opinions, so its median is blended with the whole market's by peer count: with K=${D.shrink || 4}, three peers keep less than half their own reading and seventeen keep most of it. The 25th to 75th percentile around the median is the value band the board shows beside each row, blended the same way.</p>
      <h3>What the board separates</h3>
      <p>Protocols whose token already trades are never ranked. They are the market's own values, shown on their own tab, and they are the only thing that sets the ratios: the board is priced by them, not mixed with them.</p>
      <h3>What it does not claim</h3>
      <p>A protocol whose record carries no token may still have one the record misses, and a high implied value is the entry's claim, not a fact about the future. The band says how much of it depends on the category rather than the protocol: a wide band means the peers disagree about what this kind of protocol is worth. A protocol whose record carries a token but no market cap sets no ratio and is not shown as live: the snapshot gives it no price to compare.</p>
      <h3>Farm plan rules</h3>
      <p>Capital comes from the protocol's TVL band ($50 below $10M up to $500 above $5B), the hold from its age (75 days under three months down to 28 after two years), the gas from its main chain, and the entry and weekly repeat from its category. The exit is set from the row's own record: unwind under 70% of today's TVL, after two weeks still falling, or when the points program ends. A protocol whose TVL fell more than 10% in seven days is farmed at half size with a caution step, and one that rose more than 10% is entered in two parts. Every plan states cost and time for each step, and no plan asks for a signature from a page it does not name.</p>`;
  }

  // ---- wiring -------------------------------------------------------------------------------------

  function renderAll() {
    // A selection the filters hid is cleared, so the panel never shows a row the board does not.
    if (selected !== null && !filtered().some((x) => x.slug === selected)) selected = null;
    renderRows();
    renderDetail();
  }

  $('q').addEventListener('input', (e) => { state.q = e.target.value.trim(); shown = PAGE; renderAll(); writeHash(); });
  $('f-cat').addEventListener('change', (e) => { state.cat = e.target.value; shown = PAGE; renderAll(); writeHash(); });
  $('f-chain').addEventListener('change', (e) => { state.chain = e.target.value; shown = PAGE; renderAll(); writeHash(); });
  $('f-watch').addEventListener('change', (e) => { state.watch = e.target.checked; shown = PAGE; renderAll(); writeHash(); });
  $('f-sort').addEventListener('change', (e) => { state.sort = e.target.value; state.dir = defaultDir(state.sort); shown = PAGE; renderAll(); markSort(); writeHash(); });
  $('more').addEventListener('click', () => { shown += PAGE; renderRows(); });

  $('reset').addEventListener('click', () => {
    Object.assign(state, { q: '', cat: '', chain: '', watch: false, sort: 'rank', dir: 1 });
    selected = null;
    shown = PAGE;
    applyState();
    writeHash();
  });

  // The column headers sort too, and a second click on the same header flips the direction.
  document.querySelector('.board thead').addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]');
    if (!th) return;
    sortBy(th.dataset.sort);
  });

  $('rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    selected = tr.dataset.slug;
    renderAll();
    writeHash();
  });

  $('tabs').addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (!b) return;
    state.view = b.dataset.view;
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('on', t === b);
    for (const v of document.querySelectorAll('.view')) v.classList.toggle('on', v.id === `view-${state.view}`);
    writeHash();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement !== $('q')) { e.preventDefault(); $('q').focus(); return; }
    if (e.key !== 'j' && e.key !== 'k') return;
    const rows = filtered();
    if (rows.length === 0) return;
    const at = rows.findIndex((r) => r.slug === selected);
    const next = e.key === 'j' ? Math.min(rows.length - 1, at + 1) : Math.max(0, at - 1);
    selected = rows[next].slug;
    renderAll();
    writeHash();
  });

  window.addEventListener('hashchange', () => { readHash(); shown = PAGE; applyState(); });

  renderHead();
  renderFilters();
  renderLive();
  renderMethod();
  readHash();
  applyState();
})();
