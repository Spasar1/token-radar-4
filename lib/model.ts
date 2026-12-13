// Peer-percentile implied-FDV model for token-radar-01. Deterministic, snapshot-only, no network.
//
// Idea: a pre-token protocol's standing among its category peers is more portable than any
// absolute multiple. We locate the protocol's TVL percentile inside its category, then read
// off the same percentile of the tokenized peers' market-value distribution. The snapshot
// carries mcap_usd but no circulating supply, so mcap_usd is the disclosed FDV proxy: the
// output is an implied fully-diluted value under the assumption that a future token trades
// like today's peers at the same rank. It is not a price prediction and says nothing about
// whether or when a token launches.
//
// Sparse categories: many categories have 0-4 tokenized peers, too few for a distribution.
// The peer CDF is therefore a shrinkage mixture  F = w*F_category + (1-w)*F_global  with
// w = n_category / (n_category + 8). A category with 24 peers carries 75% of the weight;
// one with none falls back to the global peer distribution and is labelled as such.
//
// Haircut: the ranked value keeps only 55%-85% of the gross mapped value, scaling with w,
// so thin peer evidence is penalised in the ranking itself, not hidden in a footnote.

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot {
  as_of: string; source: string; floor_usd: number;
  protocols: Protocol[]; watchlist: string[];
}
export interface Row {
  slug: string; name: string; rank: number; implied_value_usd: number;
  category: string; chains: string[]; tvl_usd: number; change_7d: number | null;
  listed_at: string | null; watchlist: boolean;
  tvl_percentile: number; category_size: number; peer_count: number;
  category_weight: number; gross_mapped_usd: number; retained_fraction: number;
  band_p25_usd: number; band_p50_usd: number; band_p75_usd: number;
  peer_basis: string; farm_steps: string[];
}

// Categories whose "token" is really another asset (wrapped/staked/bridged) or an exchange
// token: excluded both as candidates and as peers, since neither is a comparable launch.
const WRAPPED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Exclusion rules, applied identically to candidates and peers (documented in the UI). */
export function exclusionReason(p: Protocol): string | null {
  if (!p.category) return 'no category in snapshot';
  if (WRAPPED_CATEGORIES.has(p.category)) return `wrapped/bridged/exchange category (${p.category})`;
  if (VERSIONED.test(p.name)) return 'versioned deployment of an existing protocol';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped/staked product name';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange-branded product';
  return null;
}
const isCandidate = (p: Protocol): boolean =>
  !p.gecko_id && !p.symbol && exclusionReason(p) === null;
const isPeer = (p: Protocol): boolean =>
  p.mcap_usd !== null && p.mcap_usd > 0 && exclusionReason(p) === null;

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols/watchlist arrays missing');
  }
  return raw;
}

/** Mid-rank percentile of `value` within `values`: (below + half the ties) / n, in (0,1). */
function percentileOf(values: number[], value: number): number {
  let below = 0, ties = 0;
  for (const v of values) { if (v < value) below++; else if (v === value) ties++; }
  return (below + 0.5 * ties) / values.length;
}

const cdf = (sorted: number[], x: number): number => {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid]! <= x) lo = mid + 1; else hi = mid; }
  return sorted.length === 0 ? 0 : lo / sorted.length;
};

/**
 * Quantile of the shrinkage mixture w*F_category + (1-w)*F_global, inverted on the pooled
 * support points with log-linear interpolation between bracketing points (values span
 * five orders of magnitude, so linear interpolation would distort the tail).
 */
function mixtureQuantile(categoryPeers: number[], globalPeers: number[], q: number): number {
  const w = categoryPeers.length / (categoryPeers.length + 8);
  const support = [...new Set([...globalPeers, ...categoryPeers])].sort((a, b) => a - b);
  const mixCdf = (x: number): number => w * cdf(categoryPeers, x) + (1 - w) * cdf(globalPeers, x);
  let prevX = support[0]!, prevF = mixCdf(prevX);
  if (q <= prevF) return prevX;
  for (const x of support.slice(1)) {
    const f = mixCdf(x);
    if (f >= q) {
      if (f === prevF) return x;
      const frac = (q - prevF) / (f - prevF);
      return Math.exp(Math.log(prevX) * (1 - frac) + Math.log(x) * frac);
    }
    prevX = x; prevF = f;
  }
  return support[support.length - 1]!;
}

