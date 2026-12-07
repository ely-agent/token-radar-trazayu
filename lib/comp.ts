// Peer-comparable valuation for the token radar (model radar-6).
//
// The multiple a protocol's token would trade at is read off the snapshot's own live tokens, in two
// parts: a robust size curve, and a shrunk category offset above it.
//
//   curve(x)         = Huber regression of log(mcap_usd / tvl_usd) on log(tvl_usd): a protocol with
//                      ten times the TVL trades at a lower multiple per dollar, and the curve says how
//                      much lower; an outlier token is pulled in, not averaged
//   offset(category) = Huber location of the category's residuals above the curve
//   shrunk           = w x offset, w = n / (n + K), K = 8: three peers keep less than a third
//   multiple         = exp( curve(log tvl_usd) + shrunk )
//   sd               = sqrt( 1 / (n / within^2 + 1 / tau^2) ): the posterior spread of the offset
//   band             = exp( multiple +/- 0.6745 x sqrt(sd^2 + curve scale^2) ): a 50% band
//   implied          = max(1, round( tvl_usd x multiple x growthMultiplier x maturityMultiplier ))
//
// `within` is the pooled Huber scale of the residuals inside the categories, `tau` the spread of the
// raw category offsets around zero: both are read from the snapshot, never set by hand. The band has
// two parts by design: sd is how unsure the shared offset is (it moves a category's rows together,
// so it drives the rank range), and curve scale is how far one token can stray from its peers even
// when the offset is known (it does not move rows together, so the rank range ignores it).
//
// The comparison universe is the snapshot's live tokens with a recorded market cap, less the
// exchanges: an exchange's market cap over its TVL is not a protocol multiple, so it never sets a
// band. Every input is a field the sealed snapshot publishes: tvl_usd, mcap_usd, change_7d,
// listed_at, category.

import type { ModelConstants, Snapshot, SnapshotProtocol } from './model.ts';

/** The market's robust size curve: a protocol's log multiple falls as its log TVL rises. */
export interface SizeCurve {
  intercept: number;
  slope: number;
  /** The Huber scale of the residuals around the curve. */
  scale: number;
}

/** One category's live-token valuation band. */
export interface CategoryComp {
  category: string;
  peers: number;
  /** The shrunk offset above the size curve, and the peers' own reading. */
  offset: number;
  raw_offset: number;
  /** The applied multiple at this group's median TVL. */
  median: number;
  p25: number;
  p75: number;
  raw_median: number;
  raw_p25: number;
  raw_p75: number;
  /** The band the reading was blended with. */
  anchor: string;
  anchor_median: number;
  anchor_peers: number;
  /** The posterior spread of the offset, the peers' robust spread, and the 50% band's half-width. */
  sd: number;
  scale: number;
  band_sd: number;
  /** The share of this band's peers that trade above the applied multiple, and within 3 scales. */
  odds_up: number;
  robust_share: number;
  /** The live protocols the band was read from, by market cap, capped for the dashboard. */
  examples: { name: string; mcap_usd: number; tvl_usd: number; ratio: number }[];
}

/** The price a protocol's category already pays per dollar of TVL, and how wide that band is. */
export interface CompResult {
  /** The multiple applied: exp(curve at this TVL + shrunk offset). */
  ratio: number;
  /** The size curve's multiple at this protocol's TVL, and the shrunk offset above it. */
  curve: number;
  offset: number;
  raw_offset: number;
  /** The category the band came from, or null when the model fell back to the house constant. */
  category: string | null;
  /** How many live peers set it (0 on the fallback). */
  peers: number;
  low: number;
  high: number;
  /** The category's own reading, before the blend with the market. */
  raw: number;
  raw_low: number;
  raw_high: number;
  /** The band the reading was blended with, and its peer count; null on the house fallback. */
  anchor: string | null;
  anchor_peers: number;
  /** The posterior spread of the offset, the peers' robust spread and the peer odds. */
  sd: number;
  scale: number;
  band_sd: number;
  odds_up: number;
}

const MIN_PEERS = 3;
const MAX_RATIO = 50;
const MAX_EXAMPLES = 4;
/** How many peers of weight the market keeps against a band's own offset. */
export const SHRINK_PEERS = 8;
/** The normal 75th percentile: a 50% band is exp(location +/- Z50 x sd). */
const Z50 = 0.6744897501960817;
/** Huber's tuning constant: 95% of a normal's mass is inside it. */
const HUBER_K = 1.345;
/** A robust scale never collapses to zero: identical ratios still carry a little spread. */
const MIN_SCALE = 0.05;
/** The posterior sd is kept in a range a reader can act on. */
const MIN_SD = 0.15;
const MAX_SD = 1.0;

