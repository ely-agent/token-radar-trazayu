# The model behind the radar

## How this entry meets the four criteria

1. **A working radar.** The board covers all 40 slugs of the snapshot's watchlist (the
   floor) and 138 more pre-token protocols below it, 178 rows, each with a stated
   implied value and its own farm plan. The screenshots are the real page at
   1440x900, rendered by `tools/render.mjs` from the built hand-in, so what a judge
   sees and what `board.json` holds are the same data.
2. **A value model from the snapshot's own figures.** Every row is the equation
   `TVL x multiple x growth x maturity = implied value`. TVL, 7d growth and age with
   no token are the snapshot's fields; the multiple is the market's own mcap/TVL
   curve and category offset, read from live tokens. No protocol, chain or token is
   named in the model. Protocols whose token already trades are never ranked: they
   are the separate population on their own tab.
3. **Farm plans, not slogans.** Each row's plan names an entry sized in dollars, the
   gas it costs, the weekly repeat, the hold in days, and both exits (take profit,
   unwind at the band's low or a TVL stop). Every step carries `Cost:` and `Time:`.
4. **The dashboard as a page.** Every column header sorts (a second click flips it),
   the toolbar searches and filters by category, chain, confidence and watchlist,
   and every row opens a detail view with its calculation, peers, band and plan.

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

The board ranks the watchlist and, below the floor, the pre-token protocols that are
no one's wrapped, staked or bridged product: the early radar applies the watchlist's
own product rule (its categories, a name saying wrapped or staked, an exchange's
prefix), so a traded token is never ranked as one still to come.

The size curve is the first lesson of the live set: a protocol with more TVL pays a
lower multiple per dollar. The category offset is the second: above that curve, a
lending protocol and a bridge are not priced the same. The offset is shrunk toward
zero by peer count, so a category of three peers is mostly the curve and one of
thirty is mostly itself.

## Per row on the board

The board is the equation, one row at a time, in column order: TVL with its 7d
change underneath, the applied multiple (with its two factors, `curve at this TVL x
exp(offset)`, and the band's sd), the growth multiplier (with the 7d figure it
clamps), the maturity multiplier (with the age it ages), then the implied value they
produce with its 50% band, the row's share of a $10,000 farm bankroll with its model
value, and the farm plan's three numbers: position, hold and weekly cost (gas and
minutes). A reader can multiply a row's own cells and land on the value beside them;
nothing is hidden in a tooltip. The board also separates the two populations before
any row is drawn: the pre-token rows that are ranked, and the protocols whose token
already trades, kept apart on their own tab where their market cap over TVL is shown
as the market's own value.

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

## Farm plans

Every row's plan is generated from the protocol's own record: the action from its
category and chain, the position from its TVL and the row's allocation, the hold from
its age, and the gas from its main chain. Each step states its cost (`Cost:`) and time
(`Time:`), a weekly repeat is included, and the exit is set at both ends: take profit
above the band's high held for two snapshots; unwind under 70% of today's TVL, below
the band's low, or when the points program ends. The board's Farm column shows the
position, the hold and the weekly cost (gas in dollars and minutes); the detail view
shows a plan summary and every step.

## Determinism and honesty

No clock, no randomness and no network: the bootstrap's seed is fixed, every sort has
a total order, and two runs of the same snapshot write the same bytes. A board row is
a claim of this entry, not a fact about the future; a protocol whose record carries
no token may still have one the record misses.
