import type { Block } from 'payload'

export const ContactForm: Block = {
  slug: 'contactForm',
  interfaceName: 'ContactFormBlock',
  labels: { singular: 'Contact Form', plural: 'Contact Forms' },
  fields: [
    {
      name: 'layout',
      type: 'select',
      label: 'Layout',
      defaultValue: 'standard',
      options: [
        { label: 'Standard', value: 'standard' },
        { label: 'Split (navy left)', value: 'split' },
      ],
      admin: {
        description:
          'Split: the heading on a navy panel on the left and the form on grey on the right, edge to edge under the header. Best as the first block, with the page hero set to None.',
      },
    },
    { name: 'label', type: 'text', label: 'Small label above the heading', maxLength: 40 },
    { name: 'heading', type: 'text', label: 'Heading', maxLength: 140 },
    { name: 'intro', type: 'textarea', label: 'Intro line', maxLength: 300 },
    {
      name: 'buttonLabel',
      type: 'text',
      label: 'Button text',
      defaultValue: 'Submit enquiry',
      maxLength: 40,
    },
    {
      name: 'successMessage',
      type: 'textarea',
      label: 'Message shown after submitting',
      defaultValue: "Thanks, we've got your enquiry and will be in touch shortly.",
      maxLength: 200,
    },
    {
      name: 'showMessageField',
      type: 'checkbox',
      label: 'Include a free-text message field',
      defaultValue: true,
    },
  ],
}
