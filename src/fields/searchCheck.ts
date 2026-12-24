import type { UIField } from 'payload'

/**
 * The Search check panel (fields/SearchCheckPanel.tsx): what search engines will
 * see of this entry, and what is worth fixing on the page itself, as warnings
 * that never stop a save or a publish. The integrations SEO check
 * (collections/integrations/admin/SeoCheck.tsx) shows the SEO warnings.
 */

const filled = (v: unknown) => typeof v === 'string' && v.trim().length > 0

export const searchWarnings = (
  values: { title?: unknown; description?: unknown; noIndex?: unknown },
  check: { title?: boolean; description?: boolean } = { title: true, description: true },
): string[] => [
  ...(values.noIndex === true ? ['Hidden from search engines: not listed in the sitemap.'] : []),
  ...(check.description && !filled(values.description)
    ? ["No meta description: search engines show the site's default one."]
    : []),
  ...(check.title && !filled(values.title) ? ['SEO title is empty: the page title is used.'] : []),
]

/**
 * The blocks that can carry a page's H1, as the website's PageView decides
 * (neuroncx-website src/components/PageView/index.tsx): with the page hero
 * off, the first block shown carries it when it is one of these, a contact
 * form, a comparison table or a legal document. A hero block anywhere else
 * renders an H2. Keep both lists in step.
 */
export const PAGE_HERO_BLOCKS = [
  'agenticHero',
  'conversationHero',
  'heroCustom',
  'heroHarness',
  'heroNetwork',
  'heroRightPlacement',
  'heroStack',
  'statHero',
  'integrationsLanding',
]
const FIRST_BLOCK_H1 = ['contactForm', 'comparisonTable']
/** Blocks PageView leaves alone, which render an H1 wherever they sit. */
const ALWAYS_H1 = ['companyRecordHero']

/** Over these, a heading is flagged as long. */
export const H1_MAX = 70
export const HEADING_MAX = 100

type RichNode = { type?: string; tag?: string; text?: string; children?: RichNode[] }
type LayoutBlock = Record<string, unknown> & { blockType?: string; hidden?: boolean | null }
export type ImageInfo = { alt?: string | null; filename?: string | null }

const nodesOf = (rt: unknown): RichNode[] => {
  const children = (rt as { root?: { children?: unknown } } | null)?.root?.children
  return Array.isArray(children) ? (children as RichNode[]) : []
}
const textOf = (n: RichNode): string => (typeof n.text === 'string' ? n.text : (n.children ?? []).map(textOf).join(''))
const h1sOf = (rt: unknown): string[] => {
  const out: string[] = []
  const walk = (nodes: RichNode[]) =>
    nodes.forEach((n) => (n.type === 'heading' && n.tag === 'h1' ? out.push(textOf(n).trim()) : walk(n.children ?? [])))
  walk(nodesOf(rt))
  return out
}

/** Whether the page hero draws anything, as PageView decides: None, or Low Impact left empty, draws nothing. */
const heroShown = (hero: PageCheck['hero']): boolean =>
  !!hero &&
  hero.type !== 'none' &&
  !(hero.type === 'lowImpact' && !nodesOf(hero.richText).some((n) => textOf(n).trim() !== ''))

const MEDIA_ID = /^[a-f0-9]{24}$/

/**
 * Every id an image could be, with whether the object holding it has its own
 * alt text beside it (imageAlt, heroMediaAlt and so on), which the website
 * uses in place of the picture's. Ids that are not media drop out when the
 * panel looks them up.
 */
export const imagesIn = (value: unknown): { id: string; described: boolean }[] => {
  const out: { id: string; described: boolean }[] = []
  const walk = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(walk)
    if (!v || typeof v !== 'object') return
    const obj = v as Record<string, unknown>
    const described = Object.entries(obj).some(([k, s]) => /alt$/i.test(k) && filled(s))
    for (const [k, s] of Object.entries(obj)) {
      if (k === 'id') continue
      if (typeof s === 'string' && MEDIA_ID.test(s)) out.push({ id: s, described })
      else walk(s)
    }
  }
  walk(value)
  return out
}

export type PageCheck = {
  hero?: { type?: string | null; richText?: unknown } | null
  /** A list of blocks; the admin form sends a number (the row count) for an empty one. */
  layout?: LayoutBlock[] | number | null
  /** Pages only: other entries take their H1 from their own template. */
  checkH1?: boolean
  /** The images placed, by id, as found in Media. An id not here is not an image. */
  images?: Record<string, ImageInfo>
  /** The block's name as editors see it. */
  labelOf?: (blockType: string) => string
}

