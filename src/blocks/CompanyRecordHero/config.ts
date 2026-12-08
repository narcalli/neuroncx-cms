import type { Block } from 'payload'

import { motionFields } from '@/fields/motion'
import { validateLinkUrl } from '../AudienceTabs/config'

/**
 * Hero (record): an about or company page hero that pairs a claim with one
 * photo and a row of plain facts about the company, such as entity name,
 * founding year and headquarters.
 */
export const CompanyRecordHero: Block = {
  slug: 'companyRecordHero',
  interfaceName: 'CompanyRecordHeroBlock',
  labels: { singular: 'Company hero (record)', plural: 'Company heroes (record)' },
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
      admin: {
        description: 'The main claim. Wrap the part you want in crimson in the accent field instead of here.',
      },
    },
    {
      name: 'headingAccent',
      type: 'text',
      label: 'Heading accent',
      maxLength: 80,
      admin: {
        description: 'Runs on from the heading in crimson. Leave empty for a single colour heading.',
      },
    },
    {
      name: 'lede',
      type: 'textarea',
      label: 'Lede',
      maxLength: 320,
    },
    {
      name: 'buttons',
      type: 'array',
      label: 'Buttons',
      labels: { singular: 'Button', plural: 'Buttons' },
      maxRows: 2,
      fields: [
        {
          type: 'row',
          fields: [
            {
              name: 'label',
              type: 'text',
              label: 'Label',
              required: true,
              maxLength: 28,
              admin: { width: '34%' },
            },
            {
              name: 'url',
              type: 'text',
              label: 'Address',
              required: true,
              maxLength: 300,
              validate: validateLinkUrl,
              admin: {
                width: '33%',
                description: 'A page on this site such as /contact, a section on this page such as #approach, or an address starting https://.',
              },
            },
            {
              name: 'style',
              type: 'select',
              label: 'Style',
              required: true,
              defaultValue: 'primary',
              options: [
                { label: 'Solid crimson', value: 'primary' },
                { label: 'Outlined', value: 'secondary' },
              ],
              admin: { width: '33%' },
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
      name: 'badge',
      type: 'group',
      label: 'Floating badge',
      admin: {
        description: 'The small white card that sits over the photo. Leave the title empty to hide it.',
      },
      fields: [
        {
          name: 'title',
          type: 'text',
          label: 'Title',
          maxLength: 40,
        },
        {
          name: 'line',
          type: 'text',
          label: 'Line',
          maxLength: 60,
        },
      ],
    },
    {
      name: 'facts',
      type: 'array',
      label: 'Facts',
      labels: { singular: 'Fact', plural: 'Facts' },
      minRows: 2,
      maxRows: 4,
      fields: [
        {
          type: 'row',
          fields: [
            { name: 'label', type: 'text', label: 'Label', required: true, maxLength: 30, admin: { width: '40%' } },
            { name: 'value', type: 'text', label: 'Value', required: true, maxLength: 60, admin: { width: '60%' } },
          ],
        },
      ],
    },
    motionFields(),
  ],
}
