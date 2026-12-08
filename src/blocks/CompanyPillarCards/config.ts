import type { Block } from 'payload'

import { motionFields } from '@/fields/motion'

/**
 * Pillar cards: the parts of the platform as image cards, numbered in
 * reading order. Image led and numbered, which is what separates it from
 * productSuite2 and bentoGrid.
 */
export const CompanyPillarCards: Block = {
  slug: 'companyPillarCards',
  interfaceName: 'CompanyPillarCardsBlock',
  labels: { singular: 'Company pillar cards', plural: 'Company pillar cards blocks' },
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
      name: 'lede',
      type: 'textarea',
      label: 'Lede',
      maxLength: 320,
    },
    {
      name: 'cards',
      type: 'array',
      label: 'Cards',
      labels: { singular: 'Card', plural: 'Cards' },
      minRows: 2,
      maxRows: 4,
      required: true,
      fields: [
        {
          name: 'title',
          type: 'text',
          label: 'Title',
          required: true,
          maxLength: 50,
        },
        {
          name: 'text',
          type: 'textarea',
          label: 'Text',
          required: true,
          maxLength: 220,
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
    {
      name: 'showNumbers',
      type: 'checkbox',
      label: 'Show numbers',
      defaultValue: true,
      admin: {
        description: 'Shows 01, 02 and so on over each photo, numbered in the order the cards are listed.',
      },
    },
    motionFields(),
  ],
}
