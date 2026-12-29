import type { Endpoint } from 'payload'

import { agencyEndpoint, type BeforeAgencyCall } from '../auth'
import { jsonResponse } from '../errors'
import { BASE_PATH } from '../slugs'
import type { AgencyContentOptions } from '../types'

/**
 * GET /api/v1/agency/topics: the topics an article can be filed under, by
 * slug and name. Read as a visitor would (overrideAccess: false with no
 * user), so a topic the site keeps hidden never shows here.
 */
export const getTopics = ({ topics }: AgencyContentOptions, before?: BeforeAgencyCall): Endpoint =>
  agencyEndpoint(
    'get',
    `${BASE_PATH}/topics`,
    async (req) => {
      const found = await req.payload.find({
        collection: topics.collection as never,
        overrideAccess: false,
        depth: 0,
        pagination: false,
        sort: topics.nameField,
        select: { [topics.slugField]: true, [topics.nameField]: true } as never,
      })
      const items = (found.docs as Record<string, unknown>[])
        .filter((d) => typeof d[topics.slugField] === 'string' && d[topics.slugField])
        .map((d) => ({ slug: String(d[topics.slugField]), name: String(d[topics.nameField] ?? '') }))
      return jsonResponse({ items })
    },
    before,
  )
