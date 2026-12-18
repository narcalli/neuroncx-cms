import { describe, expect, it } from 'vitest'

import { buttons } from '@/blocks/HeroHarness/config'
import { HeroNetwork, validateHighlight } from '@/blocks/HeroNetwork/config'
import { PAGE_LAYOUT_BLOCKS } from '@/blocks/pageLayoutBlocks'
import { buildHubs } from '@/collections/Hubs'
import { Pages } from '@/collections/Pages'
import { Sectors } from '@/collections/Sectors'
import { ALL_LAYOUT_BLOCK_SLUGS, HERO_BLOCKS, HUB_LAYOUT_BLOCK_SLUGS, LAYOUT_HERO_BLOCKS, NEVER_IN_LAYOUT } from '@/content/sections/siteBlocks'

/** Hero (network): the dark home page hero. Its fields, limits and where it is offered. */

type Doc = Record<string, any>
const tabs = (HeroNetwork.fields[0] as any).tabs as { label: string; fields: any[] }[]
const flatten = (fields: any[]): Doc =>
  Object.assign(
    {},
    ...fields.map((f) => (f.type === 'row' || f.type === 'collapsible' ? flatten(f.fields) : f.name ? { [f.name]: f } : {})),
  )
const tab = (label: string) => flatten(tabs.find((t) => t.label === label)!.fields)
const all: Doc = Object.assign({}, ...tabs.map((t) => flatten(t.fields)))

/** Every field with a name, nested ones included, with where it sits. */
const named = (fields: any[], at = ''): { path: string; field: Doc }[] =>
  fields.flatMap((f) => {
    if (f.type === 'tabs') return f.tabs.flatMap((t: Doc) => named(t.fields, at))
    if (f.type === 'row' || f.type === 'collapsible') return named(f.fields, at)
    const path = at ? `${at}.${f.name}` : f.name
    return [{ path, field: f }, ...(f.fields ? named(f.fields, path) : [])]
  })

/** The block types a layout field offers, whether it lists the blocks or refers to them. */
const offered = (fields: any[]): string[] => {
  const layout = named(fields).find((f) => f.path.endsWith('layout') && f.field.type === 'blocks')!.field
  return layout.blockReferences ?? layout.blocks.map((b: Doc) => b.slug)
}

// The parts of Payload's validate options the built-in checks read.
const req = { payload: { config: {} }, t: (key: string) => key }
const check = (value: string | null | undefined, headline: string) =>
  validateHighlight(value, { type: 'text', maxLength: 30, siblingData: { headline }, req } as never)

describe('the block', () => {
  it('is Hero (network), on Pages only, with the minimal Appearance panel', () => {
    expect(HeroNetwork.slug).toBe('heroNetwork')
    expect(HeroNetwork.interfaceName).toBe('HeroNetworkBlock')
    expect(HeroNetwork.labels).toEqual({ singular: 'Hero (network)', plural: 'Heroes (network)' })
    const wrapped = PAGE_LAYOUT_BLOCKS.find((b) => b.slug === 'heroNetwork')!
    expect(named(wrapped.fields).map((f) => f.path)).toEqual(expect.arrayContaining(['hidden', 'htmlId']))
    expect(named(wrapped.fields).map((f) => f.path)).not.toContain('spacingTop')
    expect(offered(Pages.fields)).toContain('heroNetwork')
    expect(NEVER_IN_LAYOUT).toContain('heroNetwork')
    expect(HERO_BLOCKS).toContain('heroNetwork')
    expect(LAYOUT_HERO_BLOCKS).not.toContain('heroNetwork')
    expect(ALL_LAYOUT_BLOCK_SLUGS).not.toContain('heroNetwork')
    expect(HUB_LAYOUT_BLOCK_SLUGS).not.toContain('heroNetwork')
    expect(offered(buildHubs().fields)).not.toContain('heroNetwork')
    expect(offered(Sectors.fields)).not.toContain('heroNetwork')
  })

  it('has Text, Style and Behaviour tabs with these fields', () => {
    expect(tabs.map((t) => t.label)).toEqual(['Text', 'Style', 'Behaviour'])
    expect(Object.keys(tab('Text'))).toEqual(['eyebrow', 'headline', 'highlight', 'intro', 'buttons'])
    expect(Object.keys(tab('Style'))).toEqual(['headingSize', 'introMaxWidth'])
    expect(Object.keys(tab('Behaviour'))).toEqual(['motion', 'speed', 'autoPointer'])
  })

  it('keeps the limits', () => {
    expect(all.eyebrow).toMatchObject({ type: 'text', maxLength: 40 })
    expect(all.eyebrow.required).toBeFalsy()
    expect(all.headline).toMatchObject({ type: 'text', required: true, maxLength: 90 })
    expect(all.highlight).toMatchObject({ type: 'text', maxLength: 30 })
    expect(all.intro).toMatchObject({ type: 'textarea', required: true, maxLength: 420 })
    expect(all.headingSize).toMatchObject({ type: 'number', min: 32, max: 64, defaultValue: 60 })
    expect(all.introMaxWidth).toMatchObject({ type: 'number', min: 560, max: 900, defaultValue: 820 })
    expect(all.autoPointer).toMatchObject({ type: 'checkbox', label: 'Automatic pointer', defaultValue: true })
    expect(all.speed.options.map((o: Doc) => o.value)).toEqual(['slower', 'normal', 'faster'])
  })

  it('uses the Hero (harness loop) buttons field itself, not a copy', () => {
    expect(all.buttons).toBe(buttons)
    expect(all.buttons.maxRows).toBe(2)
  })

  it('keeps the eyebrow plain text', async () => {
    const opts = { type: 'text', maxLength: 40, req } as never
    expect(await all.eyebrow.validate('Enterprise AI', opts)).toBe(true)
    expect(await all.eyebrow.validate('**Enterprise** AI', opts)).not.toBe(true)
  })

  it('gives every field plain help, with no em dashes anywhere', () => {
    for (const { path, field } of named(HeroNetwork.fields)) {
      expect(field.admin?.description, path).toBeTruthy()
    }
    expect(JSON.stringify(HeroNetwork, (_k, v) => (typeof v === 'function' ? undefined : v))).not.toContain('—')
  })
})

describe('the highlight', () => {
  const headline = 'AI Harness for CRM, CX and Automations'

  it('passes when empty or when it is words from the title', () => {
    expect(check(undefined, headline)).toBe(true)
    expect(check('', headline)).toBe(true)
    expect(check('AI Harness', headline)).toBe(true)
    expect(check(' CRM, CX ', headline)).toBe(true)
  })

  it('fails when the words are not in the title as typed', () => {
    expect(check('AI harness', headline)).toMatch(/words from the title/)
    expect(check('Agents', headline)).toMatch(/words from the title/)
  })
})
