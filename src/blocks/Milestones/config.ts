import type { Block, TextFieldSingleValidation } from 'payload'
import { motionFields } from '../../fields/motion'

/**
 * Milestones: a row of period pills that swaps one content card. Use it for a
 * timeline a reader picks through rather than scrolls, such as how the company
 * or the platform got to where it is.
 *
 * Each item carries its own panel art. Leave the image empty and the panel
 * draws the period as a large ghost numeral on navy, so a timeline reads as
 * one piece before any photography exists.
 */

/** Alt text is only needed once a photo is there to describe. */
const altNeededWithImage: TextFieldSingleValidation = (value, { siblingData }) => {
  const hasImage = Boolean((siblingData as { image?: unknown } | undefined)?.image)
  if (hasImage && !String(value ?? '').trim()) return 'Say what the photo shows.'
  return true
}

export const Milestones: Block = {
  slug: 'milestones',
  interfaceName: 'MilestonesBlock',
  labels: { singular: 'Milestones', plural: 'Milestones sections' },
  fields: [
    {
      name: 'sectionLabel',
      type: 'text',
      label: 'Section label (optional)',
      maxLength: 40,
      defaultValue: 'Milestones',
      admin: { description: 'Small line above the heading. Clear it to show no label.' },
    },
    {
      name: 'heading',
      type: 'text',
      required: true,
      maxLength: 70,
      admin: { description: 'The section heading.' },
    },
    {
      name: 'intro',
      type: 'text',
      label: 'Intro (optional)',
      maxLength: 160,
      admin: { description: 'One line under the heading, such as how to use the selector.' },
    },
    {
      name: 'items',
      type: 'array',
      minRows: 2,
      maxRows: 6,
      required: true,
      labels: { singular: 'Milestone', plural: 'Milestones' },
      admin: {
        description:
          '2 to 6 milestones, in the order they should read. The first one is open when the page loads.',
      },
      fields: [
        {
          name: 'period',
          type: 'text',
          required: true,
          maxLength: 16,
          admin: { description: 'The pill label, such as 2018 or Today. Keep it to a word or a year.' },
        },
        {
          name: 'badge',
          type: 'text',
          required: true,
          maxLength: 40,
          admin: { description: 'The short phase name beside the period, such as Where it started.' },
        },
        { name: 'title', type: 'text', required: true, maxLength: 80 },
        { name: 'description', type: 'textarea', required: true, maxLength: 400 },
        {
          name: 'highlight',
          type: 'text',
          label: 'Highlight (optional)',
          maxLength: 120,
          admin: { description: 'One short proof line, shown in a callout under the description.' },
        },
        {
          name: 'image',
          type: 'upload',
          relationTo: 'media',
          label: 'Panel image (optional)',
          admin: {
            description:
              'Fills the right panel. Leave it empty to draw the period as a large numeral on navy instead.',
          },
        },
        {
          name: 'imageAlt',
          type: 'text',
          label: 'What the photo shows',
          maxLength: 160,
          validate: altNeededWithImage,
          admin: { condition: (_, siblingData) => Boolean(siblingData?.image) },
        },
      ],
    },
    motionFields(),
  ],
}
