import type {
  Access,
  CollectionAfterReadHook,
  CollectionBeforeOperationHook,
  CollectionConfig,
  FieldHook,
  PayloadRequest,
  Validate,
  Where,
} from 'payload'
import { checkbox as validateCheckbox, text as validateText } from 'payload/shared'

import { authenticated } from '../../access/authenticated'
import { isStaff } from '../../access/staff'
import { seoTab } from '../../fields/seo'
import { articleLexical, storyLexical } from '../../fields/storyLexical'
import { generatePreviewPath } from '../../utilities/generatePreviewPath'
import { byLinked, revalidateIndustriesShowing } from '../Sectors/revalidate'
import { revalidateOnSite, revalidateOnSiteAfterDelete } from '../../hooks/revalidateOnSite'

// The customer's case study page and the customers page, on the website.
const customerPaths = (d: { slug?: string | null }) => [d.slug ? `/customers/${d.slug}` : null, '/customers']

/**
 * Customers, with an optional case study page of their own at
 * /customers/[slug]. Replaces the old caseStudies collection.
 *
 * One switch, "Show real name", decides what the public sees. It is enforced
 * here, not only on the website: with it off, a visitor (or anyone reading
 * the public REST or GraphQL API) gets the anonymised name and none of the
 * identifying details. See stripForVisitors below.
 */

const ownPageRule: Validate = (value, options) => {
  const builtIn = validateCheckbox(value, options as any)
  if (builtIn !== true) return builtIn
  const data = options.data as { showName?: boolean; heroHeading?: string } | undefined
  if (value && (!data?.showName || !data?.heroHeading)) {
    return 'Turn on Show real name and add a hero heading before giving this customer its own page.'
  }
  return true
}

const slugRule: Validate = (value, options) => {
  const builtIn = validateText(value, options as any)
  if (builtIn !== true) return builtIn
  return typeof value === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value)
    ? true
    : 'Lowercase letters, numbers and single dashes only, for example ovum-hospitals.'
}

// The Story tab's fields only appear for a customer with its own page.
const whenOwnPage = { condition: (data: { hasOwnPage?: boolean }) => Boolean(data?.hasOwnPage) }

// Staff see everything. Visitors, and any other signed-in account, see
// published customers that are not marked past.
const publishedAndCurrent: Access = ({ req }) => {
  if (isStaff(req)) return true
  const where: Where = {
    and: [{ _status: { equals: 'published' } }, { status: { not_equals: 'past' } }],
  }
  return where
}

/**
 * What a visitor receives. Runs on every read without a logged-in user over
 * the REST or GraphQL API, including when a customer is pulled into a page
 * through a block. The Local API (server-side scripts and jobs) gets the
 * document as saved, so a script that reads and writes back cannot lose
 * data; anything that publishes from the Local API must strip it itself.
 */
export const stripForVisitors = (input: Record<string, any>) => {
  const doc: Record<string, any> = { ...input }
  const drop = (...keys: string[]) => keys.forEach((k) => delete doc[k])

  if (!doc.showName) {
    doc.name = doc.anonymisedName
    doc.slug = null
    doc.hasOwnPage = false
    // description ("About the organisation") is dropped too: it would name
    // the organisation even with the name hidden.
    // meta goes with them: an SEO title or description is written about the
    // client and would name them. Nothing is lost by dropping it, because a
    // customer with the name hidden has no page of its own to be found.
    // facts and whatTheyUse hold text written for the customer's own page.
    drop('image', 'description', 'heroHeading', 'heroSubheading', 'facts', 'story', 'whatTheyUse', 'meta')
  }

  drop('anonymisedName', 'showName')
  return doc
}

const realNameForVisitors: CollectionAfterReadHook = ({ doc, req }) => {
  if (isStaff(req) || req.payloadAPI === 'local') return doc
  return stripForVisitors(doc)
}

