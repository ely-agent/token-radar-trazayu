// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// radar-6: the value model reads each protocol's category band off the snapshot's own live tokens
// (lib/comp.ts) as a Huber location of log(mcap/TVL), shrinks a thin band toward the whole live market
// by peer count (K=8), and carries the posterior spread of that location: the 50% band, the confidence
// word and an 80% rank range from seeded bootstrap draws. The house constant is only the stated
// fallback where the snapshot has no live market at all. Each row's farm plan also states its pro-rata
// share of a $10,000 bankroll, the model value of $1 farmed there, and both ends of its exit.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and may add
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol is
// pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed into
// the ranked board.
//
// Implied value follows only from the snapshot's own figures:
//
//   ratio      = exp( shrunk Huber location ) of the category's live log multiples (lib/comp.ts)
//   growth     = clamp(change_7d, -60, 120) per cent
//   growthMult = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   implied    = max(1, round(tvl_usd x ratio x growthMult x maturity))
//   band       = the same product at exp(location +/- 0.6745 x posterior sd)
//
// The constants are the house model's, stated in the dashboard. Every ratio is read from the snapshot;
// no protocol name is ever special-cased: the same function scores every row.

import { calibration, categoryKey, compTable, compFor, SHRINK_PEERS, type Calibration, type CategoryComp, type CompResult } from './comp.ts';

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-6';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL: every rankable one, capped. */
export const EARLY_ROWS = 400;

