import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import express from 'express'
import request from 'supertest'
import { aboutRoute } from '../routes/aboutRoute.js'
import { compareCategoryRegionRoute, compareIndexRoute, compareSegmentRoute } from '../routes/compareRoute.js'
import { countyRoute } from '../routes/countyRoute.js'
import { priceIndexRoute } from '../routes/priceIndexRoute.js'
import { storeRoute } from '../routes/storeRoute.js'
import { FONT_CSS_URL, LIGHT_TOKENS, pageStyleTags } from './pageStyle.js'

// The text pages have the light look of the app (ADR-144).
const tokensCss = readFileSync(new URL('../../client/src/styles/tokens.css', import.meta.url), 'utf8')
const indexHtml = readFileSync(new URL('../../client/index.html', import.meta.url), 'utf8')

function contrast(a: string, b: string): number {
  const [light, dark] = [a, b]
    .map((hex) => {
      const [r, g, b] = [1, 3, 5]
        .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    })
    .sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

describe('pageStyle', () => {
  it('asks phone browsers for the same light bar on the home page', () => {
    expect(indexHtml).toContain(`<meta name="theme-color" content="${LIGHT_TOKENS['--bg']}" />`)
    expect(indexHtml.match(/name="theme-color"/g)).toHaveLength(1)
  })

  it('has the same values as the app', () => {
    for (const [name, value] of Object.entries(LIGHT_TOKENS)) {
      const inApp = new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm').exec(tokensCss)?.[1]
      expect(inApp, name).toBe(value)
    }
    for (const family of ['Space+Grotesk', 'Plus+Jakarta+Sans']) {
      expect(indexHtml).toContain(`family=${family}`)
      expect(FONT_CSS_URL).toContain(`family=${family}`)
    }
  })

  it('always ends up with the letters of the app, also when they come late', () => {
    expect(FONT_CSS_URL).toMatch(/&display=swap$/)
  })

  it('is easy to read: at least 4.5 to 1 for every text color on both backgrounds (WCAG AA)', () => {
    for (const text of ['--tw-text', '--tw-text-muted', '--accent', '--accent-hover'] as const) {
      for (const back of ['--bg', '--surface'] as const) {
        expect(contrast(LIGHT_TOKENS[text], LIGHT_TOKENS[back]), `${text} on ${back}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('uses no color outside the shared values', () => {
    const rules = pageStyleTags().split('color-scheme')[1]
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})

const app = express()
app.get('/about', aboutRoute)
app.get('/price-index', priceIndexRoute)
app.get('/compare', compareIndexRoute)
app.get('/compare/:category/:region', compareCategoryRegionRoute)
app.get('/compare/:category', compareSegmentRoute)
app.get('/stores/:county', countyRoute)
app.get('/store/:slug', storeRoute)

describe('every text page', () => {
  it.each([
    '/about',
    '/price-index',
    '/compare',
    '/compare/flower/everett',
    '/compare/no-such-page',
    '/stores/skagit-county',
    '/stores/no-such-county',
    '/store/kush21-everett-evergreen',
    '/store/no-such-store',
  ])('%s is light', async (path) => {
    const { text } = await request(app).get(path)
    expect(text).toContain('<meta name="theme-color" content="#f7f6f3" />')
    expect(text).toContain('background: var(--bg)')
    expect(text.match(/<style>/g)).toHaveLength(1)
    // nothing left of the dark look, and every color comes from the shared values
    const css = /<style>([\s\S]*?)<\/style>/.exec(text)?.[1].split('color-scheme')[1] ?? ''
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    for (const [, name] of css.matchAll(/var\((--[a-z-]+)\)/g)) expect(LIGHT_TOKENS).toHaveProperty([name])
  })
})
