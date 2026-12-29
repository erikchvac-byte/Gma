import { memo } from 'react'
import type { ListedStore } from '../types'
import { trackStoreClick } from '../utils/analytics'
import { storePagePath } from '../utils/storePage'
import { Icon } from './ui'

export interface StoreCardProps {
  store: ListedStore
  // "5.3 mi", or null without a location
  milesText: string | null
  // "$4.92" for the round trip, and this trip against the closest store (ADR-145); null → no line
  gasCostText?: string | null
  closestStoreText?: string | null
  // "Open until 10 PM", or null when the hours aren't known
  openText: string | null
  // "Dec 28, 2026"; '' when the date can't be read
  checkedText: string
  // ADR-143: the store has a page of its own on the site
  hasPage?: boolean
}

// ADR-137: the short card of a store that has no deal card right now. Two lines while closed: the name
// and the miles, then whether it is open and where it is. A tap opens the rest in place. It shows no
// deals and no prices. memo: the feed renders every second and there can be a hundred of these.
function StoreCard({ store, milesText, gasCostText = null, closestStoreText = null, openText, checkedText, hasPage = false }: StoreCardProps) {
  const place = `${store.address}, ${store.city}, WA ${store.zip}`
  const facts: [label: string, value: string][] = []
  if (store.payment !== undefined) facts.push(['Payment', store.payment])
  if (store.parking !== undefined) facts.push(['Parking', store.parking])
  if (store.wheelchairAccess === true) facts.push(['Access', 'Wheelchair accessible'])
  if (store.entrance !== undefined) facts.push(['Entrance', store.entrance])

  return (
    <details className="gma-storecard">
      <summary className="gma-storecard__summary">
        <span className="gma-storecard__main">
          <h2 className="gma-storecard__name">{store.name}</h2>
          <span className="gma-storecard__line">
            {store.mayBeClosed === true ? 'May have closed: check first' : (openText ?? 'Hours not checked')}
            {' · '}
            {store.address}, {store.city}
          </span>
        </span>
        {milesText !== null && <span className="gma-storecard__miles">{milesText}</span>}
        <span className="gma-storecard__arrow" aria-hidden="true">
          <Icon name="chevron-down" size={18} />
        </span>
      </summary>
      <div className="gma-storecard__more">
        <address className="gma-storecard__address">{place}</address>
        {(gasCostText !== null || closestStoreText !== null) && (
          <p className="gma-storecard__trip">
            {[gasCostText !== null ? `Gas there and back: about ${gasCostText}.` : null, closestStoreText]
              .filter((line) => line !== null)
              .join(' ')}
          </p>
        )}
        {facts.length > 0 && (
          <dl className="gma-storecard__facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="gma-storecard__links">
          <a
            href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Directions<span className="gma-sr-only"> to {store.name} (opens in new tab)</span>
          </a>
          {store.phone !== undefined && <a href={`tel:+1-${store.phone}`}>Call {store.phone}</a>}
          {store.website !== undefined && /^https?:\/\//.test(store.website) && (
            <a
              href={store.website}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackStoreClick({ id: store.id, name: store.name, url: store.website as string })
              }
            >
              Store&apos;s website<span className="gma-sr-only"> (opens in new tab)</span>
            </a>
          )}
          {hasPage && (
            <a href={storePagePath(store.id)} target="_blank" rel="opener">
              {store.hours !== null ? 'All hours and deals' : 'Deals page'}
              <span className="gma-sr-only"> of {store.name} (opens in new tab)</span>
            </a>
          )}
        </div>
        {checkedText !== '' && <p className="gma-storecard__checked">Checked {checkedText}</p>}
      </div>
    </details>
  )
}

export default memo(StoreCard)
