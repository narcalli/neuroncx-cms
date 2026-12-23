import { describe, expect, it } from 'vitest'

import { ArticleGrid } from '@/blocks/ArticleGrid/config'

/** The Article grid block: latest, one topic, one industry, or hand-picked. */

const field = (name: string) => ArticleGrid.fields.find((f) => 'name' in f && f.name === name) as any
const check = (name: string, value: unknown, populateBy: string) =>
  field(name).validate(value, { siblingData: { populateBy } })

describe('the Article grid block', () => {
  it('defaults to the latest 3 under "Related articles", with the All articles link', () => {
    expect(field('heading').defaultValue).toBe('Related articles')
    expect(field('populateBy').defaultValue).toBe('latest')
    expect(field('populateBy').options.map((o: any) => o.value)).toEqual(['latest', 'topic', 'industry', 'selection'])
    expect(field('limit')).toMatchObject({ defaultValue: 3, min: 1, max: 3 })
    expect(field('showAllLink')).toMatchObject({ type: 'checkbox', defaultValue: true })
  })

  it('shows each choice only in its own mode', () => {
    const shown = (name: string, populateBy?: string) => field(name).admin.condition({}, { populateBy })
    expect(shown('topic', 'topic')).toBe(true)
    expect(shown('topic', 'latest')).toBe(false)
    expect(shown('industry', 'industry')).toBe(true)
    expect(shown('selectedPosts', 'selection')).toBe(true)
    expect(shown('selectedPosts')).toBe(false)
    expect(shown('limit', 'selection')).toBe(false)
    expect(shown('limit', 'topic')).toBe(true)
  })

  it('requires the topic, industry or articles only in their own mode', () => {
    expect(check('topic', null, 'topic')).toBe('Choose a topic.')
    expect(check('topic', null, 'latest')).toBe(true)
    expect(check('industry', '', 'industry')).toBe('Choose an industry.')
    expect(check('industry', 'healthcare', 'industry')).toBe(true)
    expect(check('selectedPosts', [], 'selection')).toBe('Choose at least one article.')
    expect(check('selectedPosts', [], 'topic')).toBe(true)
  })

  it('takes at most 3 hand-picked articles, and industries from the shared list', () => {
    expect(field('selectedPosts')).toMatchObject({ relationTo: 'posts', hasMany: true, maxRows: 3 })
    expect(field('topic').relationTo).toBe('categories')
    expect(field('industry').options.map((o: any) => o.value)).toEqual(['healthcare', 'higher-education'])
  })
})