/**
 * What is worth fixing on the page itself: its main heading (H1), headings
 * that run long, and images with no alt text. Hidden blocks are skipped, as
 * the website skips them.
 */
export const pageWarnings = ({
  hero: heroValue,
  layout: layoutValue,
  checkH1,
  images = {},
  labelOf = (t) => t,
}: PageCheck): string[] => {
  // The admin form hands over an empty blocks field as its row count (0),
  // not a list, so a new page has layout 0: anything else counts as no blocks.
  const layout: LayoutBlock[] = Array.isArray(layoutValue) ? layoutValue : []
  const hero = heroValue && typeof heroValue === 'object' ? heroValue : null
  const out: string[] = []
  const shown = layout.map((b, i) => ({ b, n: i + 1 })).filter(({ b }) => b && !b.hidden)
  const name = ({ b, n }: { b: LayoutBlock; n: number }) => `${labelOf(String(b.blockType))} (block ${n})`
  const names = (list: { b: LayoutBlock; n: number }[]) => list.map(name).join(', ')
  const isHero = ({ b }: { b: LayoutBlock }) => PAGE_HERO_BLOCKS.includes(String(b.blockType))
  const heroOn = heroShown(hero)

  // The blocks that render an H1, and how many H1s the page has in all.
  const leads = new Set<{ b: LayoutBlock; n: number }>()
  if (checkH1) {
    const always = shown.filter(({ b }) => ALWAYS_H1.includes(String(b.blockType)))
    always.forEach((s) => leads.add(s))
    const heroH1s = heroOn ? h1sOf(hero?.richText) : []
    if (heroOn) {
      if (!heroH1s.length && !always.length)
        out.push('No main heading (H1): the page hero has no Heading 1. Set its headline to Heading 1.')
      else if (heroH1s[0] && heroH1s[0].length > H1_MAX)
        out.push(`Long main heading (H1), ${heroH1s[0].length} characters: aim for ${H1_MAX} or fewer.`)
      const heroes = shown.filter(isHero)
      if (heroes.length)
        out.push(`The page hero is on, so ${names(heroes)} shows a smaller heading (H2). Set the hero to None to let the block lead.`)
    } else {
      const first = shown[0]
      const type = String(first?.b.blockType ?? '')
      if (first && (isHero(first) || FIRST_BLOCK_H1.includes(type) || (type === 'content' && first.b.documentStyle === 'legal')))
        leads.add(first)
      else if (!always.length)
        out.push('No main heading (H1): the page hero is None or empty, so the first block needs to be a hero block, a contact form or a comparison table.')
      const later = shown.slice(1).filter(isHero)
      if (later.length) out.push(`${names(later)} is not the first block, so it shows a smaller heading (H2), not the main one.`)
    }
    const count = heroH1s.length + leads.size
    if (count > 1) out.push(`${count} main headings (H1): a page should have one. ${always.length ? `${names(always)} always shows one.` : 'The page hero has more than one Heading 1.'}`)
  }

  for (const s of shown) {
    const heading = [s.b.headline, s.b.heading].find(filled) as string | undefined
    if (!heading) continue
    const max = leads.has(s) ? H1_MAX : HEADING_MAX
    if (heading.trim().length > max)
      out.push(`Long ${leads.has(s) ? 'main heading (H1)' : 'heading'} in ${name(s)}, ${heading.trim().length} characters: aim for ${max} or fewer.`)
  }

  const placed = [...(heroOn ? imagesIn(hero) : []), ...imagesIn(shown.map((s) => s.b))]
  const bare = new Map<string, string>()
  for (const { id, described } of placed) {
    const media = images[id]
    if (media && !described && !filled(media.alt)) bare.set(id, media.filename || 'an image')
  }
  if (bare.size)
    out.push(
      `${bare.size === 1 ? '1 image has' : `${bare.size} images have`} no alt text: ${[...bare.values()].join(', ')}. Add it in Media, or in the block's alt text field.`,
    )

  return out
}

/** The panel, in the sidebar of an entry with an SEO tab and a page of its own. */
export const searchCheckField = (): UIField => ({
  name: 'searchCheck',
  type: 'ui',
  admin: {
    position: 'sidebar',
    components: { Field: '@/fields/SearchCheckPanel#SearchCheck' },
  },
})
