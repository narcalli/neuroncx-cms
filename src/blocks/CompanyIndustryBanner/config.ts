import type { Block } from 'payload'

import { motionFields } from '@/fields/motion'

/**
 * Industry banner: one wide photo with a dark wash over it, a line of copy
 * and the industries served as chips.
 */
export const CompanyIndustryBanner: Block = {
  slug: 'companyIndustryBanner',
  interfaceName: 'CompanyIndustryBannerBlock',
  labels: { singular: 'Company industry banner', plural: 'Company industry banner blocks' },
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
      name: 'image',
      type: 'upload',
      relationTo: 'media',
      required: true,
      label: 'Banner photo',
    },
    {
      name: 'imageAlt',
      type: 'text',
      label: 'What the photo shows',
      required: true,
      maxLength: 160,
    },
    {
      name: 'bannerHeading',
      type: 'text',
      label: 'Heading on the photo',
      maxLength: 90,
      admin: {
        description: 'Sits on the photo, above the chips. Leave empty for chips alone.',
      },
    },
    {
      name: 'chips',
      type: 'array',
      label: 'Industries',
      labels: { singular: 'Industry', plural: 'Industries' },
      minRows: 2,
      maxRows: 8,
      required: true,
      fields: [
        {
          name: 'label',
          type: 'text',
          label: 'Label',
          required: true,
          maxLength: 40,
        },
      ],
    },
    motionFields(),
  ],
}
