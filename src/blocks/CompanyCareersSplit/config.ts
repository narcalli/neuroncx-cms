import type { Block } from 'payload'

import { motionFields } from '@/fields/motion'
import { validateLinkUrl } from '../AudienceTabs/config'

/**
 * Careers split: a short pitch to people who might join, with one photo and
 * one button. Deliberately plainer than the closing CTA blocks, so it can sit
 * on a page that already has one of those.
 */
export const CompanyCareersSplit: Block = {
  slug: 'companyCareersSplit',
  interfaceName: 'CompanyCareersSplitBlock',
  labels: { singular: 'Company careers split', plural: 'Company careers splits' },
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
      maxLength: 120,
    },
    {
      name: 'text',
      type: 'textarea',
      label: 'Text',
      required: true,
      maxLength: 420,
    },
    {
      name: 'button',
      type: 'group',
      label: 'Button',
      admin: {
        description: 'Leave the address empty to hide the button.',
      },
      fields: [
        {
          type: 'row',
          fields: [
            {
              name: 'label',
              type: 'text',
              label: 'Label',
              maxLength: 28,
              admin: { width: '40%' },
            },
            {
              name: 'url',
              type: 'text',
              label: 'Address',
              maxLength: 300,
              validate: validateLinkUrl,
              admin: {
                width: '60%',
                description: 'A page on this site such as /careers, or an address starting https://.',
              },
            },
          ],
        },
      ],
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