const CATEGORY_ACTION: Record<string, string> = {
  'Dexs': 'Swap and provide liquidity in its main pools so both trading and LP activity are on record.',
  'Lending': 'Supply a core asset, borrow a small amount against it, then repay, leaving a full credit history.',
  'Yield': 'Deposit into a flagship vault and let the position season instead of cycling in and out.',
  'Yield Aggregator': 'Deposit into a flagship vault and let the position season instead of cycling in and out.',
  'Risk Curators': 'Deposit into a vault this curator manages and keep the position through at least one rebalance.',
  'Onchain Capital Allocator': 'Deposit into one of its allocated vaults and hold through a full allocation cycle.',
  'RWA': 'Complete any required verification, then hold a small position in its tokenised asset product.',
  'Derivatives': 'Open a small, fully-collateralised position and close it cleanly rather than leaving it to liquidate.',
  'Basis Trading': 'Deposit into its basis vault and keep the position while funding conditions change.',
  'CDP': 'Mint a modest amount of its stablecoin against over-collateralised collateral and keep the vault healthy.',
  'Restaking': 'Restake a small amount through its operator set and leave it delegated.',
  'Prediction Market': 'Trade small size on a few liquid markets and settle positions to completion.',
  'Launchpad': 'Register for launches and take part in a small allocation if one opens to your tier.',
};
const actionFor = (category: string): string =>
  CATEGORY_ACTION[category] ??
  'Use the core product with a small real position so the wallet shows genuine, sustained activity.';

function farmSteps(p: Protocol): string[] {
  const chain = p.chains[0] ?? 'its primary chain';
  const chains = p.chains.length > 1 ? ` (${p.chains.slice(0, 3).join(', ')})` : '';
  return [
    `Find ${p.name} only through its official site and docs, bookmark them, and never trust a search ad or a DM link claiming a token launch.`,
    `Set up a fresh wallet on ${chain}${chains}, fund it with gas plus a small test amount you can afford to lose entirely.`,
    actionFor(p.category!),
    `Repeat the core action on several separate weeks and keep a simple log of dates, amounts and transaction hashes for your own records.`,
    `Watch the official channels for a points programme, snapshot or eligibility checker, and claim only through the bookmarked official site if one appears.`,
  ];
}

export interface RadarData {
  meta: {
    title: string; as_of: string; source: string; floor_usd: number;
    protocols: number; candidates: number; peers: number; watchlist: number;
    method: string[]; exclusions: string[];
  };
  rows: Row[];
}