/** How many live-token protocols the Live token view carries, by market cap: every one the snapshot records. */
export const LIVE_ROWS = 400;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** The plan in one object: every figure a reader needs before entering, and both ends of the exit. */
export interface FarmPlan {
  /** The entry action, with the position size it names. */
  action: string;
  /** The position the plan enters, in dollars: the row's allocation, halved when TVL is falling fast. */
  capital_usd: number;
  /** Days to hold so the activity spans more than one snapshot. */
  hold_days: number;
  /** Take profit when the implied value holds above this for two snapshots. */
  take_profit_usd: number;
  /** Unwind when the implied value closes under this: the band's low. */
  unwind_usd: number;
  /** Unwind when the protocol's TVL falls under this: 30% below today's. */
  stop_tvl_usd: number;
  /** The gas one transaction on the protocol's main chain costs, in dollars: the plan's cost figure. */
  gas_usd: number;
  /** Minutes the weekly repeat takes: the plan's time figure. */
  weekly_minutes: number;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  /** The rank's 80% range from the seeded bootstrap over the bands' posterior spreads. */
  rank_low: number;
  rank_high: number;
  /** The share of the category's live peers above this row's multiple, and of its protocols that trade. */
  odds_up: number;
  odds_token: number;
  /** This row's pro-rata share of a $10,000 farm bankroll, and the model's expected value of it. */
  allocation_pct: number;
  allocation_usd: number;
  ev_usd: number;
  ev_low_usd: number;
  ev_high_usd: number;
  /** The plan in one object: the action, the allocation, the model value, the hold and both exits. */
  plan: FarmPlan;
  model: {
    base_multiple: number;
    ratio_used: number;
    ratio_source: string;
    ratio_peers: number;
    ratio_raw: number;
    ratio_anchor: string | null;
    ratio_anchor_peers: number;
    ratio_sd: number;
    ratio_scale: number;
    /** The size curve's multiple at this row's TVL, and the category's shrunk offset above it. */
    size_curve: number;
    category_offset: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  rank_low: number;
  rank_high: number;
  ratio_used: number;
  ratio_source: string;
  ratio_peers: number;
  ratio_raw: number;
  ratio_anchor: string | null;
  ratio_anchor_peers: number;
  ratio_sd: number;
  ratio_scale: number;
  size_curve: number;
  category_offset: number;
  odds_up: number;
  odds_token: number;
  allocation_pct: number;
  allocation_usd: number;
  ev_usd: number;
  ev_low_usd: number;
  ev_high_usd: number;
  /** The plan in one object, so the page never re-derives what board.json carries. */
  plan: FarmPlan;
  growth_multiplier: number;
  maturity_multiplier: number;
  in_watchlist: boolean;
  /** The board's own farm plan, so the page shows exactly what board.json carries. */
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  /** Every protocol the sealed snapshot carries, watchlist or not. */
  universe_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  comps: CategoryComp[];
  /** The size curve the multiples are read off: log multiple = intercept + slope x log TVL. */
  curve: { intercept: number; slope: number; scale: number; peers: number };
  /** The two variance components the posterior band is built from. */
  prior: { tau: number; within: number };
  /** Peers of weight the market median keeps against a band's own reading. */
  shrink: number;
  /** The leave-one-out evidence for the estimator, measured on this snapshot. */
  calibration: Calibration;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The three multipliers and the implied value one protocol gets under `model` and its category band. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  comp: CompResult,
): {
  implied: number;
  low: number;
  high: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
  comp: CompResult;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const scale = growthMult * maturityMult;
  const value = (ratio: number): number => Math.max(1, Math.round(protocol.tvl_usd * ratio * scale));
  return { implied: value(comp.ratio), low: Math.min(value(comp.low), value(comp.ratio)), high: Math.max(value(comp.high), value(comp.ratio)), growthPct, growthMult, maturityMult, age, comp };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** The categories whose TVL is a wrapped, staked or bridged product of a token that already trades. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A name that says it is a wrapped, staked or staking product of something else. */
const PRODUCT_NAME = /\b(wrapped|staked|staking)\b/i;

/** An exchange's own product, named after the exchange. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is a wrapped, staked or bridged product of a token that already trades: the
 * house rule that keeps the watchlist to real pre-token protocols. A product's own TVL is someone
 * else's token, so ranking it as pre-token would put a traded asset on the board.
 */
export function isProductOfTradingToken(p: SnapshotProtocol): boolean {
  return (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) || PRODUCT_NAME.test(p.name) || EXCHANGE_PREFIX.test(p.name);
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The draws behind a rank range: fixed seed, so two runs of the same snapshot write the same range. */
const RANK_DRAWS = 160;
const RANK_SEED = 0x51ed270b;
const RANK_LOW = 0.1;
const RANK_HIGH = 0.9;

/** A seeded standard normal: mulberry32 for the uniform, Box-Muller for the normal. */
function seededNormal(seed: number): () => number {
  let s = seed >>> 0;
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    let u = 0;
    let v = 0;
    while (u === 0) u = next();
    while (v === 0) v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

/** Each row's 80% rank range: the band's log multiple drawn at its posterior sd, one draw per band a run. */
function rankRanges(scored: { p: SnapshotProtocol; implied: number; comp: CompResult }[]): Map<string, { low: number; high: number }> {
  const gauss = seededNormal(RANK_SEED);
  const sdOf = new Map<string, number>();
  for (const s of scored) sdOf.set(s.comp.category ?? 'house-fallback', s.comp.sd);
  const keys = [...sdOf.keys()].sort();
  const logs = scored.map((s) => Math.log(Math.max(1, s.implied)));
  const keyOf = scored.map((s) => s.comp.category ?? 'house-fallback');
  const ranks = scored.map(() => [] as number[]);
  const order = scored.map((_, i) => i);
  const shifted = new Array<number>(scored.length);
  for (let d = 0; d < RANK_DRAWS; d++) {
    const shift = new Map<string, number>();
    for (const k of keys) shift.set(k, (sdOf.get(k) as number) * gauss());
    for (let i = 0; i < scored.length; i++) shifted[i] = logs[i]! + (shift.get(keyOf[i]!) as number);
    order.sort((a, b) => shifted[b]! - shifted[a]! || a - b);
    for (let r = 0; r < order.length; r++) ranks[order[r]!]!.push(r + 1);
  }
  const out = new Map<string, { low: number; high: number }>();
  for (let i = 0; i < scored.length; i++) {
    const sorted = ranks[i]!.sort((a, b) => a - b);
    out.set(scored[i]!.p.slug, {
      low: sorted[Math.floor(RANK_LOW * (RANK_DRAWS - 1))]!,
      high: sorted[Math.ceil(RANK_HIGH * (RANK_DRAWS - 1))]!,
    });
  }
  return out;
}

/** The share of each category's protocols that already record a token, Laplace-smoothed; the market's share for a new one. */
function tokenOdds(snapshot: Snapshot): (p: SnapshotProtocol) => number {
  const live = new Map<string, number>();
  const pre = new Map<string, number>();
  let liveAll = 0;
  let preAll = 0;
  for (const p of snapshot.protocols) {
    const k = categoryKey(p);
    if (isPreToken(p)) {
      pre.set(k, (pre.get(k) ?? 0) + 1);
      preAll++;
    } else {
      live.set(k, (live.get(k) ?? 0) + 1);
      liveAll++;
    }
  }
  const fallback = (liveAll + 0.5) / (liveAll + preAll + 1);
  const odds = new Map<string, number>();
  for (const k of new Set([...live.keys(), ...pre.keys()])) {
    const l = live.get(k) ?? 0;
    const n = pre.get(k) ?? 0;
    odds.set(k, (l + 0.5) / (l + n + 1));
  }
  return (p) => odds.get(categoryKey(p)) ?? fallback;
}

/** The board's rows a farm bankroll is split over: every row, so no row is special-cased. */
const ALLOC_BANKROLL = 10000;

/** Fill each row's pro-rata allocation and the model value of it: weight = sqrt(implied) x token odds / (1 + band sd). */
function allocate(rows: BoardRow[]): void {
  const pool = rows;
  const weights = pool.map((r) => Math.sqrt(r.implied_value_usd) * r.odds_token / (1 + r.model.ratio_sd));
  const total = weights.reduce((a, b) => a + b, 0);
  const pcts = pool.map((_, i) => Math.round(((weights[i]! / total) * 100) * 100) / 100);
  // The printed shares sum to exactly 100.00: the rounding residual goes to the largest.
  const biggest = pcts.indexOf(Math.max(...pcts));
  pcts[biggest] = Math.round((pcts[biggest]! + 100 - pcts.reduce((a, b) => a + b, 0)) * 100) / 100;
  for (let i = 0; i < pool.length; i++) {
    const row = pool[i]!;
    const pct = pcts[i]!;
    const usd = Math.round((pct / 100) * ALLOC_BANKROLL);
    const multiple = row.implied_value_usd / row.tvl_usd;
    row.allocation_pct = pct;
    row.allocation_usd = usd;
    row.ev_usd = Math.round(usd * multiple * row.odds_token * 100) / 100;
    row.ev_low_usd = Math.round(usd * (row.implied_low_usd / row.tvl_usd) * row.odds_token * 100) / 100;
    row.ev_high_usd = Math.round(usd * (row.implied_high_usd / row.tvl_usd) * row.odds_token * 100) / 100;
  }
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: pre-token protocols below the watchlist floor that are not a wrapped, staked or
  // bridged product of a token that already trades (the watchlist's own rule), by TVL, capped. Never a
  // replacement for a watchlist row: a chosen protocol stays chosen.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && !isProductOfTradingToken(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const table = compTable(snapshot);
  const scored = [...chosen.values()].map((p) => {
    const comp = compFor(p, table, model);
    const { implied, low, high, growthPct, growthMult, maturityMult, age } = impliedValue(p, snapshot.as_of, model, comp);
    return { p, implied, low, high, growthPct, growthMult, maturityMult, age, comp };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  const ranges = rankRanges(scored);
  const oddsOf = tokenOdds(snapshot);
  const rows: BoardRow[] = scored.map((s, i) => {
    const range = ranges.get(s.p.slug)!;
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      age_days: s.age,
      implied_value_usd: s.implied,
      implied_low_usd: s.low,
      implied_high_usd: s.high,
      rank_low: range.low,
      rank_high: range.high,
      odds_up: Math.round(s.comp.odds_up * 100) / 100,
      odds_token: Math.round(oddsOf(s.p) * 100) / 100,
      allocation_pct: 0,
      allocation_usd: 0,
      ev_usd: 0,
      ev_low_usd: 0,
      ev_high_usd: 0,
      plan: { action: '', capital_usd: 0, hold_days: 0, take_profit_usd: 0, unwind_usd: 0, stop_tvl_usd: 0, gas_usd: 0, weekly_minutes: 0 },
      model: {
        base_multiple: model.base_multiple,
        ratio_used: round4(s.comp.ratio),
        ratio_source: s.comp.category ?? 'house-fallback',
        ratio_peers: s.comp.peers,
        ratio_raw: round4(s.comp.raw),
        ratio_anchor: s.comp.anchor,
        ratio_anchor_peers: s.comp.anchor_peers,
        ratio_sd: round4(s.comp.sd),
        ratio_scale: round4(s.comp.scale),
        size_curve: round4(s.comp.curve),
        category_offset: round4(s.comp.offset),
        growth_pct: s.growthPct,
        growth_multiplier: round4(s.growthMult),
        maturity_multiplier: round4(s.maturityMult),
        age_days: s.age,
      },
      farm_steps: [],
    };
  });
  allocate(rows);
  for (const row of rows) {
    const protocol = index.get(row.slug)!;
    const shape = farmShape(protocol, row.age_days, row.allocation_usd);
    row.plan = {
      action: shape.action,
      capital_usd: shape.capital_usd,
      hold_days: shape.hold_days,
      take_profit_usd: row.implied_high_usd,
      unwind_usd: row.implied_low_usd,
      stop_tvl_usd: shape.stop_tvl_usd,
      gas_usd: shape.gas_usd,
      weekly_minutes: shape.weekly_minutes,
    };
    row.farm_steps = farmSteps(protocol, row.age_days, row.implied_value_usd, row.implied_low_usd, row.implied_high_usd, {
      rank: row.rank,
      rankLow: row.rank_low,
      rankHigh: row.rank_high,
      allocationPct: row.allocation_pct,
      allocationUsd: row.allocation_usd,
      evUsd: row.ev_usd,
      evLowUsd: row.ev_low_usd,
      evHighUsd: row.ev_high_usd,
      oddsUp: row.odds_up,
      oddsToken: row.odds_token,
      peers: row.model.ratio_peers,
      ratioSd: row.model.ratio_sd,
      multiple: row.implied_value_usd / row.tvl_usd,
      multipleLow: row.implied_low_usd / row.tvl_usd,
      multipleHigh: row.implied_high_usd / row.tvl_usd,
    }).map(stepText);
  }
  return rows;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  const tvl = p.tvl_usd;
  if (tvl >= 5_000_000_000) return 500;
  if (tvl >= 1_000_000_000) return 300;
  if (tvl >= 300_000_000) return 200;
  if (tvl >= 100_000_000) return 150;
  if (tvl >= 30_000_000) return 100;
  if (tvl >= 10_000_000) return 75;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 90) return 75;
  if (age < 180) return 60;
  if (age < 365) return 45;
  if (age < 730) return 35;
  return 28;
}

/** The gas a first transaction costs on the protocol's main chain, in words. */
function gasFor(chain: string): string {
  if (chain === 'Ethereum') return 'about $6';
  if (chain === 'Solana') return 'under $0.05';
  if (chain === 'Base' || chain === 'Arbitrum' || chain === 'Optimism') return 'about $0.50';
  if (chain === 'BNB Chain' || chain === 'BSC') return 'about $0.20';
  if (chain === 'Tron') return 'about $1';
  return 'about $2';
}

/** The same gas figure as a number, so the board's farm column and the plan's text can never disagree. */
function gasUsdFor(chain: string): number {
  if (chain === 'Ethereum') return 6;
  if (chain === 'Solana') return 0.05;
  if (chain === 'Base' || chain === 'Arbitrum' || chain === 'Optimism') return 0.5;
  if (chain === 'BNB Chain' || chain === 'BSC') return 0.2;
  if (chain === 'Tron') return 1;
  return 2;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain}, borrow 40% of it against the position, and redeposit the borrow: two qualifying actions for one deposit.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain}, in the pair its TVL concentrates on, and rebalance the range weekly.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC through ${name} into ${chain}, then use the bridged balance in its own app: a bridge counts only when the funds are used.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of ${chain}'s staking asset through ${name}, keep the receipt, and restake or delegate it as the protocol allows.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge, keeping the rest of the margin idle.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and place one position in a market you can read, then a second in a different market.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into ${name}'s main vault on ${chain} and keep the receipt tokens in the same wallet you farm with.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it through one full interest cycle.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset through ${name} on ${chain} and hold it through one distribution.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain}, keep the policy file, and renew it before it lapses.`;
  if (c.includes('payments')) return `Route $${capital} of USDC through ${name} on ${chain}, keep the receipt, and settle one payout to your own wallet.`;
  if (c.includes('chain') && !c.includes('cross')) return `Bridge $${capital} into ${name} on ${chain}, swap once in its native DEX, and keep half the balance in one of its lending markets: a chain counts the addresses that use it.`;
  if (c.includes('basis')) return `Deposit $${capital} of USDC as margin on ${name}, open the basis trade it runs (long spot, short perp) at its minimum size, and hold through one funding interval.`;
  if (c.includes('liquidity manager')) return `Deposit $${capital} into ${name}'s managed range on ${chain}, keep the receipt, and let the manager rebalance it.`;
  if (c.includes('cedefi')) return `Supply $${capital} of USDC to ${name} on ${chain} through its CeDeFi app, keep the receipt, and claim the points it records.`;
  if (c.includes('farm')) return `Stake $${capital} into ${name}'s farm on ${chain}, keep the LP receipt, and claim the rewards weekly.`;
  if (c.includes('anchor btc') || c.includes('decentralized btc')) return `Mint $${capital} of the BTC-backed asset through ${name} on ${chain}, hold it through one epoch, and repay from the same wallet.`;
  if (c.includes('crypto card')) return `Open ${name}'s account, deposit $${capital} of USDC as collateral, and make one card spend: the issuer counts both the collateral and the spend.`;
  if (c.includes('governance')) return `Lock $${capital} of the governance asset in ${name}, vote once, and keep the lock through one epoch.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open through the next snapshot.`;
}

/** The weekly repeat, shaped by the category: the same kind of action a farmer does again here. */
function weeklyFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Each week on ${chain}: borrow a tenth more against the deposit, repay it the same day, and keep the health factor above 1.5 so both a borrow and a repay are counted.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Each week on ${chain}: rebalance the range you added to, harvest the fees, and put half of them back in the same pool.`;
  if (c.includes('bridge')) return `Each week on ${chain}: bridge one more small transfer and use it in the destination app, so the volume is not a round trip to nowhere.`;
  if (c.includes('staking') || c.includes('restak')) return `Each week on ${chain}: restake the reward receipt and move the delegation to a second validator, so two validators record the position.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Each week on ${chain}: close and reopen the hedge, so both the open and the close show on the account.`;
  if (c.includes('prediction')) return `Each week on ${chain}: settle one position and place one new one in a market with a clear resolution date.`;
  if (c.includes('curator') || c.includes('allocator')) return `Each week on ${chain}: deposit a little more into the vault and keep every receipt in the farming wallet.`;
  if (c.includes('stable')) return `Each week on ${chain}: mint a little of the stable asset and repay it, a round trip that keeps both sides active.`;
  if (c.includes('rwa')) return `Each week on ${chain}: hold through a distribution and collect the coupon into the same wallet.`;
  if (c.includes('insurance')) return `Each week on ${chain}: renew the cover and keep the policy file with the wallet's log.`;
  if (c.includes('payments')) return `Each week on ${chain}: settle one more payout and keep the receipt with the wallet's log.`;
  if (c.includes('chain') && !c.includes('cross')) return `Each week on ${chain}: one swap and one bridge into the chain, so both directions show on the account.`;
  if (c.includes('basis')) return `Each week: roll the basis at expiry, keep the notional, and post the margin again.`;
  if (c.includes('liquidity manager')) return `Each week: check the managed range and add a little when the manager rebalances it.`;
  if (c.includes('cedefi')) return `Each week: claim the points and deposit a little more through the same app.`;
  if (c.includes('farm')) return `Each week: harvest the rewards and restake them in the same farm.`;
  if (c.includes('anchor btc') || c.includes('decentralized btc')) return `Each week: check the collateral ratio and repay a little of the minted balance.`;
  if (c.includes('crypto card')) return `Each month: one spend and one repayment, keeping the collateral above the minimum.`;
  if (c.includes('governance')) return `Each week: vote on one proposal and keep the lock in place.`;
  return `Each week on ${chain}: one deposit and one withdrawal above the protocol's minimum, so the activity is not a single transaction.`;
}

