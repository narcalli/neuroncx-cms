import type { CollectionConfig, TextFieldSingleValidation } from 'payload'
import { text } from 'payload/shared'

import { anyone } from '../access/anyone'
import { authenticated } from '../access/authenticated'
import { slugField } from 'payload'
import { revalidateOnSite, revalidateOnSiteAfterDelete } from '../hooks/revalidateOnSite'

/**
 * Article topics. The slug stays `categories` so the stored relationships on
 * posts, the archive block and the hub articles section keep working; editors
 * see "Topics". Each post has one (Posts, categories with maxRows 1).
 */

/** One leading "/", then a path: no domain, query, hash or trailing slash. */
const PATH_PATTERN = /^\/(?!\/)[^?#\s]*[^/?#\s]$/

export const validateProductPagePath: TextFieldSingleValidation = (value, options) => {
  const base = text(value, options)
  if (base !== true) return base
  if (typeof value !== 'string' || !value) return true
  return PATH_PATTERN.test(value)
    ? true
    : 'Start with one "/" and give the path only, such as /omnichannel-cx: no domain, query, # or trailing slash.'
}

// A topic's title, description or product page shows on article cards, topic
// pages and article pages, all of which read the website's `posts` tag; the
// topic page itself is refreshed by path, the old one too when the slug changes.
const topicPaths = (d: { slug?: string | null }) => ['/posts', d.slug ? `/posts/topic/${d.slug}` : null]

export const Categories: CollectionConfig = {
  slug: 'categories',
  labels: { singular: 'Topic', plural: 'Topics' },
  access: {
    create: authenticated,
    delete: authenticated,
    read: anyone,
    update: authenticated,
  },
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'productPagePath', 'updatedAt'],
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
    },
    {
      name: 'productPagePath',
      type: 'text',
      label: 'Product page path',
      validate: validateProductPagePath,
      admin: {
        description: 'Optional. The page an article on this topic links to, such as /omnichannel-cx.',
      },
    },
    {
      name: 'description',
      type: 'textarea',
      maxLength: 160,
      admin: {
        description: 'Optional. The intro and search description of the topic page. Up to 160 characters.',
      },
    },
    slugField({
      position: undefined,
    }),
  ],
  hooks: {
    afterChange: [revalidateOnSite('posts', topicPaths)],
    afterDelete: [revalidateOnSiteAfterDelete('posts', topicPaths)],
  },
}