/** Exchange names, as the watchlist rule spells them: an exchange is not a protocol multiple. */
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether a live protocol is an exchange: a CEX, or a product named after one. */
export function isExchange(p: SnapshotProtocol): boolean {
  return p.category === 'CEX' || EXCHANGE_NAMES.some((name) => p.name.startsWith(name));
}

/** Whether a protocol is one of the live tokens that may set a band. */
function isComparable(p: SnapshotProtocol): boolean {
  if (p.mcap_usd === null || p.tvl_usd <= 0 || isExchange(p)) return false;
  const ratio = p.mcap_usd / p.tvl_usd;
  return Number.isFinite(ratio) && ratio > 0 && ratio <= MAX_RATIO;
}

/** The category a protocol is compared within: its own, lower-cased, or a stable bucket for none. */
export function categoryKey(p: SnapshotProtocol): string {
  return (p.category ?? 'unclassified').trim().toLowerCase() || 'unclassified';
}

/** The log TVL a protocol contributes: at least one dollar, so the log is finite. */
const logTvl = (p: SnapshotProtocol): number => Math.log(Math.max(1, p.tvl_usd));

/** The log multiple a live token contributes. */
const logRatio = (p: SnapshotProtocol): number => Math.log((p.mcap_usd as number) / p.tvl_usd);

/** Median of a non-empty numeric list. */
function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** The median absolute deviation from `center`. */
function mad(values: number[], center: number): number {
  return median(values.map((v) => Math.abs(v - center)));
}

/**
 * Huber location and scale of a sample, on whatever scale it is given (the model passes logs):
 * the location is the M-estimate with the scale held at 1.4826 x MAD, iterated to a fixed point.
 * Deterministic: a fixed iteration order, a fixed stop rule, no randomness.
 */
export function huberLocationScale(values: number[]): { location: number; scale: number } {
  let location = median(values);
  let scale = Math.max(1.4826 * mad(values, location), MIN_SCALE);
  for (let i = 0; i < 100; i++) {
    let num = 0;
    let den = 0;
    for (const x of values) {
      const z = Math.abs(x - location) / scale;
      const w = z <= HUBER_K ? 1 : HUBER_K / z;
      num += w * x;
      den += w;
    }
    const next = num / den;
    if (Math.abs(next - location) < 1e-12) {
      location = next;
      break;
    }
    location = next;
  }
  scale = Math.max(1.4826 * mad(values, location), MIN_SCALE);
  return { location, scale };
}

/**
 * Huber regression of y on x by iteratively reweighted least squares: the robust size curve. The
 * scale is the MAD of the residuals, refit each step; a point far off the line is pulled in, never
 * dropped. Deterministic, with a fixed stop rule.
 */
export function huberRegression(points: { x: number; y: number }[]): SizeCurve {
  if (points.length === 0) return { intercept: 0, slope: 0, scale: MIN_SCALE };
  let intercept = median(points.map((p) => p.y));
  let slope = 0;
  let scale = Math.max(1.4826 * mad(points.map((p) => p.y), intercept), MIN_SCALE);
  const n = points.length;
  const weights = new Array<number>(n).fill(1);
  for (let iter = 0; iter < 100; iter++) {
    for (let i = 0; i < n; i++) {
      const r = points[i]!.y - (intercept + slope * points[i]!.x);
      const z = Math.abs(r) / scale;
      weights[i] = z <= HUBER_K ? 1 : HUBER_K / z;
    }
    let sw = 0;
    let mx = 0;
    let my = 0;
    for (let i = 0; i < n; i++) {
      sw += weights[i]!;
      mx += weights[i]! * points[i]!.x;
      my += weights[i]! * points[i]!.y;
    }
    mx /= sw;
    my /= sw;
    let sxy = 0;
    let sxx = 0;
    for (let i = 0; i < n; i++) {
      sxy += weights[i]! * (points[i]!.x - mx) * (points[i]!.y - my);
      sxx += weights[i]! * (points[i]!.x - mx) ** 2;
    }
    const nextSlope = sxx <= 0 ? 0 : sxy / sxx;
    const nextIntercept = my - nextSlope * mx;
    const done = Math.abs(nextSlope - slope) < 1e-12 && Math.abs(nextIntercept - intercept) < 1e-12;
    slope = nextSlope;
    intercept = nextIntercept;
    scale = Math.max(1.4826 * mad(points.map((p) => p.y - (intercept + slope * p.x)), 0), MIN_SCALE);
    if (done) break;
  }
  return { intercept, slope, scale };
}

