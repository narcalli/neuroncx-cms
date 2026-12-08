import type { Block, TextFieldSingleValidation } from 'payload'
import { text } from 'payload/shared'

/**
 * A link address: a page on this site ("/pricing"), a section on this page
 * ("#how-it-works"), a secure outside address ("https://..."), an email
 * address ("mailto:...") or a phone number ("tel:..."). A custom validate
 * replaces Payload's own, so the standard text check runs first.
 *
 * An empty address is left to the field's own required flag. Optional link
 * fields read empty as "no link, hide it", so refusing empty here stopped a
 * card saving at all. The text check above already refuses empty on a
 * required field, and the required branch below catches spaces alone, which
 * that check reads as a value.
 */
export const validateLinkUrl: TextFieldSingleValidation = (value, options) => {
  const base = text(value, options)
  if (base !== true) return base
  const url = typeof value === 'string' ? value.trim() : ''
  if (!url) return options.required ? 'Add a link address.' : true
  if (url.startsWith('/') || url.startsWith('#') || url.startsWith('https://')) return true
  if (url.startsWith('mailto:')) {
    if (/^mailto:[^\s@]+@[^\s@.]+\.[^\s@]+$/.test(url)) return true
    return 'Write an email link as "mailto:" and one address, such as "mailto:hello@example.com".'
  }
  if (url.startsWith('tel:')) {
    if (/^tel:\+?\d[\d\s().-]*$/.test(url)) return true
    return 'Write a phone link as "tel:" and the number, such as "tel:+919000000000".'
  }
  return 'Start the address with "/" for a page on this site, "#" for a section on this page, "https://" for another site, "mailto:" for an email address or "tel:" for a phone number.'
}

/**
 * Audience tabs: one section that gives each reader group (leadership,
 * operations, IT) its own short summary and links. A row of tabs; each tab
 * opens a panel with a title, an intro, links and capability points. Every
 * panel is in the page's HTML, so search engines read all of them.
 */
export const AudienceTabs: Block = {
  slug: 'audienceTabs',
  interfaceName: 'AudienceTabsBlock',
  labels: { singular: 'Audience tabs', plural: 'Audience tabs' },
  fields: [
    { name: 'eyebrow', type: 'text', label: 'Eyebrow', maxLength: 60, admin: { description: 'Optional. The small line above the heading.' } },
    { name: 'heading', type: 'text', label: 'Heading', required: true, maxLength: 140 },
    { name: 'intro', type: 'textarea', label: 'Intro', maxLength: 300, admin: { description: 'Optional. One or two sentences under the heading.' } },
    {
      name: 'tabs',
      type: 'array',
      label: 'Tabs',
      labels: { singular: 'Tab', plural: 'Tabs' },
      required: true,
      minRows: 2,
      maxRows: 4,
      admin: {
        description: 'One tab per reader group, left to right. The first tab is shown when the page opens.',
      },
      fields: [
        {
          name: 'label',
          type: 'text',
          label: 'Tab name',
          required: true,
          maxLength: 30,
          admin: { description: 'The reader group, for example Leadership, Operations or IT.' },
        },
        { name: 'title', type: 'text', label: 'Title', maxLength: 70, admin: { description: 'Optional. The heading inside the panel.' } },
        { name: 'intro', type: 'textarea', label: 'Intro', maxLength: 240, admin: { description: 'Optional. A short summary for this group.' } },
        {
          name: 'points',
          type: 'array',
          label: 'Points',
          labels: { singular: 'Point', plural: 'Points' },
          required: true,
          minRows: 2,
          maxRows: 5,
          admin: {
            description: 'One capability per line, stated as what the platform does. No stories or invented figures.',
          },
          fields: [{ name: 'text', type: 'text', label: 'Point', required: true, maxLength: 160 }],
        },
        {
          name: 'links',
          type: 'array',
          label: 'Links',
          labels: { singular: 'Link', plural: 'Links' },
          maxRows: 3,
          admin: { description: 'Optional. Shown under the intro.' },
          fields: [
            {
              type: 'row',
              fields: [
                { name: 'label', type: 'text', label: 'Link text', required: true, maxLength: 40, admin: { width: '40%' } },
                {
                  name: 'url',
                  type: 'text',
                  label: 'Link address (/page, #section or https://)',
                  required: true,
                  maxLength: 300,
                  validate: validateLinkUrl,
                  admin: { width: '60%' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}
