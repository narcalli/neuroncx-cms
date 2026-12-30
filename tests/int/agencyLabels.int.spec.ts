import 'dotenv/config'
import { describe, expect, it } from 'vitest'

import config from '@/payload.config'
import { AGENCIES, SUBMISSION_FILES, SUBMISSIONS } from '../../src/plugins/agencyContent/slugs'

/**
 * What staff see in the admin: the agency collections under "External contributor"
 * (renamed 30 Dec 2026). The slugs, field names and API are unchanged, so agency
 * keys and /api/v1/agency keep working.
 */

describe('admin names for the agency collections', () => {
  it('groups them under External contributor, with their own names', async () => {
    const collections = (await config).collections
    const named = (slug: string) => {
      const c = collections.find((x) => x.slug === slug)!
      return { group: c.admin?.group, ...c.labels }
    }
    expect(named(AGENCIES)).toEqual({ group: 'External contributor', singular: 'Contributor', plural: 'Contributor list' })
    expect(named(SUBMISSIONS)).toEqual({ group: 'External contributor', singular: 'External article', plural: 'External articles' })
    expect(named(SUBMISSION_FILES)).toEqual({ group: 'External contributor', singular: 'External file', plural: 'External files' })
  })

  it('labels the links back to an article, on posts and media', async () => {
    const collections = (await config).collections
    const field = (slug: string, name: string) =>
      collections.find((x) => x.slug === slug)!.fields.find((f) => 'name' in f && f.name === name) as { label?: unknown }
    expect(field('posts', 'agencySubmission').label).toBe('External article')
    expect(field('media', 'agencyHeldFor').label).toBe('External article')
    expect(field(SUBMISSIONS, 'agency').label).toBe('Contributor')
  })
})
