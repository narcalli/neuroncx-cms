import type { Block, Field, TextFieldSingleValidation } from 'payload'
import { text as validateText } from 'payload/shared'

import { motionFields } from '@/fields/motion'
import { plainText } from '@/fields/validators/plainText'

import { buttons } from '../HeroHarness/config'

/**
 * Hero (network): the dark home page hero from the approved design
 * (neuroncx-website docs/reference/network-hero-demo.html). A centred title
 * (the page's H1), intro and up to two buttons over an animated network of
 * navy and crimson nodes. The network is fixed in code; only the words,
 * buttons, sizes and motion are set here.
 *
 * Pages only, like Hero (harness loop): not offered on hubs or as the hero
 * of a content entry's own page (NEVER_IN_LAYOUT, and left out of
 * LAYOUT_HERO_BLOCKS in src/content/sections/siteBlocks.ts).
 */

/** What each Motion switch does in this block, in place of the shared wording. */
const MOTION_HELP: Record<string, string> = {
  motion:
    'How much this hero moves. Reduced keeps the flowing lines and the slow drift, with no signal pulses and no automatic pointer. Off shows a still network.',
  speed: 'How fast the nodes drift, the pointer moves and the signals travel.',
}

/** The shared Motion panel with speed only, and help written for this block. */
const motionPanel = (): Field => {
  const panel = motionFields({ speed: true }) as Extract<Field, { type: 'collapsible' }>
  return {
    ...panel,
    fields: panel.fields.map((f) =>
      'name' in f && MOTION_HELP[f.name] ? ({ ...f, admin: { ...f.admin, description: MOTION_HELP[f.name] } } as Field) : f,
    ),
  }
}

/** The highlight, when set, must be words from the title, typed the same way. */
export const validateHighlight: TextFieldSingleValidation = (value, options) => {
  const base = validateText(value, options)
  if (base !== true) return base
  const words = typeof value === 'string' ? value.trim() : ''
  if (!words) return true
  const headline = (options.siblingData as { headline?: unknown } | undefined)?.headline
  if (typeof headline === 'string' && headline.includes(words)) return true
  return 'The highlight must be words from the title, typed exactly as they appear there.'
}

export const HeroNetwork: Block = {
  slug: 'heroNetwork',
  interfaceName: 'HeroNetworkBlock',
  labels: { singular: 'Hero (network)', plural: 'Heroes (network)' },
  fields: [
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Text',
          fields: [
            {
              name: 'eyebrow',
              type: 'text',
              label: 'Small line above the title',
              maxLength: 40,
              validate: plainText,
              admin: { description: 'Optional short line above the heading. Leave empty for none.' },
            },
            {
              name: 'headline',
              type: 'text',
              label: 'Title',
              required: true,
              maxLength: 90,
              admin: {
                description: "The page's main heading (the H1), so use this hero once per page, first on the page.",
              },
            },
            {
              name: 'highlight',
              type: 'text',
              label: 'Words to highlight',
              maxLength: 30,
              validate: validateHighlight,
              admin: {
                description:
                  'Optional. Words from the title to show in red, typed exactly as they appear in the title. The first match is highlighted.',
              },
            },
            {
              name: 'intro',
              type: 'textarea',
              label: 'Intro',
              required: true,
              maxLength: 420,
              admin: {
                rows: 5,
                description: 'One paragraph under the title. Line breaks are joined into one paragraph on the page.',
              },
            },
            buttons,
          ],
        },
        {
          label: 'Style',
          fields: [
            {
              type: 'row',
              fields: [
                {
                  name: 'headingSize',
                  type: 'number',
                  label: 'Title size (px)',
                  required: true,
                  defaultValue: 60,
                  min: 32,
                  max: 64,
                  admin: {
                    step: 1,
                    width: '50%',
                    description: 'The size on wide screens. It gets smaller with the screen, down to 36px on phones.',
                  },
                },
                {
                  name: 'introMaxWidth',
                  type: 'number',
                  label: 'Intro width (px)',
                  required: true,
                  defaultValue: 820,
                  min: 560,
                  max: 900,
                  admin: {
                    step: 10,
                    width: '50%',
                    description: 'The widest the intro paragraph gets. Narrower makes more, shorter lines.',
                  },
                },
              ],
            },
          ],
        },
        {
          label: 'Behaviour',
          fields: [
            motionPanel(),
            {
              name: 'autoPointer',
              type: 'checkbox',
              label: 'Automatic pointer',
              defaultValue: true,
              admin: {
                description: "A pointer moves through the network on its own. Turn off to keep only the visitor's mouse.",
              },
            },
          ],
        },
      ],
    },
  ],
}
