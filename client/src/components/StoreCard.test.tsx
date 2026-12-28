import { render, screen, within } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import StoreCard from './StoreCard'
import type { ListedStore } from '../types'

const store: ListedStore = {
  id: 'smuggler-brothers-sedro-woolley',
  name: 'Smuggler Brothers',
  address: '1912 State Route 20, Suite B',
  city: 'Sedro-Woolley',
  zip: '98284',
  lat: 48.49556,
  lng: -122.27247,
  phone: '360-555-0100',
  website: 'https://example.com/',
  hours: null,
  payment: 'Cash only, ATM',
  parking: 'Free parking',
  wheelchairAccess: true,
  entrance: 'Entrance at the back of the building',
}
const show = (over: Partial<ListedStore> = {}, props = {}) =>
  render(
    <StoreCard
      store={{ ...store, ...over }}
      milesText="9.0 mi"
      openText="Open until 9 PM"
      checkedText="Dec 28, 2026"
      {...props}
    />,
  )
const summary = () => document.querySelector('summary') as HTMLElement

describe('StoreCard (ADR-137)', () => {
  it('starts closed and shows name, miles, open or not, and place', () => {
    show()
    expect(document.querySelector('details')).not.toHaveAttribute('open')
    expect(within(summary()).getByRole('heading', { name: 'Smuggler Brothers' })).toBeInTheDocument()
    expect(summary()).toHaveTextContent('9.0 mi')
    expect(summary()).toHaveTextContent('Open until 9 PM · 1912 State Route 20, Suite B, Sedro-Woolley')
  })

  it('holds the known facts, the links and the date inside', () => {
    show()
    for (const text of ['Cash only, ATM', 'Free parking', 'Wheelchair accessible', 'Entrance at the back of the building', 'Checked Dec 28, 2026'])
      expect(screen.getByText(text)).toBeInTheDocument()
    const href = (text: string) => screen.getByText(text, { exact: false, selector: 'a' }).getAttribute('href')
    expect(href('Directions')).toContain('destination=1912%20State%20Route%2020%2C%20Suite%20B%2C%20Sedro-Woolley%2C%20WA%2098284')
    expect(href('Call')).toBe('tel:+1-360-555-0100')
    expect(href('website')).toBe('https://example.com/')
  })

  it('leaves out what is not known instead of guessing', () => {
    show(
      { phone: undefined, website: undefined, payment: undefined, parking: undefined, wheelchairAccess: undefined, entrance: undefined },
      { milesText: null, openText: null, checkedText: '' },
    )
    expect(summary()).toHaveTextContent('Hours not checked')
    expect(summary()).not.toHaveTextContent('mi')
    expect(document.querySelector('dl')).toBeNull()
    expect(document.querySelectorAll('a')).toHaveLength(1) // directions
    expect(screen.queryByText(/Checked/)).toBeNull()
  })

  it('leads to the page of a store that has one, in a new tab, and to no other (ADR-143)', () => {
    show()
    expect(document.querySelector('a[href^="/store/"]')).toBeNull()
    show({ id: 'kush21-everett-evergreen', name: 'Kush21 Everett' }, { hasPage: true })
    const link = document.querySelector('a[href^="/store/"]')
    expect(link).toHaveTextContent('Deals page of Kush21 Everett (opens in new tab)')
    expect(link).toHaveAttribute('href', '/store/kush21-everett-evergreen')
    expect(link).toHaveAttribute('target', '_blank')
    const day: [string, string] = ['08:00', '22:00']
    show({ hours: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day } }, { hasPage: true })
    expect(screen.getByText('All hours and deals', { exact: false })).toBeInTheDocument()
  })

  it('says it when a store may have closed, and never links to anything but a web address', () => {
    show({ mayBeClosed: true, website: 'javascript:alert(1)' })
    expect(summary()).toHaveTextContent('May have closed: check first')
    expect(screen.queryByText(/website/)).toBeNull()
  })
})