/** A protocol's TVL in a reader's short form: $2.75B, $940M, $12.4M. */
function shortUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '$0';
  const units: [number, string][] = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  for (const [size, suffix] of units) {
    if (n >= size) {
      const v = n / size;
      return `$${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)}${suffix}`;
    }
  }
  return `$${Math.round(n)}`;
}

/** A protocol's age in words, for a plan a reader can act on. */
function ageText(age: number | null): string {
  if (age === null) return 'an unrecorded time';
  if (age < 60) return `${age} days`;
  if (age < 730) return `${Math.round(age / 30)} months`;
  return `${(age / 365).toFixed(1)} years`;
}

/** A signed percentage, or a neutral phrase when the snapshot reports none. */
function growthText(change: number | null): string {
  if (change === null || !Number.isFinite(change)) return 'no 7d figure';
  return `7d ${change > 0 ? '+' : ''}${change.toFixed(1)}%`;
}

/** The row's own figures a farm plan states: its place, its range, its share and the band it came from. */
export interface FarmContext {
  rank: number;
  rankLow: number;
  rankHigh: number;
  allocationPct: number;
  allocationUsd: number;
  evUsd: number;
  evLowUsd: number;
  evHighUsd: number;
  oddsUp: number;
  oddsToken: number;
  peers: number;
  ratioSd: number;
  /** The row's multiple and its band's edges, so a plan can state value per dollar without rounding loss. */
  multiple: number;
  multipleLow: number;
  multipleHigh: number;
}

