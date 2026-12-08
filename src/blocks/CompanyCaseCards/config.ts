import type { Block } from 'payload'

import { motionFields } from '@/fields/motion'
import { validateLinkUrl } from '../AudienceTabs/config'

/**
 * Case cards (typed): a few deployments written straight into the page, each
 * as a photo card with the challenge and the outcome. caseStudyGrid reads the
 * caseStudies collection instead, and is the better choice once the stories
 * are in there.
 */
export const CompanyCaseCards: Block = {
  slug: 'companyCaseCards',
  interfaceName: 'CompanyCaseCardsBlock',
  labels: { singular: 'Company case cards', plural: 'Company case cards blocks' },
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
      name: 'cards',
      type: 'array',
      label: 'Cards',
      labels: { singular: 'Card', plural: 'Cards' },
      minRows: 2,
      maxRows: 3,
      required: true,
      fields: [
        {
          name: 'tag',
          type: 'text',
          label: 'Sector',
          required: true,
          maxLength: 30,
          admin: {
            description: 'The sector label over the title, such as Diagnostics.',
          },
        },
        {
          name: 'title',
          type: 'text',
          label: 'Title',
          required: true,
          maxLength: 90,
        },
        {
          name: 'challenge',
          type: 'textarea',
          label: 'Challenge',
          required: true,
          maxLength: 260,
        },
        {
          name: 'outcome',
          type: 'textarea',
          label: 'Outcome',
          required: true,
          maxLength: 260,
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
          name: 'link',
          type: 'group',
          label: 'Link',
          admin: {
            description: 'Leave the address empty to hide the link on this card.',
          },
          fields: [
            {
              type: 'row',
              fields: [
                {
                  name: 'label',
                  type: 'text',
                  label: 'Label',
                  maxLength: 30,
                  defaultValue: 'Read the case study',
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
                    description: 'A page on this site such as /case-studies/one, or an address starting https://.',
                  },
                },
              ],
            },
          ],
        },
      ],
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
          admin: { width: '50%' },
        },
        {
          name: 'outcomeLabel',
          type: 'text',
          label: 'Outcome label',
          maxLength: 20,
          defaultValue: 'Outcome',
          admin: { width: '50%' },
        },
      ],
    },
    {
      name: 'disclosure',
      type: 'textarea',
      label: 'Small print',
      maxLength: 240,
      admin: {
        description: 'The small print under the cards, for naming rules or anything still pending approval.',
      },
    },
    {
      name: 'footerLink',
      type: 'group',
      label: 'Footer link',
      admin: {
        description: 'Sits to the right of the small print, such as a link to every case study. Leave the address empty to hide it.',
      },
      fields: [
        {
          type: 'row',
          fields: [
            {
              name: 'label',
              type: 'text',
              label: 'Label',
              maxLength: 30,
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
                description: 'A page on this site such as /case-studies, or an address starting https://.',
              },
            },
          ],
        },
      ],
    },
    motionFields(),
  ],
}
