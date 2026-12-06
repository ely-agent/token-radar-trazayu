// Peer-comparable valuation for the token radar (model radar-3).
//
// The house starter multiplies TVL by one constant. This module replaces that constant with a figure
// the snapshot itself carries: the market cap per dollar of TVL that protocols in the SAME category
// already trade at. A lending protocol's token is priced against other lending tokens, a DEX against
// other DEXes, so the implied value follows the snapshot's own live data and no list of names.
//
//   ratio(category)  = median( mcap_usd / tvl_usd ) over live-token protocols in that category (n >= 3)
//   ratio(no peers)  = the keyword family's median, then the whole live market's, then the house constant
//   shrunk           = (n x median + K x market median) / (n + K), K = 4: a band with three peers is
//                      half its own reading and half the market's, a band with seventeen is mostly its own
//   implied          = max(1, round( tvl_usd x ratio x growthMultiplier x maturityMultiplier ))
//   band             = the same product with the shrunk 25th and 75th percentile ratios
//
// The comparison universe is the snapshot's live tokens with a recorded market cap, less the
// exchanges: an exchange's market cap over its TVL is not a protocol multiple, so it never sets a band.
// Every input is a field the sealed snapshot publishes: tvl_usd, mcap_usd, change_7d, listed_at, category.

import type { ModelConstants, Snapshot, SnapshotProtocol } from './model.ts';

/** One category's live-token valuation band. */
export interface CategoryComp {
  category: string;
  peers: number;
  /** The applied band: the raw percentiles blended with the market's by peer count. */
  median: number;
  p25: number;
  p75: number;
  /** The band as its own peers read, before the blend. */
  raw_median: number;
  raw_p25: number;
  raw_p75: number;
  /** The band the raw one was blended with. */
  anchor: string;
  anchor_median: number;
  anchor_peers: number;
  /** The live protocols the band was read from, by market cap, capped for the dashboard. */
  examples: { name: string; mcap_usd: number; tvl_usd: number; ratio: number }[];
}

/** The price a protocol's category already pays per dollar of TVL, and how wide that band is. */
export interface CompResult {
  /** The ratio applied. */
  ratio: number;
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
}

const MIN_PEERS = 3;
const MAX_RATIO = 50;
const MAX_EXAMPLES = 4;
/** How many peers of weight the market median keeps against a band's own reading. */
export const SHRINK_PEERS = 4;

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

/** Median of a non-empty numeric list. */
function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** The percentile of a sorted numeric list, linearly interpolated. */
function percentile(sorted: number[], q: number): number {
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** One band's raw reading: its own percentiles and how many peers set them. */
interface RawBand {
  median: number;
  p25: number;
  p75: number;
  peers: number;
}

/** A raw band from its ratios. */
function rawBand(ratios: number[]): RawBand {
  const sorted = [...ratios].sort((a, b) => a - b);
  return { median: median(sorted), p25: percentile(sorted, 0.25), p75: percentile(sorted, 0.75), peers: sorted.length };
}

/** The raw reading blended with the anchor by peer count: K peers of weight for the anchor. */
function blend(raw: RawBand, anchor: RawBand): RawBand {
  const w = raw.peers / (raw.peers + SHRINK_PEERS);
  const mix = (a: number, b: number): number => w * a + (1 - w) * b;
  return { median: mix(raw.median, anchor.median), p25: mix(raw.p25, anchor.p25), p75: mix(raw.p75, anchor.p75), peers: raw.peers };
}

/** The protocol groups a band is read from, keyed by `key`. */
function groupBy(protocols: SnapshotProtocol[], key: (p: SnapshotProtocol) => string): Map<string, SnapshotProtocol[]> {
  const groups = new Map<string, SnapshotProtocol[]>();
  for (const p of protocols) {
    if (!isComparable(p)) continue;
    const k = key(p);
    const list = groups.get(k) ?? [];
    list.push(p);
    groups.set(k, list);
  }
  return groups;
}

/** A group's band, ready for the dashboard, blended with `anchor`. */
function bandOf(key: string, list: SnapshotProtocol[], anchor: RawBand, anchorName: string): CategoryComp {
  const raw = rawBand(list.map((p) => (p.mcap_usd as number) / p.tvl_usd));
  const applied = blend(raw, anchor);
  return {
    category: key,
    peers: raw.peers,
    median: applied.median,
    p25: applied.p25,
    p75: applied.p75,
    raw_median: raw.median,
    raw_p25: raw.p25,
    raw_p75: raw.p75,
    anchor: anchorName,
    anchor_median: anchor.median,
    anchor_peers: anchor.peers,
    examples: list
      .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number))
      .slice(0, MAX_EXAMPLES)
      .map((x) => ({ name: x.name, mcap_usd: x.mcap_usd as number, tvl_usd: x.tvl_usd, ratio: (x.mcap_usd as number) / x.tvl_usd })),
  };
}

/** Every band the model can read: exact categories, keyword families, and the live market as a whole. */
export interface CompTable {
  categories: Map<string, CategoryComp>;
  families: Map<string, CategoryComp>;
  global: CategoryComp | null;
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
  const globalRaw = rawBand(comparable.map((p) => (p.mcap_usd as number) / p.tvl_usd));
  const global: CategoryComp | null =
    globalRaw.peers < MIN_PEERS
      ? null
      : {
          category: 'all live tokens',
          peers: globalRaw.peers,
          median: globalRaw.median,
          p25: globalRaw.p25,
          p75: globalRaw.p75,
          raw_median: globalRaw.median,
          raw_p25: globalRaw.p25,
          raw_p75: globalRaw.p75,
          anchor: 'all live tokens',
          anchor_median: globalRaw.median,
          anchor_peers: globalRaw.peers,
          examples: comparable
            .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number))
            .slice(0, MAX_EXAMPLES)
            .map((x) => ({ name: x.name, mcap_usd: x.mcap_usd as number, tvl_usd: x.tvl_usd, ratio: (x.mcap_usd as number) / x.tvl_usd })),
        };
  const anchor = globalRaw;
  const categories = new Map<string, CategoryComp>();
  for (const [key, list] of groupBy(snapshot.protocols, categoryKey)) {
    if (list.length < MIN_PEERS) continue;
    categories.set(key, bandOf(key, list, anchor, 'all live tokens'));
  }
  const families = new Map<string, CategoryComp>();
  for (const [key, list] of groupBy(snapshot.protocols, familyOf)) {
    if (list.length < MIN_PEERS) continue;
    families.set(key, bandOf(`${key} family`, list, anchor, 'all live tokens'));
  }
  return { categories, families, global };
}

/** The band a protocol is valued on: its own category, else its family, else the whole live market. */
export function compFor(p: SnapshotProtocol, comps: CompTable, model: ModelConstants): CompResult {
  const band = (c: CategoryComp): CompResult => ({
    ratio: c.median,
    category: c.category,
    peers: c.peers,
    low: c.p25,
    high: c.p75,
    raw: c.raw_median,
    raw_low: c.raw_p25,
    raw_high: c.raw_p75,
    anchor: c.anchor,
    anchor_peers: c.anchor_peers,
  });
  const exact = comps.categories.get(categoryKey(p));
  if (exact !== undefined) return band(exact);
  const near = comps.families.get(familyOf(p));
  if (near !== undefined) return band(near);
  if (comps.global !== null) return band(comps.global);
  return { ratio: model.base_multiple, category: null, peers: 0, low: model.base_multiple, high: model.base_multiple, raw: model.base_multiple, raw_low: model.base_multiple, raw_high: model.base_multiple, anchor: null, anchor_peers: 0 };
}
