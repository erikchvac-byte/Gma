import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import App from './App'
import type { ApiDataResponse } from './types'

const meta = {
  lastScraperRun: '2026-06-10T07:45:00',
  gasPrice: 4.1,
  gasPriceUpdatedAt: new Date().toISOString(),
}

const emptyPayload: ApiDataResponse = { meta, dispensaries: [] }

const oneDispensary: ApiDataResponse = {
  meta,
  dispensaries: [
    {
      id: 'a',
      name: 'Alpha Greens',
      url: 'https://example.com/a',
      // real coords so the user-relative transform can compute a distance once a
      // location is set (distanceMiles is now derived, not read from the payload)
      lat: 48.0803,
      lng: -122.1862,
      stale: false,
      // fresh relative to now so the store is NOT display-expired (DEAL_EXPIRY_MS);
      // App tests run on the real clock, so a fixed 2026 date would age past 24h.
      lastFetchedAt: new Date().toISOString(),
      deals: [
        { type: 'daily', description: 'a deal', discountPct: 30, startTime: null, endTime: null, daysValid: ['everyday'] },
      ],
    },
  ],
}

// a confirmed visitor who has cleared age + location onboarding and set a ZIP —
// the common precondition for exercising the feed
const seedConfirmedWithLocation = () => {
  localStorage.setItem('gma_age_confirmed', 'true')
  localStorage.setItem('gma_location_onboarded', 'true')
  localStorage.setItem('gma_location', JSON.stringify({ lat: 47.6109, lng: -122.33642, source: 'zip' }))
}

const jsonResponse = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response

const menu = (...values: string[]) =>
  jsonResponse({ menuItem: values.map((value) => ({ text: value, value })) })

// figures render across styled spans — match on full textContent. Regex variant
// for values whose exact text depends on the user-relative distance (e.g. a
// '$X.XX' gas line): assert the shape, not the magnitude.
const matchesText = (re: RegExp) => (_content: string, node: Element | null) =>
  re.test(node?.textContent?.replace(/\s+/g, ' ').trim() ?? '')

// /api/data → deals payload; fueleconomy.gov → the vehicle cascade
const routeFetch = (dealsPayload: ApiDataResponse, comb08: unknown = 20) =>
  vi.fn((input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('fueleconomy')) {
      if (url.includes('/menu/year')) return Promise.resolve(menu('2019'))
      if (url.includes('/menu/make?')) return Promise.resolve(menu('Toyota'))
      if (url.includes('/menu/model?')) return Promise.resolve(menu('Camry'))
      if (url.includes('/menu/options?')) return Promise.resolve(menu('41234'))
      return Promise.resolve(jsonResponse({ comb08 }))
    }
    return Promise.resolve(jsonResponse(dealsPayload))
  })