export function buildRadar(snapshot: Snapshot): { board: Row[]; radar: RadarData } {
  const peersByCategory = new Map<string, number[]>();
  const globalPeers: number[] = [];
  for (const p of snapshot.protocols) {
    if (!isPeer(p)) continue;
    globalPeers.push(p.mcap_usd!);
    const list = peersByCategory.get(p.category!) ?? [];
    list.push(p.mcap_usd!);
    peersByCategory.set(p.category!, list);
  }
  globalPeers.sort((a, b) => a - b);
  for (const list of peersByCategory.values()) list.sort((a, b) => a - b);

  const tvlByCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (!p.category) continue;
    const list = tvlByCategory.get(p.category) ?? [];
    list.push(p.tvl_usd);
    tvlByCategory.set(p.category, list);
  }

  const watch = new Set(snapshot.watchlist);
  const rows: Row[] = [];
  for (const p of snapshot.protocols) {
    if (!isCandidate(p)) continue;
    const category = p.category!;
    const tvls = tvlByCategory.get(category)!;
    const pct = percentileOf(tvls, p.tvl_usd);
    const peers = peersByCategory.get(category) ?? [];
    const w = peers.length / (peers.length + 8);
    const grossRaw = mixtureQuantile(peers, globalPeers, pct);
    // Guard: a non-finite or negative mapped value can only come from a
    // degenerate peer set; floor it at zero rather than emit NaN downstream.
    const gross = Number.isFinite(grossRaw) && grossRaw > 0 ? grossRaw : 0;
    // Retained fraction is clamped so the haircut can never invert sign
    // if the shrinkage weight is ever retuned outside [0, 1].
    const retained = Math.min(0.85, Math.max(0.55, 0.55 + 0.30 * w));
    rows.push({
      slug: p.slug, name: p.name, rank: 0,
      implied_value_usd: Math.max(1, Math.round(gross * retained)),
      category, chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d,
      listed_at: p.listed_at, watchlist: watch.has(p.slug),
      tvl_percentile: Math.round(pct * 10000) / 10000,
      category_size: tvls.length, peer_count: peers.length,
      category_weight: Math.round(w * 10000) / 10000,
      gross_mapped_usd: Math.round(gross),
      retained_fraction: Math.round(retained * 10000) / 10000,
      band_p25_usd: Math.round(mixtureQuantile(peers, globalPeers, 0.25)),
      band_p50_usd: Math.round(mixtureQuantile(peers, globalPeers, 0.5)),
      band_p75_usd: Math.round(mixtureQuantile(peers, globalPeers, 0.75)),
      peer_basis: peers.length === 0
        ? 'global peers only (category has no tokenized peer)'
        : `${peers.length} category peer${peers.length === 1 ? '' : 's'} shrunk toward ${globalPeers.length} global peers`,
      farm_steps: farmSteps(p),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; });

  const radar: RadarData = {
    meta: {
      title: 'Peer-percentile implied-FDV radar',
      as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
      protocols: snapshot.protocols.length, candidates: rows.length,
      peers: globalPeers.length, watchlist: snapshot.watchlist.length,
      method: [
        'Locate each pre-token protocol\'s TVL percentile within its own category (mid-rank, ties split).',
        'Read the same percentile off the tokenized peers\' market-value distribution; snapshot mcap_usd is the disclosed FDV proxy (no supply data is published).',
        'Sparse categories shrink toward the global peer distribution: F = w·F_category + (1−w)·F_global, w = n/(n+8).',
        'Rank by the mapped value after a haircut that keeps 55%–85%, scaling with category weight w, so thin evidence ranks lower.',
        'Bands p25/p50/p75 are the peer distribution itself, shown so the mapped point can be judged against peer spread.',
      ],
      exclusions: [
        'Candidates: no recorded token (gecko_id and symbol both null) in the sealed snapshot.',
        'Excluded as candidates and as peers: Bridge, Canonical Bridge, Cross Chain Bridge, Liquid Staking, Liquid Restaking, Restaked BTC and CEX categories.',
        'Excluded: versioned deployments (name ends V2/v3/2.0…), wrapped/staked product names, exchange-branded products, and protocols with no category.',
        'Peers additionally require a positive mcap_usd; a category with no peer falls back to global peers and is labelled.',
        'No data beyond the sealed snapshot is used; nothing is fetched at runtime and no launch is predicted.',
      ],
    },
    rows,
  };
  return { board: rows, radar };
}

/** Gate-shape self-check; returns the first problem found, or null. */
export function boardIssue(board: Row[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const [i, r] of board.entries()) {
    if (r.rank !== i + 1) return `rank gap at ${r.slug}`;
    if (!slugs.has(r.slug) || seen.has(r.slug)) return `bad slug ${r.slug}`;
    seen.add(r.slug);
    if (!(r.implied_value_usd > 0)) return `non-positive value at ${r.slug}`;
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `value rises at rank ${r.rank}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm steps count at ${r.slug}`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `farm step length at ${r.slug}`;
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  return null;
}

export const dataScript = (radar: RadarData): string =>
  `window.RADAR = ${JSON.stringify(radar)};\n`;
