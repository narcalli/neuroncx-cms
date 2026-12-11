import type { Block } from 'payload'

/**
 * A section heading with an eyebrow, for a customer story. Use a plain H2
 * when the section needs no eyebrow. Both appear in the page's "On this
 * page" list.
 */
export const StorySection: Block = {
  slug: 'storySection',
  interfaceName: 'StorySectionBlock',
  labels: { singular: 'Section heading', plural: 'Section headings' },
  fields: [
    {
      name: 'eyebrow',
      type: 'text',
      maxLength: 60,
      admin: { description: 'The small label above the heading, such as Context or 01. Optional.' },
    },
    { name: 'heading', type: 'text', required: true, maxLength: 120 },
  ],
}
