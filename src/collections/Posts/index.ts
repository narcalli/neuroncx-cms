import type { CollectionConfig } from 'payload'

import {
  BlocksFeature,
  FixedToolbarFeature,
  HeadingFeature,
  HorizontalRuleFeature,
  InlineToolbarFeature,
  lexicalEditor,
} from '@payloadcms/richtext-lexical'

import { authenticated } from '../../access/authenticated'
import { authenticatedOrPublished } from '../../access/authenticatedOrPublished'
import { Banner } from '../../blocks/Banner/config'
import { Code } from '../../blocks/Code/config'
import { MediaBlock } from '../../blocks/MediaBlock/config'
import { generatePreviewPath } from '../../utilities/generatePreviewPath'
import { populateAuthors } from './hooks/populateAuthors'
import { revalidateDelete, revalidatePost } from './hooks/revalidatePost'

import {
  MetaDescriptionField,
  MetaImageField,
  MetaTitleField,
  OverviewField,
  PreviewField,
} from '@payloadcms/plugin-seo/fields'
import { INDUSTRY_OPTIONS } from '../../fields/industries'
import { noIndexField } from '../../fields/seo'
import { searchCheckField } from '../../fields/searchCheck'
import { slugField } from 'payload'
import { revalidateOnSite, revalidateOnSiteAfterDelete } from '../../hooks/revalidateOnSite'

// The post's page and the posts index, on the website.
const postPaths = (d: { slug?: string | null }) => [d.slug ? `/posts/${d.slug}` : null, '/posts']

