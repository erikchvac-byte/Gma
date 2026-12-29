import type { Request, Response } from 'express'
import { buildApiData } from '../utils/buildApiData.js'
import { areHoursCurrent } from '../utils/shortCards.js'
import { clockText } from '../../client/src/utils/openHours.js'
import { hoursText, openingHoursJsonLd } from '../utils/storeHours.js'
import { loadStoreDirectory, type DirectoryStore, type StoreDirectory } from '../utils/storeDirectory.js'
import {
  closestStores,
  countyPath,
  countySlug,
  loadTowns,
  mayBeCloserInKingCounty,
  storesIn,
  type Town,
} from '../utils/countyStores.js'
import type { Meta } from '../../client/src/types/index.js'
import { extraGasText, extraMilesText } from '../../client/src/utils/extraTrip.js'
import { currentGasPrice } from '../../client/src/utils/gasCost.js'
import { BASE_URL, escapeAttr, escapeHtml, formatUsd, page, type JsonLd } from '../utils/ssrPage.js'
import { AGE_NOTICE } from '../utils/renderShellBody.js'
import { readRegions } from './compareRoute.js'

// /stores/<county>: every legal store in one county, and the closest one to each town (ADR-139). It
// answers "is there a legal store near <town>?" with the checked store list (ADR-136). It uses the
// words people type (weed, dispensary) and no company's name but the stores' own.
//
// HONESTY: only facts from storeDirectory.json. Hours come from the store's own page and disappear 90
// days after they were checked; the rest says "hours not checked". Miles and gas are estimates and say so;
// without a current gas price there is no gas (ADR-145).

