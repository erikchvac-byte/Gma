// The light "Daylight" look of the app (ADR-042) for the server-rendered text pages (ADR-144): /store,
// /stores, /compare, /price-index and /about. These pages don't load the app's stylesheet, so the values
// they use stand here, under the names of client/src/styles/tokens.css. pageStyle.test.ts fails when one
// of them no longer matches the app.
export const LIGHT_TOKENS = {
  '--bg': '#f7f6f3',
  '--surface': '#ffffff',
  '--tw-border': '#e4e1d9',
  '--tw-border-strong': '#d6d2c8',
  '--tw-text': '#1a1a1f',
  '--tw-text-muted': '#5c5a55',
  '--accent': '#18794e',
  '--accent-hover': '#15663f',
  '--font-sans': "'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', sans-serif",
  '--font-head': "'Space Grotesk', system-ui, -apple-system, 'Segoe UI', sans-serif",
} as const

// The app's letters, loaded without holding up the page (ADR-081). `swap`, not the app's `optional`: with
// `optional` a page whose letters came a moment late kept the plain ones until the next page, so some
// pages looked different from others.
export const FONT_CSS_URL =
  'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@600;700&family=Plus+Jakarta+Sans:wght@400;500;700&display=swap'

const tokenLines = Object.entries(LIGHT_TOKENS)
  .map(([name, value]) => `        ${name}: ${value};`)
  .join('\n')

const BASE_CSS = `:root {
${tokenLines}
        color-scheme: light;
      }
      body {
        margin: 0;
        background: var(--bg);
        color: var(--tw-text);
        font-family: var(--font-sans);
        line-height: 1.6;
        -webkit-font-smoothing: antialiased;
        -webkit-text-size-adjust: 100%;
        text-size-adjust: 100%;
      }
      main { max-width: 760px; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
      h1, h2, h3 { font-family: var(--font-head); letter-spacing: -0.02em; line-height: 1.3; }
      h1 { font-size: 1.6rem; font-weight: 700; }
      h2 { font-size: 1.2rem; font-weight: 600; margin-top: 2.25rem; }
      h3 { font-size: 1rem; font-weight: 600; margin-top: 1.75rem; }
      a { color: var(--accent); }
      a:hover { color: var(--accent-hover); }
      a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
      .lede { border-left: 3px solid var(--accent); padding-left: 1rem; }`

// Everything in <head> that makes the look. `extraCss` holds what only one page needs.
export function pageStyleTags(extraCss = ''): string {
  return `<meta name="theme-color" content="${LIGHT_TOKENS['--bg']}" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link rel="preload" as="style" href="${FONT_CSS_URL}" />
    <link rel="stylesheet" href="${FONT_CSS_URL}" media="print" onload="this.media='all'" />
    <style>
      ${BASE_CSS}${extraCss === '' ? '' : `\n      ${extraCss}`}
    </style>`
}
