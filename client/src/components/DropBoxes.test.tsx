import { render, screen, within } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import DropBoxes from './DropBoxes'
import { DEAL_ICON_SRC } from '../utils/dealIconAssets'
import { formatLastUpdated } from '../utils/formatTime'
import type { PriceDropPick } from '../types'

const pick = (over: Partial<PriceDropPick> = {}): PriceDropPick => ({
  dispensaryId: 'a',
  productId: 'p1',
  name: 'Blue Dream',
  category: 'Vaporizers',
  option: '1g',
  currentPrice: 14,
  medianPrice: 50,
  pctVsMedian: -0.72,
  ...over,
})

describe('DropBoxes (ADR-131)', () => {
  it('shows icon, product, size, "Down 72%" and "Now $14, was $50", in that order', () => {
    const { container } = render(<DropBoxes storeName="Green Fields" picks={[pick()]} />)
    const box = container.querySelector('.gma-drop-box') as HTMLElement
    expect(box.firstElementChild).toHaveAttribute('src', DEAL_ICON_SRC.vape)
    expect(box.textContent).toBe('Blue Dream1gDown 72%Now $14, was $50')
    // the percent is the figure with the big style
    expect(container.querySelector('.gma-drop-box__down')?.textContent).toBe('Down 72%')
  })

  it('never says "% off", "best" or "deal"', () => {
    const { container } = render(<DropBoxes storeName="Green Fields" picks={[pick()]} />)
    expect(container.textContent).not.toMatch(/% off|best|deal|save/i)
  })

  it('writes cents only when there are any', () => {
    render(<DropBoxes storeName="G" picks={[pick({ currentPrice: 12.5, medianPrice: 20.05, pctVsMedian: -0.3766 })]} />)
    expect(screen.getByText('Now $12.50, was $20.05')).toBeInTheDocument()
    expect(screen.getByText('Down 38%')).toBeInTheDocument()
  })

  it('says the product type in words to a screen reader, because the box only pictures it', () => {
    render(<DropBoxes storeName="Green Fields" picks={[pick(), pick({ category: 'Edible', name: 'Gummies', option: '' })]} />)
    const list = screen.getByRole('list', { name: 'Price drops at Green Fields' })
    expect(within(list).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual([
      'Vape: Blue Dream, 1g. Down 72 percent. Now $14, was $50.',
      'Edible: Gummies. Down 72 percent. Now $14, was $50.',
    ])
  })

  it('shows no size where there is none', () => {
    const { container } = render(<DropBoxes storeName="G" picks={[pick({ option: '' })]} />)
    expect(container.querySelector('.gma-drop-box__size')).toBeNull()
  })

  it('says what "was" means and how old the prices are', () => {
    const asOf = new Date(Date.now() - 60_000).toISOString()
    const { container } = render(<DropBoxes storeName="G" picks={[pick()]} pricesAsOf={asOf} />)
    expect(container.querySelector('.gma-drop-boxes__note')?.textContent).toBe(
      `“Was” is this store’s own usual price. Prices as of ${formatLastUpdated(asOf)}.`,
    )
  })

  it.each([null, 'not a date', new Date(0).toISOString(), new Date(Date.now() + 86_400_000).toISOString()])(
    'leaves out a date that is missing or wrong (%s)',
    (asOf) => {
      const { container } = render(<DropBoxes storeName="G" picks={[pick()]} pricesAsOf={asOf} />)
      expect(container.querySelector('.gma-drop-boxes__note')?.textContent).toBe('“Was” is this store’s own usual price.')
    },
  )

  it('renders nothing at all without picks', () => {
    const { container } = render(<DropBoxes storeName="G" picks={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})