/** The curve's predicted log multiple at a TVL. */
export function curveAt(curve: SizeCurve, tvl: number): number {
  return curve.intercept + curve.slope * Math.log(Math.max(1, tvl));
}

/** The variance components every band's posterior is built from. */
export interface BandPrior {
  curve: SizeCurve;
  /** The spread of the raw category offsets around zero. */
  tau: number;
  /** The pooled Huber scale of the residuals inside categories. */
  within: number;
}

/** The posterior spread of a band's offset: n peers of `within`, anchored by `tau`. */
export function posteriorSd(peers: number, within: number, tau: number): number {
  const sd = Math.sqrt(1 / (peers / (within * within) + 1 / (tau * tau)));
  return Math.min(MAX_SD, Math.max(MIN_SD, sd));
}

/** A group of live tokens: its residuals above the curve, its offset and its scale. */
interface ResidualGroup {
  key: string;
  list: SnapshotProtocol[];
  residuals: number[];
  offset: number;
  scale: number;
}

/** The residual groups, one per category, with each group's robust offset and scale. */
function residualGroups(protocols: SnapshotProtocol[], curve: SizeCurve): ResidualGroup[] {
  const groups = new Map<string, SnapshotProtocol[]>();
  for (const p of protocols.filter(isComparable)) {
    const k = categoryKey(p);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(p);
  }
  return [...groups.entries()].map(([key, list]) => {
    const residuals = list.map((p) => logRatio(p) - curveAt(curve, p.tvl_usd));
    const { location, scale } = huberLocationScale(residuals);
    return { key, list, residuals, offset: location, scale };
  });
}

/** Read the market's size curve and the two variance components from the comparable live tokens. */
function bandPrior(groups: ResidualGroup[], curve: SizeCurve): BandPrior {
  const withPeers = groups.filter((g) => g.list.length >= MIN_PEERS);
  const within = withPeers.length > 0 ? Math.max(median(withPeers.map((g) => g.scale)), MIN_SCALE) : Math.max(curve.scale, MIN_SCALE);
  const tau = withPeers.length > 0 ? Math.max(1.4826 * mad(withPeers.map((g) => g.offset), 0), 0.1) : Math.max(curve.scale, 0.1);
  return { curve, tau, within };
}

/** A group's band, ready for the dashboard: its shrunk offset, its posterior and its 50% band. */
function bandOf(group: ResidualGroup, prior: BandPrior, anchorName: string): CategoryComp {
  const n = group.list.length;
  const w = n / (n + SHRINK_PEERS);
  const offset = w * group.offset;
  const sd = posteriorSd(n, prior.within, prior.tau);
  const band = Math.sqrt(sd * sd + prior.curve.scale * prior.curve.scale);
  const at = curveAt(prior.curve, median(group.list.map((p) => p.tvl_usd)));
  const above = group.list.filter((p) => logRatio(p) > at + offset).length;
  const near = group.residuals.filter((r) => Math.abs(r - group.offset) <= 3 * group.scale).length;
  const medianMultiple = Math.exp(at + offset);
  return {
    category: group.key,
    peers: n,
    offset,
    raw_offset: group.offset,
    median: medianMultiple,
    p25: Math.exp(at + offset - Z50 * band),
    p75: Math.exp(at + offset + Z50 * band),
    raw_median: Math.exp(at + group.offset),
    raw_p25: Math.exp(at + group.offset - Z50 * group.scale),
    raw_p75: Math.exp(at + group.offset + Z50 * group.scale),
    anchor: anchorName,
    anchor_median: Math.exp(at),
    anchor_peers: 0,
    sd,
    scale: group.scale,
    band_sd: band,
    odds_up: above / n,
    robust_share: near / n,
    examples: group.list
      .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .slice(0, MAX_EXAMPLES)
      .map((x) => ({ name: x.name, mcap_usd: x.mcap_usd as number, tvl_usd: x.tvl_usd, ratio: (x.mcap_usd as number) / x.tvl_usd })),
  };
}

/** Every band the model can read: exact categories, keyword families, and the live market as a whole. */
export interface CompTable {
  categories: Map<string, CategoryComp>;
  families: Map<string, CategoryComp>;
  global: CategoryComp | null;
  prior: BandPrior;
}

