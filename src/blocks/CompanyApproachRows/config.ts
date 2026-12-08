import type { Block } from 'payload'

import { motionFields } from '@/fields/motion'

/**
 * Approach rows: a few decisions or principles, one per row, each with a
 * photo, taking turns on the left and right.
 */
export const CompanyApproachRows: Block = {
  slug: 'companyApproachRows',
  interfaceName: 'CompanyApproachRowsBlock',
  labels: { singular: 'Company approach rows', plural: 'Company approach rows blocks' },
  fields: [
    {
      name: 'eyebrow',
      type: 'text',
      label: 'Small label above the heading',
      maxLength: 60,
    },
    {
      name: 'heading',
      type: 'text',
      label: 'Heading',
      required: true,
      maxLength: 140,
    },
    {
      name: 'rows',
      type: 'array',
      label: 'Rows',
      labels: { singular: 'Row', plural: 'Rows' },
      minRows: 2,
      maxRows: 5,
      required: true,
      fields: [
        {
          name: 'index',
          type: 'text',
          label: 'Index',
          required: true,
          maxLength: 40,
          admin: {
            description:
              'The short label above the title, such as 01 or 01 Grounded. The separator dot is added for you if you write both parts.',
          },
        },
        {
          name: 'title',
          type: 'text',
          label: 'Title',
          required: true,
          maxLength: 80,
        },
        {
          name: 'text',
          type: 'textarea',
          label: 'Text',
          required: true,
          maxLength: 320,
        },
        {
          name: 'image',
          type: 'upload',
          relationTo: 'media',
          required: true,
          label: 'Photo',
        },
        {
          name: 'imageAlt',
          type: 'text',
          label: 'What the photo shows',
          required: true,
          maxLength: 160,
        },
      ],
    },
    motionFields(),
  ],
}
