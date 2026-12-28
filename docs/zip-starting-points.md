# ZIP code starting points

Where the miles start when a visitor types a ZIP code (ADR-136). The points are in `client/src/data/zipCentroids.wa.json`. Phone location doesn't use them.

## Why they changed

Until December 28, 2026 every ZIP started at the middle of its land. Where a ZIP reaches into the hills, that is far from where people live. 98274 (Mount Vernon east) started 12.0 miles from Happy Time; it now starts 3.1 miles away.

| ZIP | Store | Before | Now | From the middle of the town |
|---|---|---|---|---|
| 98274 Mount Vernon | Happy Time | 12.0 | 3.1 | 2.6 |
| 98273 Mount Vernon | Happy Time | 2.6 | 3.2 | 2.6 |
| 98284 Sedro-Woolley | Happy Time | 18.2 | 14.6 | 12.3 |
| 98252 Granite Falls | Hangar 420 Machias | 20.8 | 10.2 | 10.5 |
| 98290 Snohomish | Hangar 420 Machias | 4.4 | 4.2 | 5.8 |
| 98223 Arlington | Hangar 420 Machias | 21.7 | 18.2 | 18.0 |

Miles are counted as the site counts them: straight line times 1.3, over the bridges where water is in between (ADR-138). "The middle of the town" is the Census point of the town, used only to compare. A ZIP is wider than its town, so the two don't have to be the same.

Of the 605 ZIP codes, 251 moved more than 2 miles by that count.

## Where each point comes from

- **511 ZIP codes: the middle of the homes.** "ZIP Code Population Weighted Centroids" from the US Department of Housing and Urban Development (HUD), read December 28, 2026.
- **25 ZIP codes: the town.** The Census point of the town, where HUD has no point, or puts it outside the ZIP (98283, 98552, 99179): 98025 Hobart, 98068 Snoqualmie Pass, 98224 Baring, 98256 Index, 98283 Rockport, 98288 Skykomish, 98353 Manchester, 98396 Wilkeson, 98527 Bay Center, 98552 Humptulips, 98566 Neilton, 98587 Taholah, 98617 Dallesport, 98673 Wishram, 98819 Conconully, 98829 Malott, 98860 Wilson Creek, 98925 Easton, 98940 Ronald, 98950 Vantage, 99155 Nespelem, 99179 Uniontown, 99335 Kahlotus, 99359 Starbuck, 99363 Wallula.
- **69 ZIP codes: the middle of the area, as before.** HUD has no point for these and the town is less than 1.5 miles from the old point, or the ZIP has no town (campuses, office towers, bases, small places). 98222 Blakely Island is here too, because HUD puts it in Anacortes: 98050, 98154, 98158, 98174, 98195, 98207, 98222, 98235, 98238, 98243, 98255, 98263, 98278, 98280, 98286, 98297, 98314, 98345, 98350, 98357, 98364, 98385, 98416, 98430, 98447, 98505, 98530, 98539, 98544, 98556, 98558, 98559, 98562, 98565, 98571, 98583, 98614, 98623, 98639, 98641, 98644, 98811, 98817, 98821, 98824, 98836, 98852, 98853, 98921, 98934, 98939, 98941, 98943, 99014, 99020, 99039, 99102, 99124, 99146, 99149, 99151, 99152, 99174, 99251, 99258, 99329, 99333, 99345, 99346.

## How they were checked

- The counts and sums of all HUD points match the totals of HUD's own service.
- About 150 points were tested against the Census map of ZIP areas: all of 982xx, the south of Snohomish County and the ones that moved most. 98276, 98026 and 98616 fall just over a border next door and were kept.
- `client/src/utils/zipCentroids.test.ts` holds eight ZIP codes near their town, and 98274 between 2.5 and 3.5 miles from Happy Time.

## To correct one

Change the ZIP's `lat` and `lng` in the file and its line here. Visitors who typed that ZIP before get the new point on their next visit, because the site looks the ZIP up again each time.