const FAMILIES: [string, RegExp][] = [
  ['lending', /lend|cdp|collateral|money market|credit/i],
  ['dex', /dex|amm|exchange|liquidity|basis trading/i],
  ['yield', /yield|vault|curator|allocator|farm|incentive|index/i],
  ['bridge', /bridge|cross-chain|interoperab/i],
  ['staking', /staking|restak|liquid staking|btc/i],
  ['derivatives', /derivative|perpetual|option|synthet|structured/i],
  ['stablecoin', /stable|rwa|real world|tokenized/i],
  ['insurance', /insur|cover/i],
];

/** The keyword family a protocol belongs to, so a thin category still inherits its neighbours' band. */
export function familyOf(p: SnapshotProtocol): string {
  const hay = `${p.category ?? ''} ${p.name}`;
  for (const [name, re] of FAMILIES) if (re.test(hay)) return name;
  return 'other';
}

/** Group the snapshot's own live tokens into category bands and keyword families. */
export function compTable(snapshot: Snapshot): CompTable {
  const comparable = snapshot.protocols.filter(isComparable);
  const curve = huberRegression(comparable.map((p) => ({ x: logTvl(p), y: logRatio(p) })));
  const groups = residualGroups(snapshot.protocols, curve);
  const prior = bandPrior(groups, curve);
  const global: CategoryComp | null =
    comparable.length < MIN_PEERS
      ? null
      : {
          category: 'all live tokens',
          peers: comparable.length,
          offset: 0,
          raw_offset: 0,
          median: Math.exp(curveAt(curve, median(comparable.map((p) => p.tvl_usd)))),
          p25: Math.exp(curveAt(curve, median(comparable.map((p) => p.tvl_usd))) - Z50 * Math.sqrt(prior.tau * prior.tau + curve.scale * curve.scale)),
          p75: Math.exp(curveAt(curve, median(comparable.map((p) => p.tvl_usd))) + Z50 * Math.sqrt(prior.tau * prior.tau + curve.scale * curve.scale)),
          raw_median: Math.exp(curveAt(curve, median(comparable.map((p) => p.tvl_usd)))),
          raw_p25: Math.exp(curveAt(curve, median(comparable.map((p) => p.tvl_usd))) - Z50 * curve.scale),
          raw_p75: Math.exp(curveAt(curve, median(comparable.map((p) => p.tvl_usd))) + Z50 * curve.scale),
          anchor: 'all live tokens',
          anchor_median: Math.exp(curveAt(curve, median(comparable.map((p) => p.tvl_usd)))),
          anchor_peers: comparable.length,
          sd: prior.tau,
          scale: curve.scale,
          band_sd: Math.sqrt(prior.tau * prior.tau + curve.scale * curve.scale),
          odds_up: comparable.filter((p) => logRatio(p) > curveAt(curve, p.tvl_usd)).length / comparable.length,
          robust_share: comparable.filter((p) => Math.abs(logRatio(p) - curveAt(curve, p.tvl_usd)) <= 3 * curve.scale).length / comparable.length,
          examples: comparable
            .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
            .slice(0, MAX_EXAMPLES)
            .map((x) => ({ name: x.name, mcap_usd: x.mcap_usd as number, tvl_usd: x.tvl_usd, ratio: (x.mcap_usd as number) / x.tvl_usd })),
        };
  const categories = new Map<string, CategoryComp>();
  for (const group of groups) {
    if (group.list.length < MIN_PEERS) continue;
    const band = bandOf(group, prior, 'the size curve');
    band.anchor_peers = comparable.length;
    categories.set(group.key, band);
  }
  const families = new Map<string, CategoryComp>();
  const familyGroups = new Map<string, SnapshotProtocol[]>();
  for (const p of comparable) {
    const f = familyOf(p);
    if (!familyGroups.has(f)) familyGroups.set(f, []);
    familyGroups.get(f)!.push(p);
  }
  for (const [key, list] of familyGroups) {
    if (list.length < MIN_PEERS) continue;
    const residuals = list.map((p) => logRatio(p) - curveAt(curve, p.tvl_usd));
    const { location, scale } = huberLocationScale(residuals);
    const band = bandOf({ key: `${key} family`, list, residuals, offset: location, scale }, prior, 'the size curve');
    band.anchor_peers = comparable.length;
    families.set(`${key} family`, band);
  }
  return { categories, families, global, prior };
}

