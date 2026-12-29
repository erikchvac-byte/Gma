import type { Request, Response } from 'express'

// IndexNow (indexnow.org, ADR-146): the site tells Bing which addresses changed, and Bing passes that
// on to the other search engines that take part. This key only proves that the message comes from
// whoever runs the site: it must stand in /<key>.txt on the site, for everyone to read. It is not a
// secret and opens nothing. To change it, change it here; the file and the script both follow.
export const INDEXNOW_KEY = '9fb0cd3011ef1493125ade4619dbb883'
export const INDEXNOW_KEY_PATH = `/${INDEXNOW_KEY}.txt`

export function indexNowKeyRoute(_req: Request, res: Response) {
  res.type('text/plain').send(INDEXNOW_KEY)
}
