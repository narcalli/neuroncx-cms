import type { Block } from 'payload'

import { motionFields } from '@/fields/motion'

/**
 * Statement panel: one navy panel that states what the company is, with a
 * photo beside it. Navy by design, so it always spends the page's one
 * Highlight (navy) and offers no background choice.
 */
export const CompanyStatementPanel: Block = {
  slug: 'companyStatementPanel',
  interfaceName: 'CompanyStatementPanelBlock',
  labels: { singular: 'Company statement panel', plural: 'Company statement panels' },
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
      maxLength: 160,
    },
    {
      name: 'lede',
      type: 'textarea',
      label: 'Lede',
      maxLength: 480,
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
    {
      name: 'imageSide',
      type: 'select',
      label: 'Photo side',
      required: true,
      defaultValue: 'right',
      options: [
        { label: 'Photo on the right', value: 'right' },
        { label: 'Photo on the left', value: 'left' },
      ],
    },
    motionFields(),
  ],
}