function joinNames(names: string[]): string {
  if (names.length < 2) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

function longDate(day: string): string {
  const date = new Date(`${day}T12:00:00Z`)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

const isWebAddress = (url: string | undefined): url is string =>
  url !== undefined && /^https?:\/\//.test(url)

const byName = (a: DirectoryStore, b: DirectoryStore) => a.name.localeCompare(b.name)

function countLede(county: string, stores: DirectoryStore[], checked: string): string {
  const tribal = stores.filter((s) => s.tribe !== undefined).length
  const towns = new Map<string, number>()
  for (const s of stores) towns.set(s.city, (towns.get(s.city) ?? 0) + 1)
  const most = [...towns].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
  const kinds =
    tribal === 0
      ? 'all with a state license'
      : `${stores.length - tribal} with a state license and ${tribal} run by ${tribal === 1 ? 'a tribe' : 'tribes'}`
  return (
    `${county} County has ${plural(stores.length, 'legal weed store')} (dispensaries), ${kinds}. ` +
    `${most[0]} has the most, ${most[1]}.${checked ? ` The list was checked on ${checked}.` : ''}`
  )
}

// The car the county pages count with, said on the page every time (ADR-145): a page can't ask what the
// reader drives. 25 lies between the typical car (28) and SUV (22) of carTypes.ts.
const COUNTY_PAGE_MPG = 25

function townLine(town: Town, stores: DirectoryStore[], gasPrice: number | null): { html: string; king: boolean } {
  const [closest, next] = closestStores(town, stores, 2)
  const king = mayBeCloserInKingCounty(town, closest.miles)
  const farther = extraMilesText(next.miles, closest.miles)
  const gas = gasPrice === null ? null : extraGasText(next.miles, closest.miles, gasPrice, COUNTY_PAGE_MPG)
  const extra =
    farther === null
      ? 'about as far'
      : `${farther}${gas === null ? '' : `, about ${gas} more in gas at ${COUNTY_PAGE_MPG} MPG`}`
  return {
    king,
    html:
      `        <li><strong>${escapeHtml(town.name)}${king ? '*' : ''}:</strong> ${escapeHtml(closest.store.name)}, ` +
      `${escapeHtml(closest.store.address)}, ${escapeHtml(closest.store.city)}, about ${closest.miles.toFixed(1)} miles. ` +
      `The next closest is ${escapeHtml(next.store.name)}, ${escapeHtml(next.store.city)}: ${extra}.</li>`,
  }
}

function storeLine(store: DirectoryStore, showHours: boolean, hasPage: boolean): string {
  const facts = [
    `${store.address}, ${store.city}, WA ${store.zip}`,
    store.status === 'unclear'
      ? 'may have closed, check first'
      : showHours && store.hours !== null
        ? `open ${hoursText(store.hours)}`
        : 'hours not checked',
    store.tribe !== undefined ? `run by the ${store.tribe}` : '',
    store.payment !== undefined ? `payment: ${store.payment.toLowerCase().replace(/\batms?\b/g, (m) => m.replace('atm', 'ATM'))}` : '',
    store.parking?.toLowerCase() ?? '',
    store.wheelchairAccess === true ? 'wheelchair accessible' : '',
    store.phone ?? '',
  ].filter((fact) => fact !== '')
  const links = [
    hasPage ? `<a href="/store/${escapeAttr(store.id)}">Today's deals</a>` : '',
    isWebAddress(store.website)
      ? `<a href="${escapeAttr(store.website)}" rel="nofollow noopener" target="_blank">Store's website</a>`
      : '',
  ].filter((link) => link !== '')
  return (
    `        <li><strong>${escapeHtml(store.name)}</strong>: ${escapeHtml(facts.join('; '))}.` +
    `${links.length > 0 ? ` ${links.join(', ')}` : ''}</li>`
  )
}

function questions(county: string, stores: DirectoryStore[], showHours: boolean): { q: string; a: string }[] {
  const out: { q: string; a: string }[] = []
  const known = showHours ? stores.filter((s) => s.hours !== null && s.status === 'listed') : []
  if (known.length > 0) {
    const closing = (s: DirectoryStore) => s.hours!.fri[1]
    const latest = known.map(closing).sort().at(-1)!
    const names = known.filter((s) => closing(s) === latest).sort(byName).map((s) => s.name)
    const unknown = stores.length - known.length
    out.push({
      q: `Which dispensary in ${county} County is open the latest?`,
      a:
        `On a Friday, ${joinNames(names)} ${names.length === 1 ? 'closes' : 'close'} at ${clockText(latest)}, ` +
        `the latest on this list.${unknown > 0 ? ` The hours of ${plural(unknown, 'other store')} are not known.` : ''}`,
    })
  }
  const tribal = stores.filter((s) => s.tribe !== undefined).sort(byName)
  if (tribal.length > 0) {
    out.push({
      q: `Are there tribal cannabis stores in ${county} County?`,
      a: `Yes. ${joinNames(tribal.map((s) => `${s.name} (${s.tribe}, ${s.city})`))}. They are legal stores under an agreement between the tribe and the state.`,
    })
  }
  out.push({
    q: `How old do you have to be to buy weed in ${county} County?`,
    a: 'You have to be 21 or older and show a valid photo ID, everywhere in Washington. Registered medical patients have rules of their own.',
  })
  return out
}

export function renderCountyHtml(
  county: string,
  directory: StoreDirectory,
  towns: Town[],
  options: { now: Date; storePages?: ReadonlySet<string>; areas?: { slug: string; label: string }[]; gas?: Meta },
): string {
  const { now, storePages = new Set<string>(), areas = [], gas } = options
  const gasPrice = gas === undefined ? null : currentGasPrice(gas, now)
  const stores = storesIn(directory, county)
  const showHours = areHoursCurrent(directory, now)
  const checked = longDate(directory.checkedOn)
  const canonical = `${BASE_URL}${countyPath(county)}`
  const heading = `Legal weed stores in ${county} County, Washington`
  const description =
    `Every legal cannabis dispensary in ${county} County, WA, with address, phone and hours, and the ` +
    `closest one to each town. Gmas List is an independent information service, not a cannabis seller.`

  const lines = towns
    .filter((t) => t.county === county)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => townLine(t, directory.stores, gasPrice))
  const week = longDate(gas?.gasPriceWeekOf ?? '')
  const gasNote =
    gasPrice === null
      ? ''
      : `
      <p>Gas is for the extra miles, there and back, in a car that gets ${COUNTY_PAGE_MPG} MPG, at ${formatUsd(gasPrice)} a gallon: Washington's average price of regular gas${week === '' ? '' : ` in the week of ${week}`}, from the U.S. Energy Information Administration. Your own car changes it: pick it on the <a href="/">deal and store list</a>.</p>`
  const kingNote = lines.some((l) => l.king)
    ? `
      <p>* This list has no stores in King County. For the towns with a star, one there can be closer.</p>`
    : ''
  const borderNote =
    county === 'Whatcom'
      ? `
      <p>Point Roberts has no store on this list. Every road out of it goes through Canada, and taking cannabis across the border is illegal in both directions.</p>`
      : ''

  const cities = [...new Set(stores.map((s) => s.city))].sort((a, b) => a.localeCompare(b))
  const lists = cities
    .map((city) => {
      const items = stores.filter((s) => s.city === city).sort(byName)
      return `      <h3>${escapeHtml(city)}</h3>
      <ul>
${items.map((s) => storeLine(s, showHours, storePages.has(s.id))).join('\n')}
      </ul>`
    })
    .join('\n')

  const faq = questions(county, stores, showHours)
  const others = directory.counties
    .filter((c) => c !== county)
    .map((c) => `<a href="${countyPath(c)}">${escapeHtml(c)} County</a>`)
  const areaLinks = areas.map(
    (a) => `<a href="/compare/${escapeAttr(a.slug)}">prices in the ${escapeHtml(a.label)} area</a>`,
  )

  const bodyHtml = `      <h1>${escapeHtml(heading)}</h1>
      <p class="lede">${escapeHtml(countLede(county, stores, checked))}</p>

      <h2>The closest legal store to each town</h2>
      <ul>
${lines.map((l) => l.html).join('\n')}
      </ul>${kingNote}${borderNote}
      <p>Miles are estimates from the middle of the town: the straight line times 1.3, over the bridges and not by ferry. For the miles from your own ZIP code, and today's deals, use the <a href="/">deal and store list</a>.</p>${gasNote}

      <h2>Every legal store in ${escapeHtml(county)} County</h2>
${lists}

      <h2>Common questions</h2>
${faq.map(({ q, a }) => `      <h3>${escapeHtml(q)}</h3>\n      <p>${escapeHtml(a)}</p>`).join('\n')}

      <h2>More</h2>
      <p>Stores in ${joinNames(others)}.${areaLinks.length > 0 ? ` Compare ${joinNames(areaLinks)}.` : ''}</p>
      <p>${escapeHtml(AGE_NOTICE)}</p>
      <p class="accounting">Licensed stores come from the state's list, hours only from each store's own page. Call before a long drive, above all on a holiday.</p>`

  const jsonLd: JsonLd[] = [
    {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      '@id': `${canonical}#stores`,
      url: canonical,
      name: heading,
      numberOfItems: stores.length,
      itemListElement: [...stores].sort((a, b) => a.city.localeCompare(b.city) || byName(a, b)).map((s, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        item: {
          '@type': 'LocalBusiness',
          name: s.name,
          address: {
            '@type': 'PostalAddress',
            streetAddress: s.address,
            addressLocality: s.city,
            addressRegion: 'WA',
            postalCode: s.zip,
            addressCountry: 'US',
          },
          geo: { '@type': 'GeoCoordinates', latitude: s.position.lat, longitude: s.position.lng },
          ...(s.phone !== undefined && { telephone: s.phone }),
          ...(isWebAddress(s.website) && { sameAs: [s.website] }),
          ...(showHours && s.hours !== null && s.status === 'listed' && {
            openingHoursSpecification: openingHoursJsonLd(s.hours),
          }),
        },
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faq.map(({ q, a }) => ({
        '@type': 'Question',
        name: q,
        acceptedAnswer: { '@type': 'Answer', text: a },
      })),
    },
  ]

  return page({
    title: `Weed dispensaries in ${county} County, WA: every legal store | Gmas List`,
    description,
    canonical,
    jsonLd,
    bodyHtml,
  })
}

// GET /stores/:county
export function countyRoute(req: Request, res: Response) {
  const slug = String(req.params.county ?? '').toLowerCase()
  let directory: StoreDirectory
  let towns: Town[]
  try {
    directory = loadStoreDirectory()
    towns = loadTowns()
  } catch (err) {
    console.error('[countyRoute]', err)
    res.status(500).type('html').send('<!doctype html><meta charset="utf-8"><title>Gmas List</title><p>Temporarily unavailable.</p>')
    return
  }
  const county = directory.counties.find((c) => countySlug(c) === slug)
  if (county === undefined) {
    const links = directory.counties
      .map((c) => `<li><a href="${countyPath(c)}">${escapeHtml(c)} County</a></li>`)
      .join('')
    res
      .status(404)
      .set('Cache-Control', 'public, max-age=60')
      .type('html')
      .send(
        page({
          title: 'County not found | Gmas List',
          description: 'This store list was not found.',
          canonical: `${BASE_URL}/`,
          jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage', name: 'County not found' },
          bodyHtml: `      <h1>County not found</h1>\n      <p>These store lists exist:</p>\n      <ul>${links}</ul>`,
        }),
      )
    return
  }

  // links to pages that exist; without them the page still answers its question
  let storePages: ReadonlySet<string> = new Set()
  let areas: { slug: string; label: string }[] = []
  let gas: Meta | undefined
  try {
    const data = buildApiData()
    gas = data.meta
    storePages = new Set(data.dispensaries.map((d) => d.id))
    const countyOf = new Map(directory.stores.map((s) => [s.id, s.county]))
    areas = readRegions().regions.filter((r) => r.memberDispensaryIds.some((id) => countyOf.get(id) === county))
  } catch (err) {
    console.error('[countyRoute] links left out:', err)
  }
  res.set('Cache-Control', 'public, max-age=3600')
  res.type('html').send(renderCountyHtml(county, directory, towns, { now: new Date(), storePages, areas, gas }))
}