export const Posts: CollectionConfig<'posts'> = {
  slug: 'posts',
  access: {
    create: authenticated,
    delete: authenticated,
    read: authenticatedOrPublished,
    update: authenticated,
  },
  // This config controls what's populated by default when a post is referenced
  // https://payloadcms.com/docs/queries/select#defaultpopulate-collection-config-property
  // Type safe if the collection slug generic is passed to `CollectionConfig` - `CollectionConfig<'posts'>
  defaultPopulate: {
    title: true,
    slug: true,
    categories: true,
    industry: true,
    publishedAt: true,
    meta: {
      image: true,
      description: true,
    },
  },
  admin: {
    defaultColumns: ['title', 'slug', 'updatedAt'],
    livePreview: {
      url: ({ data, req }) =>
        generatePreviewPath({
          slug: data?.slug,
          collection: 'posts',
          req,
        }),
    },
    preview: (data, { req }) =>
      generatePreviewPath({
        slug: data?.slug as string,
        collection: 'posts',
        req,
      }),
    useAsTitle: 'title',
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
    },
    {
      type: 'tabs',
      tabs: [
        {
          fields: [
            {
              name: 'heroImage',
              type: 'upload',
              label: 'Cover image',
              relationTo: 'media',
              admin: {
                description:
                  'Optional. Shown wide above the title, at 16:9: upload about 1600 by 900 so nothing is trimmed. Its alt text comes from the image in Media.',
              },
            },
            {
              name: 'intro',
              type: 'textarea',
              label: 'Intro',
              maxLength: 300,
              admin: {
                description: 'Optional. One or two sentences under the title. Left empty, the SEO description is used.',
              },
            },
            {
              name: 'keyFigures',
              type: 'array',
              label: 'Key figures',
              maxRows: 3,
              admin: {
                description: 'Optional. Up to 3 numbers shown in a row under the title, each with a short label.',
                initCollapsed: true,
              },
              fields: [
                {
                  type: 'row',
                  fields: [
                    { name: 'value', type: 'text', required: true, maxLength: 16, admin: { width: '30%', placeholder: '93%' } },
                    {
                      name: 'label',
                      type: 'text',
                      required: true,
                      maxLength: 90,
                      admin: { width: '70%', placeholder: 'Calls answered, up from 70%' },
                    },
                  ],
                },
              ],
            },
            {
              name: 'content',
              type: 'richText',
              editor: lexicalEditor({
                features: ({ rootFeatures }) => {
                  return [
                    ...rootFeatures,
                    HeadingFeature({ enabledHeadingSizes: ['h1', 'h2', 'h3', 'h4'] }),
                    BlocksFeature({ blocks: [Banner, Code, MediaBlock] }),
                    FixedToolbarFeature(),
                    InlineToolbarFeature(),
                    HorizontalRuleFeature(),
                  ]
                },
              }),
              label: false,
              required: true,
            },
          ],
          label: 'Content',
        },
        {
          fields: [
            {
              name: 'relatedPosts',
              type: 'relationship',
              label: 'Related articles (optional)',
              admin: {
                description:
                  'Up to 3. Left empty, the article shows related articles on its own: the same topic first, then the same industry.',
              },
              filterOptions: ({ id }) => {
                return {
                  id: {
                    not_in: [id],
                  },
                }
              },
              hasMany: true,
              maxRows: 3,
              relationTo: 'posts',
            },
          ],
          label: 'Meta',
        },
        {
          name: 'meta',
          label: 'SEO',
          fields: [
            OverviewField({
              titlePath: 'meta.title',
              descriptionPath: 'meta.description',
              imagePath: 'meta.image',
            }),
            MetaTitleField({
              hasGenerateFn: true,
            }),
            MetaImageField({
              relationTo: 'media',
            }),

            MetaDescriptionField({}),
            noIndexField(),
            PreviewField({
              // if the `generateUrl` function is configured
              hasGenerateFn: true,

              // field paths to match the target field for data
              titlePath: 'meta.title',
              descriptionPath: 'meta.description',
            }),
          ],
        },
      ],
    },
    // What search engines will see (fields/searchCheck.ts).
    searchCheckField(),
    // Top level so it really sits in the sidebar. It was inside the Meta tab,
    // which has no name, so the stored path is still `categories`. Kept as a
    // list (maxRows 1) so existing data and the archive block's filter still fit.
    {
      name: 'categories',
      type: 'relationship',
      label: 'Topic',
      admin: {
        position: 'sidebar',
        description: 'The main topic. It decides the topic page, the product link and related articles.',
      },
      hasMany: true,
      maxRows: 1,
      relationTo: 'categories',
    },
    {
      name: 'industry',
      type: 'select',
      label: 'Industry',
      options: INDUSTRY_OPTIONS,
      admin: {
        position: 'sidebar',
        description: 'Optional. Related articles fall back to this when no other article shares the topic.',
      },
    },
    {
      name: 'publishedAt',
      type: 'date',
      admin: {
        date: {
          pickerAppearance: 'dayAndTime',
        },
        position: 'sidebar',
      },
      hooks: {
        beforeChange: [
          ({ siblingData, value }) => {
            if (siblingData._status === 'published' && !value) {
              return new Date()
            }
            return value
          },
        ],
      },
    },
    {
      name: 'authors',
      type: 'relationship',
      admin: {
        position: 'sidebar',
      },
      hasMany: true,
      relationTo: 'users',
    },
    // This field is only used to populate the user data via the `populateAuthors` hook
    // This is because the `user` collection has access control locked to protect user privacy
    // GraphQL will also not return mutated user data that differs from the underlying schema
    {
      name: 'populatedAuthors',
      type: 'array',
      access: {
        update: () => false,
      },
      admin: {
        disabled: true,
        readOnly: true,
      },
      fields: [
        {
          name: 'id',
          type: 'text',
        },
        {
          name: 'name',
          type: 'text',
        },
      ],
    },
    slugField(),
  ],
  hooks: {
    afterChange: [revalidateOnSite('posts', postPaths), revalidatePost],
    afterRead: [populateAuthors],
    afterDelete: [revalidateOnSiteAfterDelete('posts', postPaths), revalidateDelete],
  },
  versions: {
    drafts: {
      autosave: {
        interval: 100, // We set this interval for optimal live preview
      },
      schedulePublish: true,
    },
  },
}