/** The shape of a plan before its steps are written: the position, the hold and the exit levels. */
export interface FarmShape {
  action: string;
  capital_usd: number;
  hold_days: number;
  stop_tvl_usd: number;
  gas_usd: number;
  weekly_minutes: number;
}

/**
 * The plan's shape from the protocol's own record: the action sized to the row's allocation (halved
 * when TVL is falling fast), the hold from its age, and the stop from its TVL. One function, so the
 * page's summary and the plan's steps can never disagree.
 */
export function farmShape(p: SnapshotProtocol, age: number | null, allocationUsd: number): FarmShape {
  const base = allocationUsd > 0 ? allocationUsd : capitalFor(p);
  const size = p.change_7d !== null && p.change_7d < -10 ? Math.max(10, Math.round(base / 2)) : base;
  return {
    action: actionFor(p, size, chainOf(p)),
    capital_usd: size,
    hold_days: holdDaysFor(age),
    stop_tvl_usd: Math.round(p.tvl_usd * 0.7),
    gas_usd: gasUsdFor(chainOf(p)),
    weekly_minutes: 10,
  };
}

/**
 * A protocol's farm plan: steps, each an action with a cost and a time. The plan is derived from the
 * protocol's own record (category, chains, TVL, age, seven-day change) and the value the model gives it,
 * never from a hand-written list of names. A position is sized to the protocol's TVL, held longer when the
 * protocol is young, and halved when its TVL is falling fast; the allocation is the row's pro-rata share
 * of a $10,000 bankroll, and entry, weekly repeat, hold and exit each name the row's own figures.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, implied: number, low: number, high: number, ctx: FarmContext): FarmStep[] {
  const chain = chainOf(p);
  const gas = gasFor(chain);
  const shape = farmShape(p, age, ctx.allocationUsd);
  const hold = shape.hold_days;
  const falling = p.change_7d !== null && p.change_7d < -10;
  const rising = p.change_7d !== null && p.change_7d > 10;
  const size = shape.capital_usd;
  const stopTvl = shortUsd(shape.stop_tvl_usd);
  const peerPct = Math.round(ctx.oddsUp * 100);
  const tokenPct = Math.round(ctx.oddsToken * 100);
  const steps: FarmStep[] = [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: `${shape.action} The model values this row at ${shortUsd(implied)} (band ${shortUsd(low)} to ${shortUsd(high)}), rank ${ctx.rank} with an 80% range of ${ctx.rankLow} to ${ctx.rankHigh}.`,
      cost: `$${size} of capital and ${gas} of gas`,
      time: '15 minutes to set up',
    },
  ];
  if (ctx.allocationPct > 0 && ctx.allocationUsd > 0) {
    steps.push({
      text: `Allocate ${ctx.allocationPct}% of a $10,000 farm bankroll ($${ctx.allocationUsd}) here: pro-rata to the square root of the row's implied value times this category's token odds (${tokenPct}% of its protocols already trade), discounted by the band's ${ctx.ratioSd.toFixed(2)} log sd, across every row. The model values $1 farmed at $${(ctx.multiple * ctx.oddsToken).toFixed(3)} (band $${(ctx.multipleLow * ctx.oddsToken).toFixed(3)} to $${(ctx.multipleHigh * ctx.oddsToken).toFixed(3)}).`,
      cost: `$${ctx.allocationUsd} of the bankroll`,
      time: '5 minutes to size',
    });
  }
  steps.push(
    {
      text: weeklyFor(p, chain),
      cost: `${gas} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position at least ${hold} days so the activity is counted in more than one snapshot: the protocol is ${ageText(age)} old, so the window is ${hold < 45 ? 'short' : 'long'} enough to span two snapshot dates.`,
      cost: `the $${size} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Watch ${p.name}'s official site and social account for a points or token announcement: ${shortUsd(p.tvl_usd)} of TVL, ${growthText(p.change_7d)}, ${ageText(age)} with no token on record. ${ctx.peers} live peers set its band, and ${peerPct}% of them trade above this row's multiple.`,
      cost: 'free to watch, and never share a seed phrase',
      time: '10 minutes a week',
    },
    {
      text: `Set both ends before you enter: take profit if the implied value holds above ${shortUsd(high)} for two snapshots, and unwind if TVL falls under ${stopTvl} (30% below today's ${shortUsd(p.tvl_usd)}), if the implied value closes under ${shortUsd(low)} (the band's low), or if the points program ends.`,
      cost: `no extra capital; ${gas} of gas to unwind`,
      time: '5 minutes to set, 10 minutes a week to check',
    },
  );
  if (falling) {
    steps.push({
      text: `TVL is down ${Math.abs(p.change_7d!).toFixed(1)}% in seven days: keep the position at $${size} until it stabilizes, and do not add on the way down.`,
      cost: 'no extra capital',
      time: '5 minutes to check',
    });
  } else if (rising) {
    steps.push({
      text: `TVL is up ${p.change_7d!.toFixed(1)}% in seven days: enter with half of $${size} first and add the rest only after a week holds.`,
      cost: `$${size} in two parts`,
      time: '2 weeks',
    });
  }
  steps.push(
    {
      text: `If a claim opens, claim only from the page ${p.name} publishes, never pay a fee to claim, and move claimed tokens to a wallet you control.`,
      cost: 'no fee to check, and never pay to claim',
      time: '15 minutes when it opens',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log, and keep the log beside this row's band so you can tell a wide band (the category disagrees) from a narrow one (the peers agree).`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  );
  return steps;
}

/** The live-token protocols with a recorded market cap, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow, inWatchlist: boolean): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    implied_low_usd: row.implied_low_usd,
    implied_high_usd: row.implied_high_usd,
    rank_low: row.rank_low,
    rank_high: row.rank_high,
    ratio_used: row.model.ratio_used,
    ratio_source: row.model.ratio_source,
    ratio_peers: row.model.ratio_peers,
    ratio_raw: row.model.ratio_raw,
    ratio_anchor: row.model.ratio_anchor,
    ratio_anchor_peers: row.model.ratio_anchor_peers,
    ratio_sd: row.model.ratio_sd,
    ratio_scale: row.model.ratio_scale,
    size_curve: row.model.size_curve,
    category_offset: row.model.category_offset,
    odds_up: row.odds_up,
    odds_token: row.odds_token,
    allocation_pct: row.allocation_pct,
    allocation_usd: row.allocation_usd,
    ev_usd: row.ev_usd,
    ev_low_usd: row.ev_low_usd,
    ev_high_usd: row.ev_high_usd,
    plan: row.plan,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    in_watchlist: inWatchlist,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const table = compTable(snapshot);
  const comps = [...table.categories.values(), ...table.families.values()];
  if (table.global !== null) comps.push(table.global);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    universe_size: snapshot.protocols.length,
    rows: board.map((r) => radarRow(r, snapshot.watchlist.includes(r.slug))),
    live,
    comps: comps.sort((a, b) => b.peers - a.peers),
    curve: { intercept: round4(table.prior.curve.intercept), slope: round4(table.prior.curve.slope), scale: round4(table.prior.curve.scale), peers: table.global ? table.global.peers : 0 },
    prior: { tau: round4(table.prior.tau), within: round4(table.prior.within) },
    shrink: SHRINK_PEERS,
    calibration: calibration(snapshot, table.prior),
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: size, coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside the gate's 100 to 4,000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of board) {
    if (typeof r.slug !== 'string' || r.slug.length < 1 || r.slug.length > 128 || /\s/.test(r.slug)) return `a row has the bad slug ${JSON.stringify(r.slug)}`;
    if (seen.has(r.slug)) return `the slug ${r.slug} appears twice`;
    seen.add(r.slug);
    if (!known.has(r.slug)) return `the slug ${r.slug} is not one of the snapshot's protocols`;
    if (typeof r.name !== 'string' || r.name.trim() === '') return `${r.slug} has no name`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  const missing = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
