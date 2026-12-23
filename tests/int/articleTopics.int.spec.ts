import { describe, expect, it } from 'vitest'

import { Categories, validateProductPagePath } from '@/collections/Categories'
import { Posts } from '@/collections/Posts'

/** Article topics (the categories collection) and the topic and related fields on posts. */

const valid = (v: string) => validateProductPagePath(v, { req: { t: (k: string) => k, payload: { config: {} } } } as any)

describe('topics', () => {
  it('are labelled Topic and Topics, with the slug kept as categories', () => {
    expect(Categories.slug).toBe('categories')
    expect(Categories.labels).toEqual({ singular: 'Topic', plural: 'Topics' })
  })

  it('take a product page path as a bare path only', () => {
    for (const ok of ['/omnichannel-cx', '/b2c-crm-for-hub-and-spoke', '/customers/acme']) expect(valid(ok)).toBe(true)
    for (const bad of ['omnichannel-cx', '//x', '/x/', '/', 'https://neuroncx.ai/x', '/x?y=1', '/x#top', '/a b'])
      expect(valid(bad)).not.toBe(true)
    expect(valid('')).toBe(true)
  })

  it('keep a description to 160 characters', () => {
    const description = Categories.fields.find((f) => 'name' in f && f.name === 'description') as any
    expect(description.maxLength).toBe(160)
  })

  it("refresh the website's posts tag when created, edited or deleted", () => {
    expect(Categories.hooks?.afterChange).toHaveLength(1)
    expect(Categories.hooks?.afterDelete).toHaveLength(1)
  })
})

describe('posts', () => {
  const top = (name: string) => Posts.fields.find((f) => 'name' in f && f.name === name) as any

  it('carry one topic, top level in the sidebar, under the same stored name', () => {
    const topic = top('categories')
    expect(topic).toMatchObject({ type: 'relationship', relationTo: 'categories', hasMany: true, maxRows: 1, label: 'Topic' })
    expect(topic.admin.position).toBe('sidebar')
    const tabs = Posts.fields.find((f) => f.type === 'tabs') as any
    const meta = tabs.tabs.find((t: any) => t.label === 'Meta')
    expect(meta.name).toBeUndefined()
    expect(meta.fields.some((f: any) => f.name === 'categories')).toBe(false)
  })

  it('allow up to 3 hand-picked related articles', () => {
    const tabs = Posts.fields.find((f) => f.type === 'tabs') as any
    const related = tabs.tabs.flatMap((t: any) => t.fields).find((f: any) => f.name === 'relatedPosts')
    expect(related).toMatchObject({ maxRows: 3, label: 'Related articles (optional)' })
    expect(related.admin.description).toMatch(/on its own/)
  })
})

describe('industry', () => {
  it('is one optional choice from the shared list, in the sidebar', async () => {
    const { INDUSTRIES } = await import('@/fields/industries')
    expect(INDUSTRIES.map((i) => [i.value, i.label, i.path])).toEqual([
      ['healthcare', 'Healthcare', '/healthcare'],
      ['higher-education', 'Higher Education', '/higher-education'],
    ])
    const industry = Posts.fields.find((f) => 'name' in f && f.name === 'industry') as any
    expect(industry).toMatchObject({ type: 'select', admin: { position: 'sidebar' } })
    expect(industry.required).toBeFalsy()
    expect(industry.hasMany).toBeFalsy()
    expect(industry.options.map((o: any) => o.value)).toEqual(['healthcare', 'higher-education'])
  })

  it('reaches cards with the topic, through defaultPopulate', () => {
    expect(Posts.defaultPopulate).toMatchObject({ categories: true, industry: true, publishedAt: true })
  })
})
