import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import axios from 'axios'
import { clientTimeoutMs, postScrape, postScrapeDetailed, type Intercepted, type ScrapeRequest } from './scraperClient.js'

vi.mock('axios')
const mockedPost = vi.mocked(axios.post)

const req: ScrapeRequest = {
  url: 'https://dutchie.com/embedded-menu/abc123',
  intercept_pattern: 'dutchie\\.com.*(graphql|api-0)',
  wait_for_pattern: 'dutchie\\.com/graphql',
  tier: 'browser',
  headless: true,
  timeout: 45000,
}

const intercepted: Intercepted[] = [
  { url: 'https://dutchie.com/graphql?operationName=GetSpecialMenuCards', status: 200, data: {} },
]

describe('postScrape', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('returns intercepted[] on a successful scrape', async () => {
    mockedPost.mockResolvedValueOnce({ data: { success: true, intercepted } })
    await expect(postScrape(req)).resolves.toEqual(intercepted)
  })

  it('returns [] when the service reports success:false', async () => {
    mockedPost.mockResolvedValueOnce({ data: { success: false, intercepted: [], error: 'boom' } })
    await expect(postScrape(req)).resolves.toEqual([])
  })

  it('returns [] when the service is unreachable (connection refused)', async () => {
    mockedPost.mockRejectedValueOnce(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))
    await expect(postScrape(req)).resolves.toEqual([])
  })

  it('returns [] on a non-2xx response (axios rejects)', async () => {
    mockedPost.mockRejectedValueOnce(Object.assign(new Error('Request failed with status code 500'), {
      response: { status: 500 },
    }))
    await expect(postScrape(req)).resolves.toEqual([])
  })

  it('returns [] on a request timeout', async () => {
    mockedPost.mockRejectedValueOnce(Object.assign(new Error('timeout of 50000ms exceeded'), { code: 'ECONNABORTED' }))
    await expect(postScrape(req)).resolves.toEqual([])
  })

  it('returns [] when the body is malformed (no intercepted array)', async () => {
    mockedPost.mockResolvedValueOnce({ data: { success: true } })
    await expect(postScrape(req)).resolves.toEqual([])
  })

  it('POSTs to the default localhost:8000/scrape endpoint when SCRAPER_URL is unset', async () => {
    // Empty is falsy → default applies. Stub explicitly so a stray ambient env value can't break it.
    vi.stubEnv('SCRAPER_URL', '')
    mockedPost.mockResolvedValueOnce({ data: { success: true, intercepted } })
    await postScrape(req)
    expect(mockedPost).toHaveBeenCalledWith(
      'http://localhost:8000/scrape',
      req,
      expect.objectContaining({ timeout: expect.any(Number) }),
    )
  })

  it('POSTs to SCRAPER_URL when set', async () => {
    vi.stubEnv('SCRAPER_URL', 'http://scraper.internal:8000/scrape')
    mockedPost.mockResolvedValueOnce({ data: { success: true, intercepted } })
    await postScrape(req)
    expect(mockedPost).toHaveBeenCalledWith(
      'http://scraper.internal:8000/scrape',
      req,
      expect.objectContaining({ timeout: expect.any(Number) }),
    )
  })
})

describe('postScrapeDetailed (ADR-083 success signal)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('ok:true with the intercepted payload on a successful scrape — even when empty', async () => {
    mockedPost.mockResolvedValueOnce({ data: { success: true, intercepted } })
    await expect(postScrapeDetailed(req)).resolves.toEqual({ ok: true, intercepted })

    // an empty capture from a SUCCESSFUL call is still ok:true — that distinction
    // is the whole point (confirmed-empty evidence vs swallowed failure)
    mockedPost.mockResolvedValueOnce({ data: { success: true, intercepted: [] } })
    await expect(postScrapeDetailed(req)).resolves.toEqual({ ok: true, intercepted: [] })
  })

  it('says in the log whether a store\'s numbered pages were read (ADR-126)', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const walk = { templates: 2, narrowed_by: [], pages: 21, products: 2000 }
    mockedPost.mockResolvedValueOnce({ data: { success: true, intercepted, menu_walk: walk } })
    await postScrapeDetailed(req)
    expect(log).toHaveBeenLastCalledWith(expect.stringMatching(/^\[menuWalk\] .*21 pages, 2000 products/))

    mockedPost.mockResolvedValueOnce({
      data: { success: true, intercepted, menu_walk: { ...walk, pages: 0, products: 0, narrowed_by: ['brandId'] } },
    })
    await postScrapeDetailed(req)
    expect(log).toHaveBeenLastCalledWith(expect.stringMatching(/MENU NOT READ.*narrowed by: brandId/))

    mockedPost.mockResolvedValueOnce({ data: { success: true, intercepted } })
    await postScrapeDetailed(req)
    expect(log).toHaveBeenCalledTimes(2) // the deals scrape has no walk and logs nothing
  })

  it('ok:false when the service reports success:false', async () => {
    mockedPost.mockResolvedValueOnce({ data: { success: false, intercepted: [], error: 'boom' } })
    await expect(postScrapeDetailed(req)).resolves.toEqual({ ok: false, intercepted: [] })
  })

  it('ok:false when the service is unreachable / times out / non-2xx', async () => {
    mockedPost.mockRejectedValueOnce(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))
    await expect(postScrapeDetailed(req)).resolves.toEqual({ ok: false, intercepted: [] })

    mockedPost.mockRejectedValueOnce(Object.assign(new Error('timeout of 50000ms exceeded'), { code: 'ECONNABORTED' }))
    await expect(postScrapeDetailed(req)).resolves.toEqual({ ok: false, intercepted: [] })
  })

  it('ok:false when the body is malformed (no intercepted array)', async () => {
    mockedPost.mockResolvedValueOnce({ data: { success: true } })
    await expect(postScrapeDetailed(req)).resolves.toEqual({ ok: false, intercepted: [] })
  })
})

describe('clientTimeoutMs (ADR-089 review patch)', () => {
  it('gives paginate requests a budget that covers nav + a full page walk', () => {
    // A slow-but-successful 45s nav plus a 16-page walk must NOT be aborted
    // client-side — a mid-walk timeout discards a COMPLETED capture and sends the
    // retry loop into full re-scrapes that yield zero products (worse than page-0).
    expect(clientTimeoutMs({ ...req, paginate: { types: ['Flower'], per_page: 100 } })).toBe(180000)
  })

  it('keeps non-paginate requests (the deals scrape) at the original 50s', () => {
    expect(clientTimeoutMs(req)).toBe(50000)
  })

  it('is the timeout actually passed to axios', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockedPost.mockResolvedValueOnce({ data: { success: true, intercepted: [] } })
    const walkReq = { ...req, paginate: { types: ['Flower'] } }
    await postScrapeDetailed(walkReq)
    expect(mockedPost).toHaveBeenCalledWith(
      expect.any(String),
      walkReq,
      expect.objectContaining({ timeout: 180000 }),
    )
    vi.restoreAllMocks()
  })
})
