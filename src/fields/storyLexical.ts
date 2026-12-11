import {
  BlocksFeature,
  BoldFeature,
  EXPERIMENTAL_TableFeature,
  FixedToolbarFeature,
  HeadingFeature,
  ItalicFeature,
  lexicalEditor,
  OrderedListFeature,
  ParagraphFeature,
  UnorderedListFeature,
} from '@payloadcms/richtext-lexical'

import { MediaBlock } from '../blocks/MediaBlock/config'
import { StoryQuote } from '../blocks/StoryQuote/config'
import { StoryResults } from '../blocks/StoryResults/config'
import { StorySection } from '../blocks/StorySection/config'
import { siteLinkFeature } from './defaultLexical'
import { MarkdownPasteFeature } from './markdownPaste/feature.server'

/**
 * The editor for customer story text: H3 headings, bulleted and numbered
 * lists, bold, italic and links (same link settings as the rest of the site).
 * The fixed toolbar shows those options, so editors do not need shortcuts.
 * Everything else keeps the site default editor (defaultLexical.ts).
 */
export const storyLexical = lexicalEditor({
  features: [
    ParagraphFeature(),
    HeadingFeature({ enabledHeadingSizes: ['h3'] }),
    UnorderedListFeature(),
    OrderedListFeature(),
    BoldFeature(),
    ItalicFeature(),
    siteLinkFeature,
    FixedToolbarFeature(),
  ],
})

/**
 * The editor for a customer's whole story as one article: H2 to H5
 * headings, lists, bold, italic, links and tables, plus images (MediaBlock), a
 * Section heading (an H2 with an eyebrow), a Quote and a Results band. The
 * page lists plain H2s and Section headings in its "On this page" list.
 * Markdown pasted into it converts on the spot (markdownPaste/plan.ts).
 */
export const articleLexical = lexicalEditor({
  features: [
    ParagraphFeature(),
    HeadingFeature({ enabledHeadingSizes: ['h2', 'h3', 'h4', 'h5'] }),
    UnorderedListFeature(),
    OrderedListFeature(),
    BoldFeature(),
    ItalicFeature(),
    siteLinkFeature,
    BlocksFeature({ blocks: [StorySection, StoryQuote, StoryResults, MediaBlock] }),
    EXPERIMENTAL_TableFeature(),
    MarkdownPasteFeature(),
    FixedToolbarFeature(),
  ],
})
