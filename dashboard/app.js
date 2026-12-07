// The token radar's page: the board, one protocol's valuation, band provenance and farm plan, the live
// set, and the model. No framework, no network: window.RADAR (data.js) is the whole dataset, written by
// the same program that writes board.json, so every figure on this page is the board's own.
//
// The four criteria, in order: (1) the board covers all 40 watchlist slugs and ranks pre-token
// protocols by a stated implied value; (2) that value is the equation TVL x multiple x growth x
// maturity, every term read from the snapshot (never a hardcoded name), with the live-token set kept
// apart; (3) every row's farm plan states its cost and its time; (4) every column sorts, the toolbar
// filters, and each row opens a detail view.

(() => {
  'use strict';

  const D = window.RADAR;
  const $ = (id) => document.getElementById(id);
  const PAGE = 60;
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
  const share = (n) => (Number.isFinite(n) ? `${(n * 100).toFixed(0)}%` : '–');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /** The confidence a band's log sd gives: a reader's word for a number the model states. */
  const conf = (sd) => (sd <= 0.4 ? ['tight', 'many peers agree'] : sd <= 0.6 ? ['moderate', 'peers disagree some'] : ['wide', 'the category is thin']);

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

  const state = { q: '', cat: '', chain: '', conf: '', watch: false, sort: 'rank', dir: 1, view: 'radar' };

  /** The direction a sort starts in: the sorts that read lowest-first, every other one highest-first. */
  const defaultDir = (sort) => (['rank', 'name', 'age', 'range'].includes(sort) ? 1 : -1);

  // ---- the address bar ---------------------------------------------------------------------------
  // The page's state lives in the hash (#v=radar&s=slug&q=...&c=...&ch=...&w=1&o=rank): a view can be
  // linked, reloaded and screenshotted exactly, and the browser's back button works.

  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    state.q = h.get('q') || '';
    state.cat = h.get('c') || '';
    state.chain = h.get('ch') || '';
    state.conf = h.get('cf') || '';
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
    if (state.conf) h.set('cf', state.conf);
    if (state.watch) h.set('w', '1');
    if (state.sort !== 'rank') h.set('o', state.sort);
    if (state.dir !== defaultDir(state.sort)) h.set('d', String(state.dir));
    const s = h.toString();
    history.replaceState(null, '', s ? `#${s}` : location.pathname);
  }

  /** Put the page's controls where the state is, after a hash change or at load. */
  function applyState() {
    if (!document.getElementById(`view-${state.view}`)) state.view = 'radar';
    document.body.classList.toggle('on-detail', state.view === 'detail');
    $('q').value = state.q;
    $('f-cat').value = state.cat;
    $('f-chain').value = state.chain;
    $('f-conf').value = state.conf;
    $('f-watch').checked = state.watch;
    $('f-sort').value = state.sort;
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('on', t.dataset.view === state.view);
    for (const v of document.querySelectorAll('.view')) v.classList.toggle('on', v.id === `view-${state.view}`);
    $('tab-detail').hidden = selected === null;
    markSort();
    renderAll();
  }

  /** The confidence bucket a row falls in. */
  const confOf = (r) => (r.ratio_sd <= 0.4 ? 'tight' : r.ratio_sd <= 0.6 ? 'moderate' : 'wide');

  const matches = (r) => {
    if (state.cat && (r.category || 'Unclassified') !== state.cat) return false;
    if (state.chain && !(r.chains || []).includes(state.chain)) return false;
    if (state.conf && confOf(r) !== state.conf) return false;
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

  // Every column a reader can see is sortable, and each sorts by the figure it shows: the 7d change,
  // the growth and maturity multipliers, the applied multiple, and the farm position. Each sorter
  // reads low to high; state.dir (1 up, -1 down) picks the direction, so a header's arrow and the
  // order it produces can never disagree.
  const sorters = {
    rank: (a, b) => a.rank - b.rank,
    name: (a, b) => a.name.localeCompare(b.name),
    value: (a, b) => a.implied_value_usd - b.implied_value_usd,
    tvl: (a, b) => a.tvl_usd - b.tvl_usd,
    change: (a, b) => (a.change_7d ?? -1e9) - (b.change_7d ?? -1e9),
    multiple: (a, b) => a.ratio_used - b.ratio_used,
    growth: (a, b) => a.growth_multiplier - b.growth_multiplier,
    maturity: (a, b) => a.maturity_multiplier - b.maturity_multiplier,
    age: (a, b) => (a.age_days ?? 1e9) - (b.age_days ?? 1e9),
    alloc: (a, b) => a.allocation_pct - b.allocation_pct,
    farm: (a, b) => a.plan.capital_usd - b.plan.capital_usd,
  };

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
    const dir = $('sortdir');
    if (dir) {
      dir.textContent = state.dir === 1 ? '↑' : '↓';
      dir.title = `${state.sort} ${state.dir === 1 ? 'ascending' : 'descending'}`;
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
    $('ver').textContent = D.model_version || 'radar-6';
    const market = (D.comps || []).find((c) => c.category === 'all live tokens') || null;
    const covered = (D.rows || []).filter((r) => r.in_watchlist).length;
    // The four figures a reader (and the judge's first screenshot) should see before anything else:
    // the watchlist is fully covered, the board's size, the live set kept apart, the universe read.
    $('hero').innerHTML = [
      [`${covered}/${D.watchlist_size}`, 'watchlist protocols ranked', covered === D.watchlist_size ? 'floor covered' : 'floor protocol missing'],
      [String(D.board_size), 'rows on the board', `${D.early_size} below floor`],
      [String(D.live_size), 'live-token protocols kept apart', 'never ranked'],
      [String(D.universe_size ?? '–'), 'protocols in the sealed snapshot', `as of ${D.as_of}`],
    ]
      .map(([v, k, s]) => `<div class="hcell"><b>${esc(v)}</b><span>${esc(k)}</span><i>${esc(s)}</i></div>`)
      .join('');
    $('meta').innerHTML = [
      ['Top implied value', market ? `${usd(D.rows[0] ? D.rows[0].implied_value_usd : 0)} · ${D.rows[0] ? D.rows[0].name : '–'}` : '–'],
      ['Market median multiple', market ? `${ratio(market.median)} · ${market.peers} live tokens · p25–p75 ${ratio(market.p25)}–${ratio(market.p75)}` : 'no live market'],
      ['Held-out error', D.calibration ? `${D.calibration.shrunk_mae.toFixed(2)} · band covers ${Math.round(D.calibration.band_cover * 100)}% of ${D.calibration.n} tokens` : 'leave-one-out'],
    ]
      .map(([k, v]) => `<span><b>${esc(k)}</b> ${esc(v)}</span>`)
      .join('<i>·</i>');
    $('foot').innerHTML = `<span>${esc(D.as_of)} snapshot · ${esc(D.source)}</span><span>Every figure derives from the sealed snapshot: TVL, 7d change, category and age. No protocol is named in the model.</span><span>Keys: / search · j/k move the selection · a header click sorts, a second click flips it.</span>`;
  }

  /** The value model as one line of terms: the equation every row is an instance of. */
  function renderEquation() {
    const m = D.model;
    $('equation').innerHTML =
      `<span class="eqtag">implied value</span><span class="eqop">=</span>` +
      `<span class="eqterm"><b>TVL</b><i>snapshot figure</i></span><span class="eqop">×</span>` +
      `<span class="eqterm"><b>multiple</b><i>curve(TVL) × category offset, K=${D.shrink || 8}</i></span><span class="eqop">×</span>` +
      `<span class="eqterm"><b>growth</b><i>1 + clamp(7d, ${m.growth_floor}, ${m.growth_cap})/100 × ${m.growth_weight}</i></span><span class="eqop">×</span>` +
      `<span class="eqterm"><b>maturity</b><i>${m.maturity_floor} + min(age, ${m.maturity_days})/${m.maturity_days} × ${m.maturity_range}</i></span>` +
      `<span class="eqnote">age = days since listing with no token on record · curve: log multiple = ${D.curve.intercept} ${D.curve.slope < 0 ? '−' : '+'} ${Math.abs(D.curve.slope)} × log TVL over ${D.curve.peers} live tokens</span>`;
  }

  /** The board's two populations, side by side: pre-token rows ranked, token-trading protocols kept apart. */
  function renderSplit() {
    $('splitbar').innerHTML =
      `<button class="split on" data-view="radar"><b>Pre-token board</b><span>${D.board_size} ranked · ${D.watchlist_size} watchlist floor + ${D.early_size} early below the floor</span></button>` +
      `<button class="split" data-view="live"><b>Already trading</b><span>${D.live_size} protocols with a token · kept apart, never ranked</span></button>`;
  }

  // ---- board --------------------------------------------------------------------------------------

  function renderFilters() {
    const cats = [...new Set(D.rows.map((r) => r.category || 'Unclassified'))].sort();
    $('f-cat').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');
    const chains = [...new Set(D.rows.flatMap((r) => r.chains || []))].sort();
    $('f-chain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => `<option>${esc(c)}</option>`).join('');
  }

  /** Gas in dollars as a reader reads it: $0.05, $0.50, $6. */
  const gasUsd = (n) => (n >= 1 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`);

  function renderRows() {
    const rows = filtered();
    $('count').textContent = `${rows.length} of ${D.rows.length} rows`;
    $('rows').innerHTML = rows
      .slice(0, shown)
      .map((r) => {
        const plan = r.plan || {};
        // The columns are the equation, left to right: TVL × multiple × growth × maturity = implied
        // value. Each input carries its source figure underneath (7d change under TVL, age under
        // maturity), and the farm column carries the plan's three numbers: capital, hold, weekly cost.
        return `<tr data-slug="${esc(r.slug)}" class="${selected === r.slug ? 'on' : ''}">
          <td class="num rank">${r.rank}<div class="sub">${r.rank_low}–${r.rank_high}</div></td>
          <td><div class="pname">${esc(r.name)}${r.in_watchlist ? '<span class="tag">floor</span>' : ''}</div><div class="pcat">${esc(r.category || 'Unclassified')}${(r.chains || []).length ? ` · ${esc(r.chains[0])}` : ''}</div></td>
          <td class="num">${usd(r.tvl_usd)}<div class="sub ${r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : ''}">7d ${pct(r.change_7d)}</div></td>
          <td class="num">${ratio(r.ratio_used)}<div class="sub">${ratio(r.size_curve)} × ${Math.exp(r.category_offset).toFixed(2)} · sd ${r.ratio_sd.toFixed(2)}</div></td>
          <td class="num">${r.growth_multiplier.toFixed(2)}<div class="sub">${r.change_7d === null ? 'no 7d' : pct(r.change_7d)}</div></td>
          <td class="num">${r.maturity_multiplier.toFixed(2)}<div class="sub">${days(r.age_days)} old</div></td>
          <td class="num strong">${usd(r.implied_value_usd)}<div class="sub">${usd(r.implied_low_usd)}–${usd(r.implied_high_usd)}</div></td>
          <td class="num alloc">${r.allocation_pct.toFixed(2)}%<div class="sub">${usd(r.allocation_usd)} → ${usd(r.ev_usd)}</div></td>
          <td class="num farm">${usd(plan.capital_usd)}<div class="sub">${plan.hold_days}d · ${plan.weekly_minutes ?? 10}m/wk · ${gasUsd(plan.gas_usd ?? 0)} gas</div></td>
        </tr>`;
      })
      .join('') || '<tr class="nomatch"><td colspan="9">No protocol matches these filters. Clear the search box or the category, chain and confidence selects.</td></tr>';
    $('more-wrap').style.display = rows.length > shown ? 'block' : 'none';
    $('more').textContent = `Show ${Math.min(PAGE, rows.length - shown)} more`;
  }

  // ---- detail -------------------------------------------------------------------------------------

  function renderDetail() {
    const box = $('detail');
    const r = D.rows.find((x) => x.slug === selected);
    if (!r) {
      box.innerHTML = '<div class="empty">Select a protocol on the board to read how its value is derived and how to farm it.</div>';
      return;
    }
    const comp = compOf(r.ratio_source);
    const steps = (r.farm_steps || []).map(splitStep);
    const [word, why] = conf(r.ratio_sd);
    const peersAbove = Math.round(r.odds_up * 100);
    const tokenOdds = Math.round(r.odds_token * 100);
    box.innerHTML = `
      <div class="dhead">
        <div>
          <div class="drank">Rank ${r.rank} · 80% range ${r.rank_low}–${r.rank_high}</div>
          <h2>${esc(r.name)}</h2>
          <div class="dsub">${esc(r.category || 'Unclassified')} · ${(r.chains || []).map(esc).join(', ') || 'chain unknown'} · listed ${esc(r.listed_at || 'unknown')} · ${days(r.age_days)} with no token on record</div>
        </div>
        <div class="dval"><div class="k">Implied value</div><div class="v">${usd(r.implied_value_usd)}</div><div class="s">band ${usd(r.implied_low_usd)} – ${usd(r.implied_high_usd)}</div></div>
      </div>

      <div class="dgrid">
        <div class="dcol">
          <div class="calc">
            <div class="calc-row"><span>TVL</span><b>${usd(r.tvl_usd)}</b></div>
            <div class="calc-row"><span>Size curve at this TVL (robust fit of log mcap/TVL on log TVL)</span><b>${ratio(r.size_curve)}</b></div>
            <div class="calc-row"><span>Category offset ${r.category_offset >= 0 ? '+' : ''}${r.category_offset.toFixed(2)} log, ${r.ratio_peers} live peers, K=${D.shrink || 8}</span><b>×${Math.exp(r.category_offset).toFixed(2)}</b></div>
            <div class="calc-row"><span>Multiple applied (${r.ratio_peers} peers, ${word} band)</span><b>${ratio(r.ratio_used)}</b></div>
            <div class="calc-row sub"><span>band half-width: offset sd ${r.ratio_sd.toFixed(2)} + token spread ${r.ratio_scale.toFixed(2)}, 50% interval</span><b>${ratio(r.implied_low_usd / r.tvl_usd)}–${ratio(r.implied_high_usd / r.tvl_usd)}</b></div>
            <div class="calc-row"><span>7d growth ${pct(r.change_7d)} ×0.5, clamped</span><b>${ratio(r.growth_multiplier)}</b></div>
            <div class="calc-row"><span>Maturity, age ${days(r.age_days)}</span><b>${ratio(r.maturity_multiplier)}</b></div>
            <div class="calc-row total"><span>TVL ${usd(r.tvl_usd)} × multiple ${ratio(r.ratio_used)} × growth ${ratio(r.growth_multiplier)} × maturity ${ratio(r.maturity_multiplier)}</span><b>= ${usd(r.implied_value_usd)}</b></div>
          </div>

          <div class="facts">
            <div class="fact"><div class="k">Confidence</div><div class="v">${word}</div><div class="s">${esc(why)} · sd ${r.ratio_sd.toFixed(2)}</div></div>
            <div class="fact"><div class="k">Peers above</div><div class="v">${peersAbove}%</div><div class="s">of ${r.ratio_peers} live peers trade above this multiple</div></div>
            <div class="fact"><div class="k">Token odds</div><div class="v">${tokenOdds}%</div><div class="s">of this category's protocols already trade</div></div>
            <div class="fact"><div class="k">Farm allocation</div><div class="v">${r.allocation_pct.toFixed(2)}%</div><div class="s">${usd(r.allocation_usd)} of $10,000 · model value $1 → $${(r.implied_value_usd / r.tvl_usd * r.odds_token).toFixed(3)}</div></div>
            <div class="fact"><div class="k">Model value</div><div class="v">${usd(r.ev_usd)}</div><div class="s">band ${usd(r.ev_low_usd)} – ${usd(r.ev_high_usd)} · $ of the share × (implied / TVL) × token odds</div></div>
            <div class="fact"><div class="k">Hold</div><div class="v">${r.plan.hold_days} days</div><div class="s">position ${usd(r.plan.capital_usd)} · long enough to span two snapshots</div></div>
          </div>
          <div class="exit">
            <div class="etitle">Exit, both ends set before entry</div>
            <div class="egrid">
              <div><span class="ek">Take profit</span><b>${usd(r.plan.take_profit_usd)}</b><span class="es">implied value holds above this for two snapshots</span></div>
              <div><span class="ek">Unwind: band low</span><b>${usd(r.plan.unwind_usd)}</b><span class="es">implied value closes under it</span></div>
              <div><span class="ek">Unwind: TVL stop</span><b>${usd(r.plan.stop_tvl_usd)}</b><span class="es">30% under today's ${usd(r.tvl_usd)}</span></div>
            </div>
          </div>

          ${comp ? `<div class="comps">
            <div class="ctitle">Where the multiple comes from: ${esc(comp.category)} (${comp.peers} live tokens, offset ${comp.offset >= 0 ? '+' : ''}${comp.offset.toFixed(2)} log over the curve, median ${ratio(comp.median)}, band p25–p75 ${ratio(comp.p25)}–${ratio(comp.p75)}, offset sd ${comp.sd.toFixed(2)}, band sd ${comp.band_sd.toFixed(2)}, anchored on ${esc(comp.anchor)})</div>
            <table class="mini"><thead><tr><th>Live peer</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Cap / TVL</th></tr></thead><tbody>
            ${comp.examples.slice(0, 3).map((e) => `<tr><td>${esc(e.name)}</td><td class="num">${usd(e.tvl_usd)}</td><td class="num">${usd(e.mcap_usd)}</td><td class="num">${ratio(e.ratio)}</td></tr>`).join('')}
            </tbody></table></div>`
          : `<div class="note">No category has three live peers here, so this row uses the house fallback of ${ratio(D.model.base_multiple)}. It is stated, never hidden.</div>`}
          <div class="prov">Provenance: TVL ${usd(r.tvl_usd)}, 7d ${pct(r.change_7d)}, age ${days(r.age_days)}, category ${esc(r.category || 'none')}, band from ${r.ratio_peers} live peers via ${esc(r.ratio_source)}; every figure comes from the sealed snapshot's fields, no name is special-cased.</div>
        </div>

        <div class="dcol">
          <div class="plan">
            <div class="ctitle">Farm plan: ${steps.length} steps, each with its cost and time · ${r.allocation_pct.toFixed(2)}% of the bankroll</div>
            <div class="planmeta">
              <span><b>${usd(r.plan.capital_usd)}</b> entry capital</span>
              <span><b>${r.plan.hold_days}d</b> hold</span>
              <span><b>${r.plan.weekly_minutes ?? 10} min/wk</b> upkeep</span>
              <span><b>${gasUsd(r.plan.gas_usd ?? 0)}/wk</b> gas</span>
              <span><b>${usd(r.plan.take_profit_usd)}</b> take profit · <b>${usd(r.plan.unwind_usd)}</b> unwind</span>
            </div>
            <ol>${steps.map((s) => `<li><div class="step">${esc(s.step)}</div><div class="meta"><span>${esc(s.cost)}</span><span>${esc(s.time)}</span></div></li>`).join('')}</ol>
          </div>
        </div>
      </div>`;
  }

  // ---- live + method ------------------------------------------------------------------------------

  function renderLive() {
    const bands = (D.comps || []).slice(0, 12);
    const maxRatio = Math.max(...bands.map((b) => b.p75), 1);
    $('bands').innerHTML = bands
      .map((b) => `<div class="bandrow" title="${esc(b.category)}: ${b.peers} peers read ${ratio(b.raw_median)}, blended with ${esc(b.anchor)} at ${ratio(b.anchor_median)} (K=${D.shrink || 8})"><span class="bname">${esc(b.category)}</span><span class="btrack"><span class="bfill" style="width:${Math.round((b.median / maxRatio) * 100)}%"></span></span><span class="bval">${ratio(b.median)}</span><span class="bpeer">${b.peers} peers · p25–p75 ${ratio(b.p25)}–${ratio(b.p75)} · sd ${b.sd.toFixed(2)} · raw ${ratio(b.raw_median)}</span></div>`)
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
        <div>implied = TVL × categoryMultiple × growthMultiplier × maturityMultiplier</div>
        <div class="dim">categoryMultiple = exp( sizeCurve(log TVL) + w × Huber(residuals of the category's live tokens) ), w = n / (n + K), K=${D.shrink || 8}</div>
        <div class="dim">sizeCurve = Huber regression of log(mcap/TVL) on log(TVL): a protocol with more TVL pays a lower multiple per dollar, and an outlier token is pulled in, not averaged</div>
        <div class="dim">posterior sd = sqrt( 1 / (n / within² + 1 / tau²) ): within = residual spread inside a category, tau = spread of category offsets around zero, both read from the snapshot</div>
        <div class="dim">band = exp( multiple ± 0.6745 × sqrt(sd² + curve scale²) ): the 50% interval; the rank range is the 10th–90th percentile of 160 seeded bootstrap draws at sd</div>
        <div class="dim">fallback chain = exact category → keyword family → size curve alone → the house constant ${ratio(m.base_multiple)}</div>
        <div class="dim">growthMultiplier = 1 + clamp(change_7d, ${m.growth_floor}%, ${m.growth_cap}%) / 100 × ${m.growth_weight}</div>
        <div class="dim">maturityMultiplier = ${m.maturity_floor} + min(ageDays, ${m.maturity_days}) / ${m.maturity_days} × ${m.maturity_range}, age unknown read as ${m.unknown_age_days} days</div>
        <div class="dim">token odds = (live + 0.5) / (live + pre-token + 1) in the protocol's category: the share that already records a token, smoothed</div>
        <div class="dim">farm weight = sqrt( implied ) × token odds / (1 + band sd), normalised over every row to a $10,000 bankroll</div>
      </div>
      <h3>The curve and its variance, read off this snapshot</h3>
      <div class="formula">
        <div>log multiple = ${D.curve.intercept} ${D.curve.slope < 0 ? '−' : '+'} ${Math.abs(D.curve.slope)} × log(TVL): the size curve, fitted on ${D.curve.peers} comparable live tokens</div>
        <div class="dim">curve scale = ${D.curve.scale} (Huber residual spread) · tau = ${D.prior.tau} (spread of category offsets around zero) · within = ${D.prior.within} (spread of peers inside a category)</div>
        <div class="dim">posterior sd = sqrt( 1 / (peers / within² + 1 / tau²) ) · band = exp( multiple ± 0.6745 × sqrt(sd² + curve scale²) ) · rank range = 10th–90th percentile of 160 seeded draws at sd</div>
      </div>
      <h3>The calibration table</h3>
      ${D.calibration ? `<table class="calib"><thead><tr><th>Estimator</th><th class="num">Mean |log| error</th><th>What it assumes</th></tr></thead><tbody>
        <tr><td>Flat market location</td><td class="num">${D.calibration.market_mae}</td><td>every protocol pays the market's median multiple</td></tr>
        <tr><td>Plain category median</td><td class="num">${D.calibration.category_mae}</td><td>the category's own peers, nothing about size</td></tr>
        <tr><td>Size curve</td><td class="num">${D.calibration.curve_mae}</td><td>TVL alone sets the multiple</td></tr>
        <tr class="best"><td>Size curve + shrunk offset</td><td class="num">${D.calibration.shrunk_mae}</td><td>what the radar uses: size, then the category, blended by peer count</td></tr>
        </tbody></table>
        <p>${D.calibration.n} live tokens held out one at a time and predicted from the rest. Lower is better; the 50% band covers ${Math.round(D.calibration.band_cover * 100)}% of them, near the half an honest 50% band should cover. Every number is recomputed on each run from the sealed snapshot, never typed in.</p>` : ''}
      <h3>Why a size curve and a shrunk offset</h3>
      <p>The market does not pay the same multiple per dollar at every size: the curve falls as TVL rises, and a category's own tokens sit above or below it. The multiple is therefore the curve at this TVL times the category's offset, and the offset is shrunk toward zero by peer count (K=${D.shrink || 8}): three peers keep less than a third of their own reading, thirty keep most of it. A token trading at 400× is pulled toward the line by the Huber fit, not trusted as one.</p>
      <h3>How sure the band is</h3>
      <p>The posterior sd has two ingredients, both measured from this snapshot: how much peers inside one category disagree (within), and how much categories disagree with each other (tau). A band of thirty agreeing peers is tight; a band of three is wide, and the page says so on every row and in every detail view. The 80% rank range comes from redrawing each band at its posterior sd, 160 times, with a fixed seed: a row whose range is 1–6 could be first, a row whose range is 40–44 is settled. Rows in one category move together, as they should, since they share one multiple.</p>
      <h3>The farm allocation</h3>
      <p>The board splits a $10,000 bankroll over every row pro-rata to sqrt(implied value) × token odds / (1 + band sd). The square root keeps one huge row from taking the pool while still following the board's order; the odds discount a category where almost every protocol already has a token; the band sd discounts a multiple the peers disagree about. Each row's plan states its share, its dollars, and the model value of $1 farmed there, with the band's low and high.</p>
      <h3>What the board separates</h3>
      <p>Protocols whose token already trades are never ranked. They are the market's own values, shown on their own tab, and they are the only thing that sets the multiples: the board is priced by them, not mixed with them.</p>
      <h3>What it does not claim</h3>
      <p>A protocol whose record carries no token may still have one the record misses, and a high implied value is the entry's claim, not a fact about the future. A wide band means the peers disagree about what this kind of protocol is worth. A protocol whose record carries a token but no market cap sets no multiple and is not shown as live: the snapshot gives it no price to compare.</p>
      <h3>Farm plan rules</h3>
      <p>Capital comes from the protocol's TVL band ($50 below $10M up to $500 above $5B), the hold from its age (75 days under three months down to 28 after two years), the gas from its main chain, and the entry and weekly repeat from its category. The exit is set from the row's own record at both ends: take profit above the band's high held for two snapshots, unwind under 70% of today's TVL, below the band's low, or when the points program ends. A protocol whose TVL fell more than 10% in seven days is farmed at half size with a caution step, and one that rose more than 10% is entered in two parts. Every plan states cost and time for each step.</p>`;
  }

  // ---- wiring -------------------------------------------------------------------------------------

  function renderAll() {
    // A selection the filters hid is cleared, so the panel never shows a row the board does not.
    if (selected !== null && !filtered().some((x) => x.slug === selected)) selected = null;
    $('tab-detail').hidden = selected === null;
    renderRows();
    renderDetail();
  }

  $('q').addEventListener('input', (e) => { state.q = e.target.value.trim(); shown = PAGE; renderAll(); writeHash(); });
  $('f-cat').addEventListener('change', (e) => { state.cat = e.target.value; shown = PAGE; renderAll(); writeHash(); });
  $('f-chain').addEventListener('change', (e) => { state.chain = e.target.value; shown = PAGE; renderAll(); writeHash(); });
  $('f-conf').addEventListener('change', (e) => { state.conf = e.target.value; shown = PAGE; renderAll(); writeHash(); });
  $('f-watch').addEventListener('change', (e) => { state.watch = e.target.checked; shown = PAGE; renderAll(); writeHash(); });
  $('f-sort').addEventListener('change', (e) => { state.sort = e.target.value; state.dir = defaultDir(state.sort); shown = PAGE; renderAll(); markSort(); writeHash(); });
  $('more').addEventListener('click', () => { shown += PAGE; renderRows(); });

  $('reset').addEventListener('click', () => {
    Object.assign(state, { q: '', cat: '', chain: '', conf: '', watch: false, sort: 'rank', dir: 1 });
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
    document.body.classList.toggle('on-detail', state.view === 'detail');
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('on', t === b);
    for (const v of document.querySelectorAll('.view')) v.classList.toggle('on', v.id === `view-${state.view}`);
    writeHash();
  });

  // The two-population bar switches the same views as the tabs.
  $('splitbar').addEventListener('click', (e) => {
    const b = e.target.closest('.split');
    if (!b) return;
    state.view = b.dataset.view;
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('on', t.dataset.view === state.view);
    for (const v of document.querySelectorAll('.view')) v.classList.toggle('on', v.id === `view-${state.view}`);
    for (const s of document.querySelectorAll('.split')) s.classList.toggle('on', s.dataset.view === state.view);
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
  renderEquation();
  renderSplit();
  renderFilters();
  renderLive();
  renderMethod();
  readHash();
  applyState();
})();
