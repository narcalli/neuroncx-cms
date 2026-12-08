import type { Block } from 'payload'

import { motionFields } from '@/fields/motion'
import { validateLinkUrl } from '../AudienceTabs/config'

/**
 * Founder card: one person, with their photo, a line of facts, a short bio
 * and something they have said.
 */
export const CompanyFounderCard: Block = {
  slug: 'companyFounderCard',
  interfaceName: 'CompanyFounderCardBlock',
  labels: { singular: 'Company founder card', plural: 'Company founder card blocks' },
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
      name: 'photo',
      type: 'upload',
      relationTo: 'media',
      required: true,
      label: 'Photo',
    },
    {
      name: 'photoAlt',
      type: 'text',
      label: 'What the photo shows',
      required: true,
      maxLength: 160,
    },
    {
      name: 'badge',
      type: 'text',
      label: 'Badge',
      maxLength: 24,
      defaultValue: 'Founder',
      admin: {
        description: 'The small crimson pill over the photo. Leave empty to hide it.',
      },
    },
    {
      name: 'name',
      type: 'text',
      label: 'Name',
      required: true,
      maxLength: 60,
    },
    {
      name: 'role',
      type: 'text',
      label: 'Role',
      required: true,
      maxLength: 80,
    },
    {
      name: 'quickFacts',
      type: 'array',
      label: 'Quick facts',
      labels: { singular: 'Fact', plural: 'Facts' },
      maxRows: 4,
      admin: {
        description: 'A short line of facts under the role, such as a founding year or a city.',
      },
      fields: [
        {
          name: 'label',
          type: 'text',
          label: 'Fact',
          required: true,
          maxLength: 40,
        },
      ],
    },
    {
      name: 'bio',
      type: 'textarea',
      label: 'Bio',
      required: true,
      maxLength: 420,
    },
    {
      name: 'quote',
      type: 'group',
      label: 'Quote',
      admin: {
        description: 'A line in their own words. Leave the text empty to hide the whole quote.',
      },
      fields: [
        {
          name: 'text',
          type: 'textarea',
          label: 'Quote',
          maxLength: 320,
        },
        {
          name: 'attribution',
          type: 'text',
          label: 'Attribution',
          maxLength: 80,
        },
      ],
    },
    {
      name: 'links',
      type: 'array',
      label: 'Links',
      labels: { singular: 'Link', plural: 'Links' },
      maxRows: 3,
      admin: {
        description: 'Up to three ways to reach them. The icon is a plain line drawing, never a company logo.',
      },
      fields: [
        {
          type: 'row',
          fields: [
            {
              name: 'label',
              type: 'text',
              label: 'Label',
              required: true,
              maxLength: 20,
              admin: { width: '30%' },
            },
            {
              name: 'url',
              type: 'text',
              label: 'Address',
              required: true,
              maxLength: 300,
              validate: validateLinkUrl,
              admin: {
                width: '45%',
                description: 'An address starting https://, or mailto: and tel: for email and phone.',
              },
            },
            {
              name: 'icon',
              type: 'select',
              label: 'Icon',
              required: true,
              defaultValue: 'link',
              options: [
                { label: 'External link', value: 'link' },
                { label: 'Email', value: 'email' },
                { label: 'Phone', value: 'phone' },
              ],
              admin: { width: '25%' },
            },
          ],
        },
      ],
    },
    motionFields(),
  ],
}
