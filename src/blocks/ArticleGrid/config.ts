import type { Block, Validate } from 'payload'

import { INDUSTRY_OPTIONS } from '../../fields/industries'

/**
 * A row of article cards (neuroncx-website src/blocks/ArticleGrid): the latest
 * articles, those on one topic or for one industry, or up to three picked by
 * hand. Published articles only, newest first (hand-picked keep their order).
 * With nothing to show, the website draws nothing at all.
 */

type Mode = 'latest' | 'topic' | 'industry' | 'selection'

const shownFor =
  (mode: Mode) =>
  (_: unknown, siblingData: { populateBy?: Mode | null }): boolean =>
    (siblingData?.populateBy ?? 'latest') === mode

/** Required only in the mode the field belongs to. */
const requiredFor =
  (mode: Mode, message: string): Validate =>
  (value: unknown, { siblingData }: { siblingData: { populateBy?: Mode | null } }) => {
    if ((siblingData?.populateBy ?? 'latest') !== mode) return true
    const empty = value == null || value === '' || (Array.isArray(value) && value.length === 0)
    return empty ? message : true
  }

export const ArticleGrid: Block = {
  slug: 'articleGrid',
  interfaceName: 'ArticleGridBlock',
  labels: {
    singular: 'Article grid',
    plural: 'Article grids',
  },
  fields: [
    {
      name: 'heading',
      type: 'text',
      defaultValue: 'Related articles',
      maxLength: 140,
      admin: {
        description: 'Heading above the articles.',
      },
    },
    {
      name: 'intro',
      type: 'textarea',
      maxLength: 200,
      admin: {
        description: 'Optional line under the heading.',
      },
    },
    {
      name: 'populateBy',
      type: 'select',
      label: 'Show',
      defaultValue: 'latest',
      options: [
        { label: 'Latest articles', value: 'latest' },
        { label: 'Articles on one topic', value: 'topic' },
        { label: 'Articles for one industry', value: 'industry' },
        { label: 'Hand-picked articles', value: 'selection' },
      ],
      admin: {
        description: 'Published articles only, newest first. With none to show, the section is not drawn.',
      },
    },
    {
      name: 'topic',
      type: 'relationship',
      relationTo: 'categories',
      validate: requiredFor('topic', 'Choose a topic.'),
      admin: { condition: shownFor('topic') },
    },
    {
      name: 'industry',
      type: 'select',
      options: INDUSTRY_OPTIONS,
      validate: requiredFor('industry', 'Choose an industry.'),
      admin: { condition: shownFor('industry') },
    },
    {
      name: 'selectedPosts',
      type: 'relationship',
      label: 'Articles',
      relationTo: 'posts',
      hasMany: true,
      maxRows: 3,
      validate: requiredFor('selection', 'Choose at least one article.'),
      admin: {
        condition: shownFor('selection'),
        description: 'Up to 3, shown in this order.',
      },
    },
    {
      name: 'limit',
      type: 'number',
      defaultValue: 3,
      min: 1,
      max: 3,
      admin: {
        condition: (_, siblingData) => siblingData?.populateBy !== 'selection',
        description: 'How many articles to show, 1 to 3.',
      },
    },
    {
      name: 'showAllLink',
      type: 'checkbox',
      label: 'Show the "All articles" link',
      defaultValue: true,
    },
  ],
}
