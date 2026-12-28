import { describe, expect, it, vi } from 'vitest'
import { storePageScript } from './storePageScript.js'
import type { StatusChange } from './storeHours.js'

// Runs the script as the browser gets it, with just the parts of a browser it touches.
function run(changes: StatusChange[], over: { opener?: unknown; historyLength?: number; gtag?: unknown } = {}) {
  const line = { textContent: '', hidden: true }
  const on: Record<string, (e?: unknown) => void> = {}
  const doc = {
    getElementById: () => (changes.length > 0 ? line : null),
    addEventListener: (name: string, fn: () => void) => { on[name] = fn },
  }
  const win = { opener: over.opener, gtag: over.gtag, close: vi.fn() }
  const loc = { origin: 'https://gmaslist.com', href: '' }
  new Function('document', 'window', 'history', 'location', 'setInterval', 'setTimeout', storePageScript(changes))(
    doc, win, { length: over.historyLength ?? 1 }, loc, () => 0, (fn: () => void) => fn(),
  )
  const click = (a: Record<string, unknown>, keys = {}) => {
    const link = { getAttribute: (n: string) => a[n], ...a }
    const event = { target: { closest: () => link }, preventDefault: vi.fn(), ...keys }
    on.click(event)
    return event
  }
  return { line, on, win, loc, click }
}

describe('storePageScript (ADR-143)', () => {
  it('shows the line for now, and changes it while the page stands open', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    const { line, on } = run([[500, 'Open until 10 PM'], [2000, 'Closed, opens 8 AM tomorrow'], [3000, '']])
    expect(line).toEqual({ textContent: 'Open until 10 PM', hidden: false })
    vi.setSystemTime(2000)
    on.visibilitychange()
    expect(line.textContent).toBe('Closed, opens 8 AM tomorrow')
    vi.setSystemTime(3000)
    on.visibilitychange()
    expect(line).toEqual({ textContent: '', hidden: true })
    vi.useRealTimers()
  })

  it("counts a click on the store's website like the cards do, and nothing without analytics", () => {
    const gtag = vi.fn()
    const site = { id: 'store-site', 'data-id': 'a', 'data-name': 'Store A', href: 'https://a.test/' }
    run([], { gtag }).click(site)
    expect(gtag).toHaveBeenCalledExactlyOnceWith('event', 'store_click', { store_id: 'a', store_name: 'Store A', link_url: 'https://a.test/' })
    run([], { gtag }).click({ id: '', href: 'tel:+1-360-555-0100' })
    expect(gtag).toHaveBeenCalledTimes(1)
    expect(() => run([]).click(site)).not.toThrow()
  })

  it('closes the tab a card opened, and goes to the list when the browser keeps it open', () => {
    const back = { id: 'back', href: 'https://gmaslist.com/' }
    const list = { closed: false, location: { origin: 'https://gmaslist.com', pathname: '/' } }
    const page = run([], { opener: list })
    expect(page.click(back).preventDefault).toHaveBeenCalled()
    expect(page.win.close).toHaveBeenCalled()
    expect(page.loc.href).toBe('https://gmaslist.com/')

    const others = [
      { opener: undefined },
      { opener: { ...list, closed: true } },
      { opener: list, historyLength: 3 },
      { opener: { closed: false, location: { origin: 'https://elsewhere.test', pathname: '/' } } },
      { opener: { closed: false, get location(): never { throw new Error('another site') } } },
    ]
    for (const over of others) {
      const other = run([], over)
      expect(other.click(back).preventDefault).not.toHaveBeenCalled()
      expect(other.win.close).not.toHaveBeenCalled()
    }
    expect(run([], { opener: list }).click(back, { ctrlKey: true }).preventDefault).not.toHaveBeenCalled()
  })

  it('cannot be ended by its own data', () => {
    expect(storePageScript([[1, '</script>']])).not.toContain('</script>')
  })
})
