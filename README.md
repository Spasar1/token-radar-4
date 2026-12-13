# Peer-percentile implied-FDV radar

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Spasar1/token-radar-4/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Spasar1/token-radar-4/reward.svg)](https://make.fun/bounty/token-radar-01)

A token launch radar that ranks pre-token protocols by **where they stand among their
peers**, not by an absolute multiple. For each candidate it finds the protocol's TVL
percentile inside its own category, then reads the same percentile off the tokenized
peers' market-value distribution. A protocol at p96 of its category is valued like the
peer token sitting at p96 — whatever category that is.

## Method

1. **Locate.** Mid-rank TVL percentile within the protocol's category (ties split),
   computed over every protocol in that category in the sealed snapshot.
2. **Map.** The same percentile of the tokenized peers' value distribution, inverted
   with log-linear interpolation. The snapshot publishes `mcap_usd` but no supply, so
   market cap is the disclosed FDV proxy.
3. **Shrink.** Many categories have 0–4 tokenized peers — too few for a distribution.
   The peer CDF is a mixture `F = w·F_category + (1−w)·F_global` with
   `w = n/(n+8)`, so sparse categories blend toward the global peer distribution and
   are labelled with their peer count and weight.
4. **Haircut.** The ranked value keeps 55–85% of the gross mapped value, scaling with
   `w`. Thin peer evidence is penalised in the ranking itself, and the gross value,
   haircut and peer p25/p50/p75 band are all shown per protocol.

## Exclusions

- Candidates record no token (`gecko_id` and `symbol` both null).
- Excluded as candidates **and** as peers: Bridge, Canonical Bridge, Cross Chain
  Bridge, Liquid Staking, Liquid Restaking, Restaked BTC and CEX categories — their
  "token" is another asset or an exchange token, not a comparable launch.
- Excluded: versioned deployments (name ends V2/v3/2.0…), wrapped/staked product
  names, exchange-branded products, protocols with no category.
- Peers additionally need a positive `mcap_usd`; a category with no peer falls back
  to global peers and says so.

## Limits, stated plainly

Implied value assumes a future token trades like today's peer at the same rank. It
does not predict whether or when a token launches, and it is not investment advice.
Everything is computed deterministically from the sealed snapshot; the dashboard makes
no network requests.

## Run

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22, standard library only. Writes `board.json`, `data.js`, copies `dashboard/`
and `screenshots/`, and writes `dossier.json` via `vendor/makefun-board.ts`.
Open `out/dashboard/index.html` to view the board; filter state lives in the URL hash
(`#cat=RWA&minpct=0.75&detail=onre`).

## Layout

- `main.ts` — entry point (snapshot in, board + dashboard + dossier out)
- `lib/model.ts` — the peer-percentile model, exclusions and farm steps
- `dashboard/` — static page (board, percentile detail view, filters)
- `screenshots/` — board, detail and filtered renders
- `vendor/makefun-board.ts` — make.fun dossier library, unmodified

MIT licensed; see `LICENSE`.
