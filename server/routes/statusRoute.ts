import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import type { Request, Response } from 'express'
import { dataAsOf } from '../utils/derivedEnvelope.js'
import { dealsFreshness, pricesFreshness, type FreshnessReport } from '../utils/dataFreshness.js'
import { readDerived, readRegionalPriceFloor, EMPTY_DISPARITIES_ENVELOPE } from './valueRoute.js'
import type { MatchReport } from '../utils/crossStoreValue.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_PATH = path.join(__dirname, '../data/data.json')
const DISPARITIES_PATH = path.join(__dirname, '../data/derived/disparities.json')

// ADR-122: 200 while the data is current, 503 when it is old, for an outside monitor
// (UptimeRobot) that emails Erik on any answer that is not 2xx/3xx. Deals and prices have a page
// each because a monitor that is already "down" sends no second alert: on one shared page, old
// prices would hide deals stopping. /healthz stays what it is, a check that the server is up.
function send(res: Response, read: () => FreshnessReport) {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' })
  let report: FreshnessReport
  try {
    report = read()
  } catch {
    report = { ok: false, message: 'The data file could not be read.', asOf: null, ageHours: null }
  }
  res.status(report.ok ? 200 : 503).json(report)
}

export function dealsStatusRoute(_req: Request, res: Response) {
  // data.json as stored, not buildApiData: that one drops deals outside their hours, so every
  // store would look empty at night.
  send(res, () => dealsFreshness(JSON.parse(readFileSync(DATA_PATH, 'utf-8')).dispensaries))
}

export function pricesStatusRoute(_req: Request, res: Response) {
  send(res, () =>
    pricesFreshness([
      dataAsOf(readDerived<MatchReport>(DISPARITIES_PATH, EMPTY_DISPARITIES_ENVELOPE)),
      dataAsOf(readRegionalPriceFloor()),
    ]),
  )
}