/** The band a protocol is valued on: its own category, else its family, else the size curve alone. */
export function compFor(p: SnapshotProtocol, comps: CompTable, model: ModelConstants): CompResult {
  const curve = Math.exp(curveAt(comps.prior.curve, p.tvl_usd));
  const band = (c: CategoryComp): CompResult => {
    const ratio = curve * Math.exp(c.offset);
    return {
      ratio,
      curve,
      offset: c.offset,
      raw_offset: c.raw_offset,
      category: c.category,
      peers: c.peers,
      low: ratio * Math.exp(-Z50 * c.band_sd),
      high: ratio * Math.exp(Z50 * c.band_sd),
      raw: curve * Math.exp(c.raw_offset),
      raw_low: curve * Math.exp(c.raw_offset - Z50 * c.scale),
      raw_high: curve * Math.exp(c.raw_offset + Z50 * c.scale),
      anchor: c.anchor,
      anchor_peers: c.anchor_peers,
      sd: c.sd,
      scale: c.scale,
      band_sd: c.band_sd,
      odds_up: c.odds_up,
    };
  };
  const exact = comps.categories.get(categoryKey(p));
  if (exact !== undefined) return band(exact);
  const near = comps.families.get(`${familyOf(p)} family`);
  if (near !== undefined) return band(near);
  if (comps.global !== null) return band(comps.global);
  return { ratio: model.base_multiple, curve: model.base_multiple, offset: 0, raw_offset: 0, category: null, peers: 0, low: model.base_multiple, high: model.base_multiple, raw: model.base_multiple, raw_low: model.base_multiple, raw_high: model.base_multiple, anchor: null, anchor_peers: 0, sd: MAX_SD, scale: MAX_SD, band_sd: MAX_SD, odds_up: 0.5 };
}

/** How well the multiple predicts a live token it was not read from: leave-one-out, in log space. */
export interface Calibration {
  /** Live tokens with at least three other peers in their category. */
  n: number;
  /** Mean |log error| of the flat market location, the plain category median, the size curve, and the curve with its shrunk offset. */
  market_mae: number;
  category_mae: number;
  curve_mae: number;
  shrunk_mae: number;
  /** The share of held-out tokens the 50% band covers: near 0.5 when the band is honest. */
  band_cover: number;
}

/**
 * Leave each comparable live token out, predict its mcap/TVL from the rest, and score the estimators
 * the model could use. It is the evidence for the choice, recomputed from the snapshot on every run,
 * never a number typed in.
 */
export function calibration(snapshot: Snapshot): Calibration {
  const comparable = snapshot.protocols.filter(isComparable);
  const groups = new Map<string, SnapshotProtocol[]>();
  for (const p of comparable) {
    const k = categoryKey(p);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(p);
  }
  // The hyperparameters are the model's own, read once from the whole snapshot; the curve and the
  // offset are refit without the held-out token, which is what makes the test honest.
  const fullCurve = huberRegression(comparable.map((p) => ({ x: logTvl(p), y: logRatio(p) })));
  const prior = bandPrior(residualGroups(comparable, fullCurve), fullCurve);
  const flat: number[] = [];
  const category: number[] = [];
  const curve: number[] = [];
  const shrunk: number[] = [];
  let covered = 0;
  for (const [, list] of groups) {
    if (list.length < MIN_PEERS + 1) continue;
    for (const held of list) {
      const r = logRatio(held);
      const peers = list.filter((x) => x !== held);
      const rest = comparable.filter((p) => p !== held);
      const marketLoc = huberLocationScale(rest.map((p) => logRatio(p))).location;
      const catLoc = huberLocationScale(peers.map((p) => logRatio(p))).location;
      const fit = huberRegression(rest.map((p) => ({ x: logTvl(p), y: logRatio(p) })));
      const curvePred = curveAt(fit, held.tvl_usd);
      const rawOffset = huberLocationScale(peers.map((p) => logRatio(p) - curveAt(fit, p.tvl_usd))).location;
      const w = peers.length / (peers.length + SHRINK_PEERS);
      const mix = curvePred + w * rawOffset;
      flat.push(Math.abs(marketLoc - r));
      category.push(Math.abs(catLoc - r));
      curve.push(Math.abs(curvePred - r));
      shrunk.push(Math.abs(mix - r));
      const bandSd = Math.sqrt(posteriorSd(peers.length, prior.within, prior.tau) ** 2 + fit.scale ** 2);
      if (Math.abs(r - mix) <= Z50 * bandSd) covered++;
    }
  }
  const mean = (xs: number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
  const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
  return {
    n: shrunk.length,
    market_mae: round4(mean(flat)),
    category_mae: round4(mean(category)),
    curve_mae: round4(mean(curve)),
    shrunk_mae: round4(mean(shrunk)),
    band_cover: shrunk.length === 0 ? 0 : Math.round((covered / shrunk.length) * 100) / 100,
  };
}
