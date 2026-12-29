# Component Inventory — Client (`client/src`)

> Quick Scan, 2026-06-21; corrected 2026-12-26 (ADR-123). React 19 function components. Nearly every entry has a colocated `*.test.tsx`. Theming via CSS custom properties (`styles/tokens.css`); current theme Daylight (ADR-042).

## Feature components (`components/`)

| Component | Category | Responsibility |
|---|---|---|
| `AgeGate` | Gate / layout | Mandatory 21+ entry gate; persists pass in `localStorage`; renders children only when confirmed. **Legally required** (WAC 314-55-155). |
| `Header` | Navigation | Wordmark only (no props). Settings gear retired — vehicle opens from `VehicleBar` (ADR-058). |
| `LocationOnboarding` | Gate / sheet | First-run-only step after the age gate to set location (GPS or WA ZIP) or skip; focus-trapped (ADR-057). |
| `LocationBar` | Navigation / form | Persistent top-of-feed control to set/change user location; no location → no distances/gas (ADR-057). |
| `VehicleBar` | Navigation / form | Persistent labeled control; no vehicle → `CarTypeButtons` in place + "Exact car", set → "label · NN MPG" + Change; both open `VehicleSelector` (CAP-5, ADR-058, ADR-145). |
| `CarTypeButtons` | Form | Car, SUV, Truck, Electric: one tap each, no outside list (ADR-145). In `VehicleBar` and `VehicleSelector`. |
| `LocationInput` | Form | Shared two-door input (GPS button + WA-ZIP field) used by `LocationOnboarding` and `LocationBar` (ADR-057). |
| `DealFeed` | Container | Fetches via `useDeals`, applies user-relative distance, resolves MPG, computes gas cost, sorts/groups, renders `DealCard`s and, for every other store on the list, `StoreCard`s in one order by distance (ADR-137); owns loading/error/empty states. |
| `StoreCard` | Display | One store without a deal card: name, miles, open or not, place; a tap opens address, gas and the comparison with the closest store (ADR-145), payment, parking, access, directions, phone and website in place, and the store's page on the site when it has one (ADR-143). No deals or prices (ADR-137). |
| `DealCard` | Display | One store: name, address, "Open until" line (ADR-137), link to the store's page (ADR-143), distance pill, gas line, comparison with the closest store (ADR-145), up to five product boxes (ADR-131), status badge, its deals. |
| `DealCategoryFilter` | Form / filter | Chip filter over product categories. |
| `DistanceFilter` | Form / filter | Distance slider. Opens at 50 mi, its maximum, on every visit; not saved (ADR-130). |
| `VehicleSelector` | Form / sheet | Bottom sheet to pick the kind of car or the exact one; drives gas math. Shows a form to type the MPG when the car list doesn't answer (ADR-130). Opened by `VehicleBar`. |
| `StaleIndicator` | Display | Flags dispensaries whose last scrape failed (`stale:true`). |
| `DropBoxes` | Display | The product boxes in a store's card: at most one per product type, with Erik's icon, the product, "Down N%", and the price now and the usual price (ADR-131). |
| `DisclaimerFooter` | Layout / legal | Renders verbatim mandated warnings from `constants/legal.ts`. |

## UI primitives (`components/ui/`)

Reusable design-system building blocks (exported via `ui/index.ts`):

| Primitive | Category |
|---|---|
| `Button` | Action |
| `IconButton` | Action |
| `Icon` | Display |
| `Card` | Layout container |
| `Notice` | Feedback / banner |
| `Select` | Form input |
| `TextField` | Form input |
| `RangeSlider` | Form input |
| `Skeleton` | Loading placeholder |

## Hooks (`hooks/`)

| Hook | Purpose |
|---|---|
| `useDeals` | Fetch `GET /api/data` on mount; validate shape; normalize dispensaries. |
| `useVehicleMpg` | Resolve + persist the user's vehicle MPG (label + setter). |
| `useFuelEconomy` | Vehicle/MPG data helper. |
| `useLocalStorage` | Generic persisted-state hook. |
| `useNow` | Ticking "now" for time-window/countdown logic. |
| `useLocation` | Resolve + persist the user's location (GPS or WA ZIP → coords); drives distance (ADR-057). A saved ZIP is looked up again on every visit (ADR-136). |
| `usePriceDropPicks` | Read the picks for the product boxes, already chosen by the daily calculation (ADR-131). |

## Logic utilities (`utils/`)

| Util | Purpose |
|---|---|
| `gasCost` | **Gas-cost math** — `roundTripGasCost`, `isPositiveFinite`, `formatGasCost`. |
| `sortDeals` | Order deals/stores (closest-first, ADR-039). |
| `dealView` | Map raw deals to view models for `DealCard`. |
| `dealTime` / `formatTime` | Parse/format deal windows and countdowns. |
| `distance` / `waterCrossings` | Miles to a store: straight line × 1.3, over the bridges where water is in between (ADR-138). |
| `normalizeDispensaries` | Drop malformed dispensary records before render. |
| `normalizeStoreList` | The same check for the store list; bad hours count as not known (ADR-137). |
| `extraTrip`, `listArea`, `carTypes` | How much farther than the closest store, in miles and gas; where a store outside the list can be closer; the four kinds of car and their MPG (ADR-145). The server uses the first two, for the county pages. |
| `openHours` | "Open until 10 PM" from a store's hours, in Pacific time, with the holidays (ADR-137). The server uses it too, for the store pages (ADR-143). |
| `storePage` | Address and words of a card's link to the store's page (ADR-143). |

## Constants & types

- `constants/legal.ts` — single home for verbatim WAC 314-55-155 warning strings (do not retype).
- `types/index.ts` — `Deal` / `Dispensary` / `Meta` / `ApiDataResponse` (shared with server). See [Data Models](./data-models.md).

## Design system source

Out-of-app design reference lives in `design-system/` (tokens, guidelines, component specs, theme bundles) and `GMAS_LIST_BRIEF.md`. It is not compiled into the client — the client implements those tokens in `styles/tokens.css`.
