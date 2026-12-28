# Product boxes on the store card

Status: final · Created 2026-12-28 · Decided by: Erik · Decision record: ADR-131

> Replaces `real-price-drops-in-card.md` and `real-price-drops-surface.md` for the store card. The
> `/store/<id>` pages keep the "Real price drops" list (ADR-100). Where this file says nothing,
> `DESIGN.md` and `EXPERIENCE.md` apply. All product names and prices below are examples.

## Why

Erik used the old list to find the most money to save on the best product a store has. The list showed
every drop from 1%, so the good ones had to be searched for. The card now shows them directly.

## What a card shows

In this order: store name, address and distance; the gas cost; **the product boxes**; the status badge
("Active today", happy hour or "No current deals"); the store's deals. Without a location there is no gas
line, and the boxes follow the header.

At most one box per product type, always in this order: flower, pre-rolls, vaporizers, concentrates,
edibles. A type with nothing good enough is left out. A store with none shows its standard card.

## Which product gets the box

Inside one store and one type. Prices are never compared between stores.

1. Its price today is at least 30% below its own usual price there: the median of the last 30 days, with
   at least 7 days seen (ADR-084). No dollar minimum.
2. Its usual price is in the top half for its type and size at that store. 1/8 oz and 3.5 g are one size;
   the size of an edible is its milligrams of THC.
3. Of those, the highest usual price for the smallest amount wins: per gram, and for edibles per
   milligram of THC. On a tie, the most dollars saved.

Left out: a product whose size is in doubt, an edible without a usable THC figure, a store's only product
of its type and size, and a product whose name matches the word list of ADR-035. The price per gram and the
THC figure only choose; they are never shown.

## The box

| Part | Content | Look |
|---|---|---|
| Left | Erik's own icon for the type, always the same one | 40px, resized and never redrawn (ADR-067) |
| Line 1 | Product name, then its size | body text; a long name is cut after two lines, the size never |
| Line 2 | `Down 72%` | the biggest text in the box, amber (`{colors.discount}`), mono figures |
| Line 3 | `Now $14, was $50` | small, muted. Whole dollars without cents, otherwise two decimals |

- The box has the same gray fill as a deal row. Amber is for the percent alone.
- One column on a phone; side by side where the card is wide enough.
- Edibles show no size: the menus give the weight of the package there, which says nothing.
- One small line under the boxes: `"Was" is this store's own usual price. Prices as of <date>.`
- Text only, no link.

## Words

"Down" and "was" are Erik's choice. Not used: "% off" (that is how a store's posted sale reads), "best",
"great deal", "steal", "you save", and any claim about quality or strength.

## Rules that carry over

- The percent is measured only against the product's own usual price at that store, never taken from the
  posted sale (Gate 2).
- Boxes follow their store on the distance filter. A failed or stale store shows none.
- A fresh store in range with any drop of 1% or more keeps its card without a posted deal, also when
  nothing earns a box. Its status then reads "No current deals". This holds while no type button is
  pressed; with one pressed, only stores with a matching deal show.
- With a product button pressed, a card shows only the box of that type. Buttons that name a kind of deal
  (store-wide, online order, price drop, special) leave the boxes alone. The buttons themselves still
  come from the deals only.
- If the file with the picks is missing or broken, the card shows without boxes and without an error.
- The picks come with the first page load, because the boxes stand above the deals (ADR-092).

## Accessibility

- The boxes are a list inside the card, named "Price drops at <store>". The feed itself still has one
  top-level list item per store.
- Each box is read as one sentence, with the type in words: "Vape: <product>, 1g. Down 72 percent. Now $14,
  was $50." The icon is decorative.
- Amber and muted text on the gray fill pass AA.

## Known effects

- No box can show before about January 2, 2027: collection resumed on December 26 and seven days are needed.
- A product that is always on sale never gets a box, because its sale price is its usual price.
- Per gram favours small sizes. Per milligram of THC favours edibles that are mostly CBD or CBN.
