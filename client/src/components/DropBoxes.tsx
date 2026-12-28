import type { PriceDropPick } from '../types'
import { DEAL_ICON_SRC } from '../utils/dealIconAssets'
import { formatLastUpdated } from '../utils/formatTime'
import { PICK_TYPES } from '../utils/pickTypes'

// ADR-131 — the product boxes on a store card: at most one per product type, between the gas line and
// the status badge. Each shows Erik's icon for the type, the product, how far its price is down from
// its own usual price at this store, and both prices. The daily calculation has already chosen them;
// this only draws them. No verdict words and no "% off": the percent is measured against the store's
// own past prices, not its posted sale.

interface DropBoxesProps {
  storeName: string
  // this store's picks, already in type order
  picks: PriceDropPick[]
  // when these prices were seen; null → no date
  pricesAsOf?: string | null
}

const percentDown = (pick: PriceDropPick) => Math.round(Math.abs(pick.pctVsMedian) * 100)

// "$14" for whole dollars, "$12.50" otherwise
function money(n: number): string {
  const text = n.toFixed(2)
  return `$${text.endsWith('.00') ? text.slice(0, -3) : text}`
}

// '' leaves the date out: missing, unreadable, or in the future (a wrong clock)
function dateLabel(iso: string | null): string {
  if (iso === null) return ''
  const t = Date.parse(iso)
  return Number.isNaN(t) || t <= 0 || t > Date.now() ? '' : formatLastUpdated(iso)
}

// The product type is only a picture in the box, so it is said in words here.
function spokenName(pick: PriceDropPick): string {
  const size = pick.option === '' ? '' : `, ${pick.option}`
  return `${PICK_TYPES[pick.category].spoken}: ${pick.name}${size}. Down ${percentDown(pick)} percent. Now ${money(pick.currentPrice)}, was ${money(pick.medianPrice)}.`
}

export default function DropBoxes({ storeName, picks, pricesAsOf = null }: DropBoxesProps) {
  if (picks.length === 0) return null
  const asOf = dateLabel(pricesAsOf)

  return (
    <div className="gma-drop-boxes">
      <ul className="gma-drop-boxes__list" aria-label={`Price drops at ${storeName}`}>
        {picks.map((pick) => (
          <li key={pick.category} className="gma-drop-box" aria-label={spokenName(pick)}>
            <img
              className="gma-drop-box__icon"
              src={DEAL_ICON_SRC[PICK_TYPES[pick.category].icon]}
              alt=""
              width={40}
              height={40}
            />
            {/* the li's own name is the one spoken source, so the visible text is hidden from it */}
            <div className="gma-drop-box__body" aria-hidden="true">
              <span className="gma-drop-box__title">
                <span className="gma-drop-box__name" title={pick.name}>
                  {pick.name}
                </span>
                {pick.option !== '' && <span className="gma-drop-box__size">{pick.option}</span>}
              </span>
              <span className="gma-drop-box__down">Down {percentDown(pick)}%</span>
              <span className="gma-drop-box__prices">
                Now {money(pick.currentPrice)}, was {money(pick.medianPrice)}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <p className="gma-drop-boxes__note">
        &ldquo;Was&rdquo; is this store&rsquo;s own usual price.
        {asOf !== '' && ` Prices as of ${asOf}.`}
      </p>
    </div>
  )
}