// Fields a visitor may not search or sort by while they are hidden. Without
// this, /api/customers?where[name][like]=Ovum would return the anonymised
// entry and so confirm that a client called Ovum exists.
const PROTECTED = new Set([
  'name', 'slug', 'anonymisedName', 'showName', 'description', 'image',
  'heroHeading', 'heroSubheading', 'facts', 'story', 'whatTheyUse', 'meta',
])
const touchesProtected = (where: unknown): boolean => {
  if (!where || typeof where !== 'object') return false
  return Object.entries(where as Record<string, unknown>).some(([key, value]) =>
    key === 'and' || key === 'or'
      ? Array.isArray(value) && value.some(touchesProtected)
      : PROTECTED.has(key.split('.')[0]),
  )
}

// For visitors: a search on a hidden field only matches customers with Show
// real name on, and sorting by a hidden field is ignored.
const noInferenceForVisitors: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if (isStaff(req) || req.payloadAPI === 'local' || (operation !== 'read' && operation !== 'count')) return args
  // A lookup by id has neither where nor sort; a list or count may have both.
  const a = args as { where?: Where; sort?: string | string[] }
  if (a.where && touchesProtected(a.where)) {
    a.where = { and: [a.where, { showName: { equals: true } }] }
  }
  if (a.sort) {
    const keys = (Array.isArray(a.sort) ? a.sort : String(a.sort).split(','))
      .map((k) => k.trim())
      .filter((k) => k && !PROTECTED.has(k.replace(/^-/, '').split('.')[0]))
    a.sort = keys.length ? keys : 'order'
  }
  return args
}

/**
 * The client name and the admin title are for CMS staff only (src/access/staff.ts).
 * Field read access leaves them out of every visitor read (REST,
 * GraphQL, populated relationships, page blocks) and Payload refuses a
 * visitor's where on them. It does not check sort, so that is dropped here.
 */
const signedIn = ({ req }: { req: PayloadRequest }): boolean => isStaff(req)
const PRIVATE = new Set(['clientName', 'adminTitle'])

const noPrivateSortForVisitors: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if (isStaff(req) || req.payloadAPI === 'local' || operation !== 'read') return args
  const a = args as { sort?: string | string[] }
  if (a.sort) {
    const keys = (Array.isArray(a.sort) ? a.sort : String(a.sort).split(','))
      .map((k) => k.trim())
      .filter((k) => k && !PRIVATE.has(k.replace(/^-/, '').split('.')[0]))
    a.sort = keys.length ? keys : 'order'
  }
  return args
}

// The client name when there is one, otherwise the name. A value the request
// does not send is taken from the saved record, so a save that leaves both
// names alone keeps the title right.
const titleFrom = (data: Record<string, any> | undefined, saved?: Record<string, any>): string => {
  const pick = (k: string) => (data && k in data ? data[k] : saved?.[k])
  const client = typeof pick('clientName') === 'string' ? pick('clientName').trim() : ''
  return client || (typeof pick('name') === 'string' ? pick('name') : '')
}
const setAdminTitle: FieldHook = ({ siblingData, originalDoc }) => titleFrom(siblingData, originalDoc)
// A record saved before this field existed has no stored title. Work it out on
// read, so the admin never shows a blank one. Field hooks run before field
// access, so a visitor still never receives it.
const fillAdminTitle: FieldHook = ({ value, siblingData }) => value || titleFrom(siblingData)

