import { describe, expect, it } from 'vitest'

import { H1_MAX, HEADING_MAX, imagesIn, pageWarnings } from '@/fields/searchCheck'

/** The Search check's page warnings: the main heading (H1), long headings and alt text. */

const IMG = 'aaaaaaaaaaaaaaaaaaaaaaaa'
const IMG2 = 'bbbbbbbbbbbbbbbbbbbbbbbb'
const ROW = 'cccccccccccccccccccccccc'
const none = { type: 'none' }
const heroText = (tag: string, text: string) => ({
  type: 'highImpact',
  richText: { root: { children: [{ type: 'heading', tag, children: [{ text }] }] } },
})
const page = (args: Parameters<typeof pageWarnings>[0]) => pageWarnings({ checkH1: true, ...args })

describe('the main heading (H1)', () => {
  it('is fine with the hero off and a hero block first', () => {
    expect(page({ hero: none, layout: [{ blockType: 'heroNetwork', headline: 'Short' }, { blockType: 'content' }] })).toEqual([])
  })

  it('is missing when the first block shown cannot carry it', () => {
    expect(page({ hero: none, layout: [{ blockType: 'content' }] })[0]).toMatch(/^No main heading \(H1\)/)
    // A hidden hero block does not count: the website skips it.
    expect(page({ hero: none, layout: [{ blockType: 'heroCustom', hidden: true }, { blockType: 'content' }] })[0]).toMatch(/^No main heading/)
    expect(page({ hero: none, layout: [{ blockType: 'contactForm' }] })).toEqual([])
    expect(page({ hero: none, layout: [{ blockType: 'content', documentStyle: 'legal' }] })).toEqual([])
  })

  it('names a hero block that is not first, or sits under a page hero', () => {
    const later = page({ hero: none, layout: [{ blockType: 'heroCustom' }, { blockType: 'statHero' }], labelOf: () => 'Hero' })
    expect(later).toEqual(['Hero (block 2) is not the first block, so it shows a smaller heading (H2), not the main one.'])
    const under = page({ hero: heroText('h1', 'Hello'), layout: [{ blockType: 'heroCustom' }] })
    expect(under).toEqual(['The page hero is on, so heroCustom (block 1) shows a smaller heading (H2). Set the hero to None to let the block lead.'])
  })

  it('counts the company record hero, which always shows an H1, and flags a second H1', () => {
    expect(page({ hero: none, layout: [{ blockType: 'companyRecordHero' }, { blockType: 'content' }] })).toEqual([])
    expect(page({ hero: none, layout: [{ blockType: 'content' }, { blockType: 'companyRecordHero' }] })).toEqual([])
    expect(page({ hero: none, layout: [{ blockType: 'heroCustom' }, { blockType: 'companyRecordHero' }] })).toEqual([
      '2 main headings (H1): a page should have one. companyRecordHero (block 2) always shows one.',
    ])
    expect(page({ hero: heroText('h1', 'Hi'), layout: [{ blockType: 'companyRecordHero' }] })[0]).toMatch(/^2 main headings/)
  })

  it('needs a Heading 1 in a page hero that is on', () => {
    expect(page({ hero: heroText('h2', 'Hello'), layout: [] })[0]).toMatch(/the page hero has no Heading 1/)
    // Low Impact left empty draws nothing, so the blocks decide.
    expect(page({ hero: { type: 'lowImpact', richText: { root: { children: [] } } }, layout: [{ blockType: 'heroCustom' }] })).toEqual([])
  })

  it('is left to other entries, which take it from their own template', () => {
    expect(pageWarnings({ hero: none, layout: [{ blockType: 'content' }] })).toEqual([])
  })
})

describe('long headings', () => {
  it('holds the H1 to a tighter limit than other headings', () => {
    const h1 = 'x'.repeat(H1_MAX + 1)
    expect(page({ hero: none, layout: [{ blockType: 'heroCustom', headline: h1 }] })).toEqual([
      `Long main heading (H1) in heroCustom (block 1), ${H1_MAX + 1} characters: aim for ${H1_MAX} or fewer.`,
    ])
    expect(page({ hero: heroText('h1', h1), layout: [] })).toEqual([`Long main heading (H1), ${H1_MAX + 1} characters: aim for ${H1_MAX} or fewer.`])
    const layout = [{ blockType: 'heroCustom' }, { blockType: 'benefits', heading: h1 }, { blockType: 'faq', heading: 'y'.repeat(HEADING_MAX + 1) }]
    expect(page({ hero: none, layout })).toEqual([`Long heading in faq (block 3), ${HEADING_MAX + 1} characters: aim for ${HEADING_MAX} or fewer.`])
  })
})

describe('alt text', () => {
  const images = { [IMG]: { alt: '', filename: 'team.jpg' }, [IMG2]: { alt: 'The team', filename: 'office.jpg' } }

  it('names the images with none, once each, skipping ids that are not images', () => {
    const layout = [
      { blockType: 'heroCustom', id: ROW, image: IMG, logo: IMG2, page: ROW },
      { blockType: 'gallery', items: [{ id: ROW, photo: IMG }] },
    ]
    expect(page({ hero: none, layout, images })).toEqual([
      "1 image has no alt text: team.jpg. Add it in Media, or in the block's alt text field.",
    ])
  })

  it("accepts the block's own alt text, and skips hidden blocks", () => {
    expect(page({ hero: none, layout: [{ blockType: 'heroCustom', image: IMG, imageAlt: 'Our team' }], images })).toEqual([])
    expect(page({ hero: none, layout: [{ blockType: 'heroCustom' }, { blockType: 'gallery', hidden: true, image: IMG }], images })).toEqual([])
  })

  it('finds the ids anywhere, but never a row id', () => {
    expect(imagesIn({ id: ROW, a: [{ b: { image: IMG, imageAlt: 'x' } }] })).toEqual([{ id: IMG, described: true }])
  })
})

describe('a new page', () => {
  it('does not throw when the form sends an empty block list as its row count', () => {
    expect(() => pageWarnings({ hero: { type: 'lowImpact' }, layout: 0 as any, checkH1: true })).not.toThrow()
    expect(pageWarnings({ hero: { type: 'none' }, layout: 0 as any, checkH1: true })[0]).toMatch(/^No main heading/)
    expect(() => pageWarnings({ hero: 0 as any, layout: undefined, checkH1: true })).not.toThrow()
  })
})
