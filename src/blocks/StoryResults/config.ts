import type { Block } from 'payload'

/**
 * A band of up to four results inside a customer story, shown across the
 * full width of the page. A story can have more than one. Sources are
 * numbered within each block and listed under it.
 */
export const StoryResults: Block = {
  slug: 'storyResults',
  interfaceName: 'StoryResultsBlock',
  labels: { singular: 'Results', plural: 'Results' },
  fields: [
    {
      name: 'results',
      type: 'array',
      required: true,
      minRows: 1,
      maxRows: 4,
      fields: [
        { name: 'metric', type: 'text', required: true, maxLength: 80 },
        { name: 'value', type: 'text', required: true, maxLength: 20 },
        { name: 'baseline', type: 'text', maxLength: 40 },
        { name: 'period', type: 'text', maxLength: 40 },
        { name: 'source', type: 'text', maxLength: 120 },
      ],
    },
  ],
}
