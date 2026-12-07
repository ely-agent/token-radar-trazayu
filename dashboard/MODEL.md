# The model behind the radar

This page ranks protocols that record no token by the value a token would carry if
the market priced it the way it prices the live tokens around it. It does not predict
whether or when a token is issued. Every number on the page is written by `main.ts`
from the sealed snapshot (`tvl_usd`, `change_7d`, `mcap_usd`, `listed_at`, `category`,
`chains`); no protocol name, chain or token is special-cased anywhere in the model.

## Value

```
implied = TVL x multiple x growthMultiplier x maturityMultiplier

multiple = exp( curve(log TVL) + w x Huber(residuals of the category's live tokens) )
curve(x) = Huber regression of log(mcap/TVL) on log(TVL)
w        = n / (n + K),  K = 8

growthMultiplier   = 1 + clamp(change_7d, -60, 120) / 100 x 0.5
maturityMultiplier = 0.6 + min(ageDays, 1095) / 1095 x 0.4      (age unknown: 365)
```

The comparison set is the snapshot's live tokens with a recorded market cap and a
positive multiple, less exchanges and their products: a market cap over TVL at an
exchange is not a protocol multiple. Ratios above 50x are not comparable and set no
multiple. The fallback chain is exact category, then keyword family, then the size
curve alone, then the house constant 0.25x, which the page states when it is used.

The size curve is the first lesson of the live set: a protocol with more TVL pays a
lower multiple per dollar. The category offset is the second: above that curve, a
lending protocol and a bridge are not priced the same. The offset is shrunk toward
zero by peer count, so a category of three peers is mostly the curve and one of
thirty is mostly itself.

## Why robust

The curve is fit by iteratively reweighted least squares with Huber weights
(`k = 1.345`, scale `1.4826 x MAD` of the residuals, refit each step, a fixed stop
rule). A token trading at 400x is pulled toward the line, not trusted as one. The
category offset is a Huber location of residuals for the same reason.

## The evidence for the choice, measured on the snapshot

The Model tab reports a leave-one-out test recomputed on every run: each comparable
live token is held out, its multiple is predicted from the rest, and the mean |log|
error is reported for four estimators (the flat market location, the plain category
median, the size curve, and the curve with its shrunk offset), with the share of
held-out tokens the 50% band covers. A band that covers about half is honest; far
below half is too narrow, far above too wide. The numbers are not typed in: they are
in `data.js` as `calibration`.

## Uncertainty

The posterior spread of a category offset is

```
sd = sqrt( 1 / (n / within^2 + 1 / tau^2) )
```

where `within` is the pooled Huber scale of residuals inside categories and `tau`
the spread of raw offsets around zero, both read from the snapshot. The band beside
every value is

```
band = exp( multiple +/- 0.6745 x sqrt(sd^2 + curveScale^2) )
```

a 50% interval: `sd` is how unsure the shared offset is, `curveScale` how far one
token strays from its peers even when the offset is known. The confidence word is
`sd` in a reader's terms (tight at or under 0.40, wide over 0.60).

The rank range under each rank is an 80% interval from 160 bootstrap draws with a
fixed seed: each band's offset is redrawn at `sd`, the board is re-sorted, and the
10th and 90th percentiles of each row's rank are shown. Rows of one category move
together, since they share one offset; the curve does not move, so a rank range is
narrower than a value band, as it should be.

The fitted size curve and the two variance components are handed to the page, not
retyped: `data.js` carries `curve` (intercept, slope, scale) and `prior` (tau, within),
and the Model tab prints them. A reader can check any row's multiple against them.

## Peer odds and token odds

`peers above` is the share of a category's live tokens trading above the row's
applied multiple. `token odds` is `(live + 0.5) / (live + pre-token + 1)` for the
row's category: the smoothed share of that category's protocols that already record
a token. Both are shown in the detail view; neither changes the implied value.

## Farm allocation

The board splits a notional $10,000 bankroll over every row:

```
weight = sqrt(implied) x tokenOdds / (1 + offsetSd)
share  = weight / sum(weights)          (printed shares sum to 100.00%)
```

The square root keeps one huge row from taking the pool, the token odds discount a
category where nearly everything already trades, and `offsetSd` discounts a multiple
the peers disagree about. Each row's plan states its share, its dollars, and the model
value of $1 farmed there, `(implied / TVL) x tokenOdds`, with the band's low and high
from the same product at the band's edges. The board's Alloc column carries the share,
the dollars and the model value of the share; the detail view adds the hold and both
ends of the exit. The exit is set at both ends: take profit above the band's high held
for two snapshots; unwind under 70% of today's TVL, below the band's low, or when the
points program ends. Every plan is written by `farmSteps` from the row's own record, and
the same `farmShape` call sizes the summary and the steps, so they cannot disagree.

## Determinism and honesty

No clock, no randomness and no network: the bootstrap's seed is fixed, every sort has
a total order, and two runs of the same snapshot write the same bytes. A board row is
a claim of this entry, not a fact about the future; a protocol whose record carries
no token may still have one the record misses.
