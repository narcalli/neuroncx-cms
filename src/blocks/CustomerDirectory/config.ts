import type { Block } from 'payload'

/**
 * A directory of customers, one row per case study, filtered by sector on the
 * page. Rows come from the customers collection. Nothing is entered per row.
 *
 * Either every customer, which is what the customers page wants, or a short
 * hand-picked row for a section on another page.
 */
export const CustomerDirectory: Block = {
  slug: 'customerDirectory',
  interfaceName: 'CustomerDirectoryBlock',
  labels: { singular: 'Customer Directory', plural: 'Customer Directories' },
  fields: [
    { name: 'eyebrow', type: 'text', label: 'Eyebrow', maxLength: 60 },
    { name: 'heading', type: 'text', label: 'Heading', maxLength: 100 },
    { name: 'intro', type: 'textarea', label: 'Intro', maxLength: 300 },
    {
      name: 'populateBy',
      type: 'select',
      label: 'Show',
      defaultValue: 'collection',
      options: [
        { label: 'Every customer (optionally by sector)', value: 'collection' },
        { label: 'Hand-picked customers', value: 'selection' },
      ],
      admin: {
        description:
          'Every customer suits the customers page. Hand-picked suits a section on another page, where a short row is enough.',
      },
    },
    {
      name: 'sectors',
      type: 'relationship',
      relationTo: 'sectors',
      hasMany: true,
      label: 'Sectors to include (optional)',
      admin: {
        condition: (_, siblingData) => siblingData?.populateBy !== 'selection',
        description: 'Leave empty to show every sector.',
      },
    },
    {
      name: 'selectedDocs',
      type: 'relationship',
      relationTo: 'customers',
      hasMany: true,
      maxRows: 6,
      label: 'Customers',
      admin: {
        condition: (_, siblingData) => siblingData?.populateBy === 'selection',
        description: 'Up to six, drawn in the order you add them.',
      },
    },
    {
      type: 'row',
      fields: [
        {
          name: 'challengeLabel',
          type: 'text',
          label: 'Challenge label',
          maxLength: 20,
          defaultValue: 'Challenge',
          admin: { width: '50%', condition: (_, siblingData) => siblingData?.layout !== 'list' },
        },
        {
          name: 'outcomeLabel',
          type: 'text',
          label: 'Outcome label',
          maxLength: 20,
          defaultValue: 'Outcome',
          admin: { width: '50%', condition: (_, siblingData) => siblingData?.layout !== 'list' },
        },
      ],
    },
    {
      name: 'showFilters',
      type: 'checkbox',
      label: 'Show sector filters',
      defaultValue: true,
    },
    {
      name: 'layout',
      type: 'select',
      label: 'Layout',
      defaultValue: 'list',
      options: [
        { label: 'List', value: 'list' },
        { label: 'Grid', value: 'grid' },
        { label: 'Featured and grid', value: 'featured' },
      ],
      admin: {
        description:
          'Featured and grid: the customer with Featured ticked as a wide card (photo, headline, figures), the rest as photo cards under it. Picking a sector filter shows that sector’s featured customer.',
      },
    },
    {
      name: 'emptyStateText',
      type: 'text',
      label: 'Text when nothing matches',
      defaultValue: 'More stories coming soon.',
      maxLength: 120,
    },
  ],
}
