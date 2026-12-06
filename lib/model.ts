// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// radar-3: the value model reads each protocol's category band off the snapshot's own live tokens
// (lib/comp.ts), shrinks a thin band toward the whole live market by peer count, so a lending protocol
// is priced against lending tokens already trading and one with three peers is never priced on three
// alone. The house constant is only the stated fallback where the snapshot has no live market at all.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and may add
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol is
// pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed into
// the ranked board.
//
// Implied value follows only from the snapshot's own figures:
//
//   ratio      = the category's median mcap/TVL among live tokens, shrunk toward the live market's by peer count (lib/comp.ts)
//   growth     = clamp(change_7d, -60, 120) per cent
//   growthMult = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   implied    = max(1, round(tvl_usd x ratio x growthMult x maturity))
//
// The constants are the house model's, stated in the dashboard. Every ratio is read from the snapshot;
// no protocol name is ever special-cased: the same function scores every row.

import { compTable, compFor, SHRINK_PEERS, type CategoryComp, type CompResult } from './comp.ts';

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
export const MODEL_VERSION = 'radar-3';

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
  model: {
    base_multiple: number;
    ratio_used: number;
    ratio_source: string;
    ratio_peers: number;
    ratio_raw: number;
    ratio_anchor: string | null;
    ratio_anchor_peers: number;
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
  ratio_used: number;
  ratio_source: string;
  ratio_peers: number;
  ratio_raw: number;
  ratio_anchor: string | null;
  ratio_anchor_peers: number;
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
  rows: RadarRow[];
  live: LiveRow[];
  comps: CategoryComp[];
  /** Peers of weight the market median keeps against a band's own reading. */
  shrink: number;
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

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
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
  // The early radar: pre-token protocols below the watchlist floor, by TVL, capped. Never a replacement
  // for a watchlist row: a chosen protocol stays chosen.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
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
  return scored.map((s, i) => ({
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
    model: {
      base_multiple: model.base_multiple,
      ratio_used: round4(s.comp.ratio),
      ratio_source: s.comp.category ?? 'house-fallback',
      ratio_peers: s.comp.peers,
      ratio_raw: round4(s.comp.raw),
      ratio_anchor: s.comp.anchor,
      ratio_anchor_peers: s.comp.anchor_peers,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age, s.implied, s.low, s.high).map(stepText),
  }));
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

/**
 * A protocol's farm plan: steps, each an action with a cost and a time. The plan is derived from the
 * protocol's own record (category, chains, TVL, age, seven-day change) and the value the model gives it,
 * never from a hand-written list of names. A position is sized to the protocol's TVL, held longer when the
 * protocol is young, and halved when its TVL is falling fast; entry, weekly repeat, hold and exit each
 * name the row's own figures.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, implied: number, low: number, high: number): FarmStep[] {
  const chain = chainOf(p);
  const gas = gasFor(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const falling = p.change_7d !== null && p.change_7d < -10;
  const rising = p.change_7d !== null && p.change_7d > 10;
  const size = falling ? Math.max(25, Math.round(capital / 2)) : capital;
  const stopTvl = shortUsd(Math.round(p.tvl_usd * 0.7));
  const steps: FarmStep[] = [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: `${actionFor(p, size, chain)} The model values this row at ${shortUsd(implied)} implied (${shortUsd(low)} to ${shortUsd(high)}).`,
      cost: `$${size} of capital and ${gas} of gas`,
      time: '15 minutes to set up',
    },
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
      text: `Watch ${p.name}'s official site and social account for a points or token announcement: ${shortUsd(p.tvl_usd)} of TVL, ${growthText(p.change_7d)}, ${ageText(age)} with no token on record.`,
      cost: 'free to watch, and never share a seed phrase',
      time: '10 minutes a week',
    },
    {
      text: `Set the exit before you enter: unwind if TVL falls under ${stopTvl} (30% below today's ${shortUsd(p.tvl_usd)}), if the 7d change stays under -10% for two weeks, or if the points program ends.`,
      cost: `no extra capital; a few ${gas} transactions to unwind`,
      time: '5 minutes to set, 10 minutes a week to check',
    },
  ];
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
    ratio_used: row.model.ratio_used,
    ratio_source: row.model.ratio_source,
    ratio_peers: row.model.ratio_peers,
    ratio_raw: row.model.ratio_raw,
    ratio_anchor: row.model.ratio_anchor,
    ratio_anchor_peers: row.model.ratio_anchor_peers,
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
    rows: board.map((r) => radarRow(r, snapshot.watchlist.includes(r.slug))),
    live,
    comps: comps.sort((a, b) => b.peers - a.peers),
    shrink: SHRINK_PEERS,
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
