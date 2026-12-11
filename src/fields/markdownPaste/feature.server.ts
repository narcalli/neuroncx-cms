import { createServerFeature } from '@payloadcms/richtext-lexical'

/**
 * Converts Markdown pasted into the editor (plan.ts, Plugin.tsx). Used by the
 * customer story editor only (fields/storyLexical.ts).
 */
export const MarkdownPasteFeature = createServerFeature({
  key: 'markdownPaste',
  feature: {
    ClientFeature: '@/fields/markdownPaste/feature.client#MarkdownPasteFeatureClient',
  },
})