export const Customers: CollectionConfig = {
  slug: 'customers',
  labels: { singular: 'Customer', plural: 'Customers' },
  access: {
    create: authenticated,
    delete: authenticated,
    read: publishedAndCurrent,
    update: authenticated,
  },
  admin: {
    useAsTitle: 'adminTitle',
    defaultColumns: ['adminTitle', 'name', 'status', 'showName', 'featured', 'updatedAt'],
    listSearchableFields: ['adminTitle', 'name', 'clientName'],
    group: 'Customers',
    description:
      "Customers and their case studies. A customer's real name, logo, quotes and figures only reach the public site when Show real name is on.",
    // Only a customer with its own page has anything to preview; without one
    // this opens the website's 404, same as visiting the page directly would.
    livePreview: {
      url: ({ data, req }) => generatePreviewPath({ slug: data?.slug, collection: 'customers', req }),
    },
    preview: (data, { req }) => generatePreviewPath({ slug: data?.slug as string, collection: 'customers', req }),
  },
  defaultSort: 'order',
  hooks: {
    beforeOperation: [noInferenceForVisitors, noPrivateSortForVisitors],
    afterRead: [realNameForVisitors],
    // The industry pages whose Industry customers section shows it.
    afterChange: [revalidateIndustriesShowing('industryCustomers', byLinked('sectors')), revalidateOnSite('customers', customerPaths)],
    afterDelete: [revalidateOnSiteAfterDelete('customers', customerPaths)],
  },
  versions: {
    drafts: {
      autosave: {
        interval: 100, // Short interval for responsive live preview, as on Pages.
      },
      schedulePublish: true,
    },
  },
  fields: [
    // The admin title: never shown to editors as a field, never served to visitors.
    {
      name: 'adminTitle',
      type: 'text',
      // Always worked out from the names, so anything sent for it is replaced.
      access: { read: signedIn },
      hooks: { beforeChange: [setAdminTitle], afterRead: [fillAdminTitle] },
      admin: { hidden: true },
    },
    // Sidebar
    {
      name: 'slug',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      validate: slugRule,
      admin: { position: 'sidebar', description: 'Used in the address, e.g. ovum for /customers/ovum.' },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'active',
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Pilot', value: 'pilot' },
        { label: 'Past', value: 'past' },
      ],
      admin: { position: 'sidebar' },
    },
    {
      name: 'showName',
      type: 'checkbox',
      label: 'Show real name',
      defaultValue: false,
      admin: { position: 'sidebar', description: 'Turn on only when the client has agreed to be named.' },
    },
    {
      name: 'sectors',
      type: 'relationship',
      relationTo: 'sectors',
      hasMany: true,
      admin: { position: 'sidebar', sortOptions: 'order' },
    },
    {
      name: 'featured',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        position: 'sidebar',
        description:
          'Shown as the large card on a customer directory set to Featured and grid: the first featured customer, one with its own page first; per sector when a sector filter is picked.',
      },
    },
    {
      name: 'order',
      type: 'number',
      defaultValue: 100,
      admin: { position: 'sidebar', description: 'Lower shows first.' },
    },
    {
      name: 'hasOwnPage',
      type: 'checkbox',
      label: 'Own page',
      defaultValue: false,
      validate: ownPageRule,
      admin: {
        position: 'sidebar',
        description: 'Gives this customer its own page. Only allowed when Show real name is on.',
      },
    },
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Card',
          fields: [
            {
              name: 'name',
              type: 'text',
              required: true,
              unique: true,
              maxLength: 120,
              admin: { description: "The client's real name." },
            },
            {
              name: 'clientName',
              type: 'text',
              label: 'Client name (internal)',
              maxLength: 120,
              access: { read: signedIn },
              admin: {
                description:
                  'Who this story is really about. Seen only by people signed in to the CMS: it is never sent to the website or any public API, and it is the title in this admin.',
              },
            },
            {
              name: 'anonymisedName',
              type: 'text',
              required: true,
              maxLength: 80,
              admin: {
                description:
                  'Shown wherever the name is not cleared. Describe type and scale, not identity, for example: A multi-specialty hospital chain in South India.',
              },
            },
            { name: 'tagline', type: 'text', maxLength: 60 },
            {
              name: 'summary',
              type: 'textarea',
              required: true,
              maxLength: 140,
              admin: { description: 'One line on what changed for them. Aim for 120 characters.' },
            },
            {
              name: 'image',
              type: 'upload',
              relationTo: 'media',
              label: 'Logo',
              admin: { description: 'Transparent PNG or SVG.' },
            },
            { name: 'logoScale', type: 'number', min: 50, max: 200, defaultValue: 100 },
            {
              type: 'collapsible',
              label: 'Story card',
              admin: {
                description:
                  'What this customer looks like on a card: a photo, a headline, and the challenge and outcome in a line each. These five are shown even when the real name is hidden, so write them so they describe the work and not the client.',
              },
              fields: [
                {
                  name: 'cardPhoto',
                  type: 'upload',
                  relationTo: 'media',
                  label: 'Photo',
                  admin: {
                    description:
                      'Not the logo. A general photograph, never the premises, the staff or anything else that would say who this is.',
                  },
                },
                { name: 'cardPhotoAlt', type: 'text', maxLength: 160, label: 'What the photo shows' },
                {
                  name: 'cardColour',
                  type: 'select',
                  label: 'Card colour',
                  defaultValue: 'auto',
                  options: [
                    { label: 'Automatic', value: 'auto' },
                    { label: 'Navy', value: 'navy' },
                    { label: 'Slate', value: 'slate' },
                    { label: 'Crimson', value: 'crimson' },
                    { label: 'Teal', value: 'teal' },
                    { label: 'Navy to teal', value: 'navyTeal' },
                    { label: 'Ocean', value: 'ocean' },
                    { label: 'Wash (light)', value: 'wash' },
                    { label: 'Crimson to navy', value: 'crimsonNavy' },
                  ],
                  admin: {
                    description:
                      'The gradient the card shows when there is no photo. Automatic takes navy, slate and crimson in turn by the card’s place, and navy on the featured card.',
                  },
                },
                {
                  name: 'cardTitle',
                  type: 'text',
                  maxLength: 90,
                  label: 'Headline',
                  admin: { description: 'What changed, in a few words, such as: One record across every branch.' },
                },
                {
                  name: 'cardChallenge',
                  type: 'textarea',
                  maxLength: 260,
                  label: 'Challenge',
                },
                {
                  name: 'cardOutcome',
                  type: 'textarea',
                  maxLength: 260,
                  label: 'Outcome',
                },
              ],
            },
          ],
        },
        {
          label: 'Profile',
          fields: [
            { name: 'description', type: 'richText', label: 'About the organisation', editor: storyLexical },
            // City, Locations, Sites word and Customer since were removed on
            // 11 Dec 2026: the Facts strip (Story tab) replaced them.
            { name: 'products', type: 'relationship', relationTo: 'products', hasMany: true, admin: { sortOptions: 'order' } },
            { name: 'integrations', type: 'relationship', relationTo: 'integrations', hasMany: true, admin: { sortOptions: 'order' } },
          ],
        },
        {
          label: 'Story',
          description: 'Only used when "Own page" is ticked in the sidebar.',
          fields: [
            { name: 'heroHeading', type: 'text', maxLength: 70, admin: whenOwnPage },
            { name: 'heroSubheading', type: 'textarea', maxLength: 200, admin: whenOwnPage },
            {
              name: 'heroBlend',
              type: 'checkbox',
              label: 'Blend hero image into background',
              defaultValue: false,
              admin: {
                ...whenOwnPage,
                description:
                  'For a transparent-background illustration or diagram, not a photograph. Drops the photo box and lets the image sit directly on the hero. Scale and offsets apply on desktop only; on phones the image always fits the screen width.',
              },
            },
            {
              type: 'row',
              admin: {
                condition: (data: { hasOwnPage?: boolean }, siblingData: { heroBlend?: boolean }) =>
                  Boolean(data?.hasOwnPage) && Boolean(siblingData?.heroBlend),
              },
              fields: [
                {
                  name: 'heroBlendScale',
                  type: 'number',
                  label: 'Scale (%)',
                  defaultValue: 100,
                  min: 50,
                  max: 150,
                  admin: { width: '33%' },
                },
                {
                  name: 'heroBlendOffsetX',
                  type: 'number',
                  label: 'Horizontal offset (%)',
                  defaultValue: 0,
                  min: -40,
                  max: 40,
                  admin: { width: '33%' },
                },
                {
                  name: 'heroBlendOffsetY',
                  type: 'number',
                  label: 'Vertical offset (%)',
                  defaultValue: 0,
                  min: -100,
                  max: 40,
                  admin: {
                    width: '33%',
                    description: 'Negative moves it up. It can go past the top of its slot, up toward the eyebrow line.',
                  },
                },
              ],
            },
            {
              // The strip under the hero. Shown only with at least one row that
              // has a value. Filled once from the Profile fields by
              // scripts/copy-customer-facts.ts; edited by hand after that.
              name: 'facts',
              type: 'array',
              label: 'Facts strip',
              labels: { singular: 'Fact', plural: 'Facts' },
              maxRows: 6,
              admin: {
                ...whenOwnPage,
                description:
                  'The figures under the hero, in this order: each number large, with its description under it. A number on its own is shown with commas (1200 shows as 1,200); anything else, such as 93%, 4x or 2014, is shown as typed. A row with no number is not shown, and with none the strip is not shown.',
              },
              fields: [
                {
                  type: 'row',
                  // The stored names are value and label from before the strip
                  // showed figures; only what the admin calls them changed.
                  fields: [
                    {
                      name: 'value',
                      type: 'text',
                      maxLength: 16,
                      label: 'Number',
                      admin: { width: '35%', description: 'Short, such as 93%, 4x or 1,200.' },
                    },
                    {
                      name: 'label',
                      type: 'text',
                      required: true,
                      maxLength: 60,
                      label: 'Description',
                      admin: { width: '65%', description: 'What the number counts, such as Calls answered, up from 70%.' },
                    },
                  ],
                },
              ],
            },
            {
              name: 'story',
              type: 'richText',
              editor: articleLexical,
              admin: {
                ...whenOwnPage,
                description:
                  'The whole story as one article. Use H2 for sections, or a Section heading block when a section needs an eyebrow; both appear in "On this page". H3 to H5 are smaller headings inside a section. Add Results, Quote, table and image blocks anywhere. Pasted Markdown converts as you paste: ## to ##### headings, lists, bold, italic, links, pipe tables, and > quotes into Quote blocks (inside a quote, lines "person:", "role:" and "photo:" with the file name of an image in Media fill those fields). The page shows the story once it has body text: headings alone are not shown.',
              },
            },
            {
              // The section under the story listing the customer's products and
              // integrations (chosen on the Profile tab). An empty heading
              // shows the default named in its description.
              name: 'whatTheyUse',
              type: 'group',
              label: 'What they use section',
              admin: {
                ...whenOwnPage,
                description: 'The products and integrations chosen on the Profile tab, shown under the story.',
              },
              fields: [
                { name: 'show', type: 'checkbox', label: 'Show this section', defaultValue: true },
                {
                  type: 'row',
                  admin: { condition: (_, siblingData) => siblingData?.show !== false },
                  fields: [
                    {
                      name: 'eyebrow',
                      type: 'text',
                      maxLength: 40,
                      admin: { width: '50%', description: 'The small line above the heading, such as Stack deployed. Empty shows none.' },
                    },
                    {
                      name: 'heading',
                      type: 'text',
                      maxLength: 60,
                      admin: { width: '50%', description: 'Empty shows: What they use' },
                    },
                  ],
                },
                {
                  type: 'row',
                  admin: { condition: (_, siblingData) => siblingData?.show !== false },
                  fields: [
                    {
                      name: 'productsHeading',
                      type: 'text',
                      maxLength: 40,
                      label: 'Products heading',
                      admin: { width: '50%', description: 'Empty shows: Products' },
                    },
                    {
                      name: 'integrationsHeading',
                      type: 'text',
                      maxLength: 40,
                      label: 'Integrations heading',
                      admin: { width: '50%', description: 'Empty shows: Integrations' },
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          ...seoTab(),
          description:
            'Only used when "Own page" is ticked: a customer without one has no page for a search engine to find. Dropped for a customer whose real name is hidden, because a title or description would name them.',
        },
      ],
    },
  ],
}