describe('App', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows the age gate and hides content on first visit', () => {
    vi.stubGlobal('fetch', routeFetch(emptyPayload))
    render(<App />)

    expect(screen.getByRole('button', { name: /i'm 21\+/i })).toBeInTheDocument()
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
  })

  it('shows the location onboarding step on first run after age is confirmed', () => {
    localStorage.setItem('gma_age_confirmed', 'true')
    vi.stubGlobal('fetch', routeFetch(emptyPayload))
    render(<App />)

    // first-run location step gates the feed; banner/feed not shown yet
    expect(screen.getByRole('dialog', { name: /where are you/i })).toBeInTheDocument()
    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
  })

  it('renders the header wordmark and feed region once age + location onboarding are done', async () => {
    localStorage.setItem('gma_age_confirmed', 'true')
    localStorage.setItem('gma_location_onboarded', 'true')
    vi.stubGlobal('fetch', routeFetch(emptyPayload))
    render(<App />)

    expect(screen.getByRole('banner')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'gmas list' })).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'Deal feed' })).toBeInTheDocument()
    expect(screen.getByText('No active deals right now')).toBeInTheDocument()
  })

  it('opens the vehicle sheet from the VehicleBar control and returns focus to it on close', async () => {
    localStorage.setItem('gma_age_confirmed', 'true')
    localStorage.setItem('gma_location_onboarded', 'true')
    vi.stubGlobal('fetch', routeFetch(emptyPayload))
    render(<App />)

    // no vehicle set → the bar offers the four kinds, and the sheet for an exact car (ADR-145)
    const setBtn = screen.getByRole('button', { name: 'Exact car' })
    setBtn.focus() // browsers focus a button on click; jsdom does not, so do it explicitly
    fireEvent.click(setBtn)

    expect(await screen.findByRole('dialog', { name: 'Vehicle settings' })).toBeInTheDocument()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(setBtn).toHaveFocus()
  })

  it('recalculates every gas cost across the feed when a vehicle is selected', async () => {
    seedConfirmedWithLocation()
    vi.stubGlobal('fetch', routeFetch(oneDispensary, 20))
    render(<App />)

    // location set → distance pill shows; no vehicle yet → no gas line (Honest Math)
    expect(await screen.findByText('30%')).toBeInTheDocument()
    expect(document.querySelector('.gma-distance-pill')).not.toBeNull()
    expect(document.querySelector('.gma-gas-line')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Exact car' }))
    await screen.findByRole('option', { name: '2019' })
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2019' } })
    await screen.findByRole('option', { name: 'Toyota' })
    fireEvent.change(screen.getByLabelText('Make'), { target: { value: 'Toyota' } })
    await screen.findByRole('option', { name: 'Camry' })
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'Camry' } })

    // a gas line now appears (exact value depends on the user-relative distance,
    // covered in distance/gasCost unit tests); selection persists, sheet closes
    expect(
      await screen.findByText(matchesText(/^Gas there and back: about \$\d+\.\d{2}$/), { selector: '.gma-gas-line' }),
    ).toBeInTheDocument()
    expect(localStorage.getItem('gma_vehicle_mpg')).toBe('20')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('shows gas after one tap on a kind of car, with the car list down (ADR-145)', async () => {
    seedConfirmedWithLocation()
    const working = routeFetch(oneDispensary)
    const fetchMock = vi.fn((input: RequestInfo | URL) =>
      String(input).includes('fueleconomy') ? Promise.reject(new TypeError('Failed to fetch')) : working(input),
    )
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)
    await screen.findByText('Alpha Greens')
    const gas = () => Number(document.querySelector('.gma-gas-line')?.textContent?.match(/\$(\d+\.\d\d)/)?.[1])

    fireEvent.click(screen.getByRole('button', { name: 'Truck' }))
    expect(screen.getByText('Truck · about 18 MPG')).toBeInTheDocument()
    const truck = gas()
    expect(truck).toBeGreaterThan(0)
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('fueleconomy'))).toBe(false)

    // Change → another kind, from the sheet
    fireEvent.click(within(screen.getByRole('region', { name: 'Your vehicle' })).getByRole('button', { name: 'Change' }))
    expect(screen.getByRole('button', { name: 'Truck' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Car' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(gas()).toBeCloseTo((truck * 18) / 28, 1)

    fireEvent.click(within(screen.getByRole('region', { name: 'Your vehicle' })).getByRole('button', { name: 'Change' }))
    fireEvent.click(screen.getByRole('button', { name: 'Electric' }))
    expect(screen.getByText('Electric · no gas')).toBeInTheDocument()
    expect(document.querySelector('.gma-gas-line')).toBeNull()
  })

  it('changes a saved car and every gas cost while the car list is down (ADR-130)', async () => {
    seedConfirmedWithLocation()
    localStorage.setItem('gma_vehicle_mpg', '40')
    localStorage.setItem('gma_vehicle_label', JSON.stringify('2019 Toyota Camry'))
    const working = routeFetch(oneDispensary)
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) =>
        String(input).includes('fueleconomy') ? Promise.reject(new TypeError('Failed to fetch')) : working(input),
      ),
    )
    const { container } = render(<App />)
    const gas = () => Number(container.querySelector('.gma-gas-line')?.textContent?.match(/\$(\d+\.\d\d)/)?.[1])
    await screen.findByText('Alpha Greens')
    const before = gas()
    expect(before).toBeGreaterThan(0)

    fireEvent.click(within(screen.getByRole('region', { name: 'Your vehicle' })).getByRole('button', { name: 'Change' }))
    fireEvent.change(await screen.findByLabelText('Car (optional)'), { target: { value: '2015 Ford F-150' } })
    fireEvent.change(screen.getByLabelText('MPG'), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save my car' }))

    // half the MPG, twice the gas
    expect(gas()).toBeCloseTo(before * 2, 1)
    expect(screen.getByText('2015 Ford F-150 · 20 MPG')).toBeInTheDocument()
    expect(localStorage.getItem('gma_vehicle_mpg')).toBe('20')
  })

  it('uses a saved vehicle + saved location from localStorage to drive gas costs', async () => {
    seedConfirmedWithLocation()
    localStorage.setItem('gma_vehicle_mpg', '20')
    localStorage.setItem('gma_vehicle_label', '"2019 Toyota Camry"')
    vi.stubGlobal('fetch', routeFetch(oneDispensary))
    render(<App />)

    const gas = await screen.findByText(matchesText(/^Gas there and back: about \$\d+\.\d{2}$/), { selector: '.gma-gas-line' })
    expect(gas).toBeInTheDocument()
  })
})

// Phase 0b / AC7: the deal feed ALWAYS mounts so a JS crawler that renders past the
// age gate reaches deal content instead of the onboarding prompt. While first-run
// onboarding is pending it is present-but-inert (aria-hidden) behind the overlay.
describe('App — crawler-visible feed behind the onboarding gate (AC7)', () => {
  const SNAPSHOT: ApiDataResponse = { meta, dispensaries: [] }

  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('gma_age_confirmed', 'true') // past the age gate
    // valid injected snapshots → useDeals/usePriceDropPicks hydrate synchronously, no fetch
    window.__GMA_DATA__ = SNAPSHOT
    window.__GMA_DROPS__ = { data: { picks: [], storesWithDrops: [] } }
  })

  afterEach(() => {
    delete window.__GMA_DATA__
    delete window.__GMA_DROPS__
    localStorage.clear()
  })

  it('mounts the deal feed INERT behind the onboarding overlay for a first-run visitor', () => {
    render(<App />)

    // the human sees the onboarding step
    expect(screen.getByRole('dialog', { name: /where are you/i })).toBeInTheDocument()

    // the feed is nonetheless in the DOM (crawler-visible) but inert + aria-hidden,
    // so it is excluded from the a11y tree (reachable only with hidden: true)
    const feed = screen.getByRole('region', { name: /deal feed/i, hidden: true })
    expect(feed).toBeInTheDocument()
    expect(feed.closest('[inert]')).not.toBeNull()
  })

  it('makes the feed interactive (not inert) once onboarding is complete', () => {
    localStorage.setItem('gma_location_onboarded', 'true')
    render(<App />)

    expect(screen.queryByRole('dialog', { name: /where are you/i })).not.toBeInTheDocument()
    const feed = screen.getByRole('region', { name: /deal feed/i })
    expect(feed).toBeInTheDocument()
    expect(feed.closest('[inert]')).toBeNull()
  })
})
