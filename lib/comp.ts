// Peer-comparable valuation for the token radar (model radar-2).
//
// The house starter multiplies TVL by one constant. This module replaces that constant with a figure the
// snapshot itself carries: the market cap per dollar of TVL that protocols in the SAME category already
// trade at. A lending protocol's token is priced against other lending tokens, a DEX against other DEXes,
// so the implied value follows the snapshot's own live data and no list of names.
//
//   ratio(category)  = median( mcap_usd / tvl_usd ) over live-token protocols in that category (n >= 3)
//   ratio(no peers)  = the house constant, 0.25, stated as the fallback
//   implied          = max(1, round( tvl_usd x ratio x growthMultiplier x maturityMultiplier ))
//   band             = the same product with the category's 25th and 75th percentile ratios
//
// Every input is a field the sealed snapshot publishes: tvl_usd, mcap_usd, change_7d, listed_at, category.

import type { ModelConstants, Snapshot, SnapshotProtocol } from './model.ts';

/** One category's live-token valuation band. */
export interface CategoryComp {
  category: string;
  peers: number;
  median: number;
  p25: number;
  p75: number;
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
}

const MIN_PEERS = 3;
const MAX_RATIO = 50;
const MAX_EXAMPLES = 4;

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

/** Every category's live-token band, from the snapshot's own market caps and TVLs. */
export function categoryComps(snapshot: Snapshot): Map<string, CategoryComp> {
  const groups = new Map<string, { name: string; mcap: number; tvl: number }[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0 || ratio > MAX_RATIO) continue;
    const key = categoryKey(p);
    const list = groups.get(key) ?? [];
    list.push({ name: p.name, mcap: p.mcap_usd, tvl: p.tvl_usd });
    groups.set(key, list);
  }
  const out = new Map<string, CategoryComp>();
  for (const [key, list] of groups) {
    if (list.length < MIN_PEERS) continue;
    const ratios = list.map((x) => x.mcap / x.tvl).sort((a, b) => a - b);
    out.set(key, {
      category: key,
      peers: list.length,
      median: median(ratios),
      p25: percentile(ratios, 0.25),
      p75: percentile(ratios, 0.75),
      examples: list
        .sort((a, b) => b.mcap - a.mcap)
        .slice(0, MAX_EXAMPLES)
        .map((x) => ({ name: x.name, mcap_usd: x.mcap, tvl_usd: x.tvl, ratio: x.mcap / x.tvl })),
    });
  }
  return out;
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

/** Every live-token ratio in the snapshot, one band for the whole market. */
function globalComp(snapshot: Snapshot): CategoryComp | null {
  const ratios: number[] = [];
  const examples: CategoryComp['examples'] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const r = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(r) || r <= 0 || r > MAX_RATIO) continue;
    ratios.push(r);
    examples.push({ name: p.name, mcap_usd: p.mcap_usd, tvl_usd: p.tvl_usd, ratio: r });
  }
  if (ratios.length < MIN_PEERS) return null;
  const sorted = [...ratios].sort((a, b) => a - b);
  return {
    category: 'all live tokens',
    peers: ratios.length,
    median: median(sorted),
    p25: percentile(sorted, 0.25),
    p75: percentile(sorted, 0.75),
    examples: examples.sort((a, b) => b.mcap_usd - a.mcap_usd).slice(0, MAX_EXAMPLES),
  };
}

/** Group the snapshot's own live tokens into category bands and keyword families. */
export function compTable(snapshot: Snapshot): CompTable {
  const categories = categoryComps(snapshot);
  const groups = new Map<string, number[]>();
  const byName = new Map<string, { name: string; mcap: number; tvl: number }[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const r = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(r) || r <= 0 || r > MAX_RATIO) continue;
    const key = familyOf(p);
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
    const names = byName.get(key) ?? [];
    names.push({ name: p.name, mcap: p.mcap_usd, tvl: p.tvl_usd });
    byName.set(key, names);
  }
  const families = new Map<string, CategoryComp>();
  for (const [key, list] of groups) {
    if (list.length < MIN_PEERS) continue;
    const sorted = [...list].sort((a, b) => a - b);
    families.set(key, {
      category: `${key} family`,
      peers: list.length,
      median: median(sorted),
      p25: percentile(sorted, 0.25),
      p75: percentile(sorted, 0.75),
      examples: (byName.get(key) ?? []).sort((a, b) => b.mcap - a.mcap).slice(0, MAX_EXAMPLES).map((x) => ({ name: x.name, mcap_usd: x.mcap, tvl_usd: x.tvl, ratio: x.mcap / x.tvl })),
    });
  }
  return { categories, families, global: globalComp(snapshot) };
}

/** The band a protocol is valued on: its own category, else its family, else the whole live market. */
export function compFor(p: SnapshotProtocol, comps: CompTable, model: ModelConstants): CompResult {
  const exact = comps.categories.get(categoryKey(p));
  if (exact !== undefined) {
    return { ratio: exact.median, category: exact.category, peers: exact.peers, low: exact.p25, high: exact.p75 };
  }
  const family = familyOf(p);
  const near = comps.families.get(family);
  if (near !== undefined) {
    return { ratio: near.median, category: near.category, peers: near.peers, low: near.p25, high: near.p75 };
  }
  if (comps.global !== null) {
    const g = comps.global;
    return { ratio: g.median, category: g.category, peers: g.peers, low: g.p25, high: g.p75 };
  }
  return { ratio: model.base_multiple, category: null, peers: 0, low: model.base_multiple, high: model.base_multiple };
}
