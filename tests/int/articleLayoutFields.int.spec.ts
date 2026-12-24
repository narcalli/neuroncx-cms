import { describe, expect, it } from 'vitest'

import { Posts } from '@/collections/Posts'

/** The article page's own fields: cover image, intro and key figures, all optional. */

const content = () => {
  const tabs = Posts.fields.find((f) => f.type === 'tabs') as any
  return tabs.tabs.find((t: any) => t.label === 'Content').fields as any[]
}
const field = (name: string) => content().find((f) => f.name === name)

describe('the article fields', () => {
  it('call the hero image the cover image, under the same stored name', () => {
    expect(field('heroImage')).toMatchObject({ type: 'upload', relationTo: 'media', label: 'Cover image' })
    expect(field('heroImage').admin.description).toMatch(/1600 by 900/)
  })

  it('take an optional intro of up to 300 characters', () => {
    expect(field('intro')).toMatchObject({ type: 'textarea', maxLength: 300 })
    expect(field('intro').required).toBeFalsy()
  })

  it('take up to 3 key figures, each a value and a label', () => {
    const figures = field('keyFigures')
    expect(figures).toMatchObject({ type: 'array', maxRows: 3 })
    expect(figures.required).toBeFalsy()
    const row = figures.fields[0].fields.map((f: any) => [f.name, f.required])
    expect(row).toEqual([
      ['value', true],
      ['label', true],
    ])
  })

  it('keep the cover, intro and figures above the body', () => {
    expect(content().map((f) => f.name)).toEqual(['heroImage', 'intro', 'keyFigures', 'content'])
  })
})
