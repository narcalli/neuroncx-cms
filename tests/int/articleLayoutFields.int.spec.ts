import { describe, expect, it } from 'vitest'

import { Posts } from '@/collections/Posts'

/** The article page's own fields: cover image and intro, both optional. */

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

  it('keep the cover and intro above the body, with no key figures', () => {
    expect(content().map((f) => f.name)).toEqual(['heroImage', 'intro', 'content'])
  })
})
