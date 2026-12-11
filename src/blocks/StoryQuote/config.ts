import type { Block } from 'payload'

/**
 * A pull quote placed inside a customer story. Only the quote is required,
 * so an unnamed story can quote a role, such as Operations lead.
 */
export const StoryQuote: Block = {
  slug: 'storyQuote',
  interfaceName: 'StoryQuoteBlock',
  labels: { singular: 'Quote', plural: 'Quotes' },
  fields: [
    { name: 'quote', type: 'textarea', required: true, maxLength: 400 },
    { name: 'person', type: 'text', maxLength: 80, admin: { description: 'Optional. Leave empty to show the role alone.' } },
    { name: 'role', type: 'text', maxLength: 100 },
    {
      name: 'photo',
      type: 'upload',
      relationTo: 'media',
      admin: { description: 'Optional. Shown small, beside the name and role.' },
    },
  ],
}
