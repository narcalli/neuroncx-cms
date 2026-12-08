/**
 * Creates the Company page draft (Pages, slug company) from the approved
 * company page copy, the eight company blocks in reading order followed by
 * the Agentic Closing CTA:
 *
 *   companyRecordHero, companyStatementPanel, companyPillarCards,
 *   companyApproachRows, companyIndustryBanner, companyCaseCards,
 *   companyFounderCard, companyCareersSplit, agenticClosing
 *
 * agenticClosing is the closer on purpose: the statement panel is navy by
 * design and spends the page's one highlight, so closingCta would paint a
 * second navy panel and expandingCardCta would be refused on save.
 *
 * Every word and every alt text comes from the reference page at
 * neuroncx-website/docs/reference/company-page.html. Each upload field is
 * filled from the media library by file name, so a photo that has already
 * been uploaded is attached; one that has not is left empty with its alt
 * text already in place, ready for a hand upload.
 *
 * Saved as a draft. Nothing is published. Values are checked against their
 * limits and the plain text rule first. Local only.
 *
 * Usage (from neuroncx-cms):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/seed-company-page.ts
 */
import fs from 'fs'
import { getPayload } from 'payload'

import config from '../src/payload.config'
import { plainTextProblem } from '../src/fields/validators/plainText'

const say = (s = '') => fs.writeSync(1, s + '\n')
if (!/127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL || '')) {
  say('Refusing to run: this database is not on this machine.')
  process.exit(1)
}

const problems: string[] = []
const check = (where: string, value: string, max: number) => {
  if (value.length > max) problems.push(`${where}: ${value.length} of ${max} characters`)
  const problem = plainTextProblem(value)
  if (problem) problems.push(`${where}: ${problem}`)
  return value
}

const HERO = {
  blockType: 'companyRecordHero',
  eyebrow: check('hero.eyebrow', 'About NeuronCx', 60),
  heading: check('hero.heading', 'An agentic CRM harness,', 120),
  headingAccent: check('hero.headingAccent', 'built around one customer record.', 80),
  lede: check(
    'hero.lede',
    'NeuronCx brings CRM, omnichannel customer engagement and marketing automation onto a single record, so every channel, agent and campaign works from the same facts instead of its own silo.',
    320,
  ),
  buttons: [
    { label: check('hero.buttons.0.label', 'Explore the platform', 28), url: '#build', style: 'primary' },
    { label: check('hero.buttons.1.label', 'How it works', 28), url: '#approach', style: 'secondary' },
  ],
  imageAlt: check('hero.imageAlt', 'Team reviewing customer data together', 160),
  badge: {
    title: check('hero.badge.title', 'Record synced', 40),
    line: check('hero.badge.line', 'Same data, every channel', 60),
  },
  facts: [
    { label: check('hero.facts.0.label', 'Entity', 30), value: check('hero.facts.0.value', 'Neuron Cognitive OPC Pvt Ltd', 60) },
    { label: check('hero.facts.1.label', 'Founded', 30), value: check('hero.facts.1.value', '2018', 60) },
    { label: check('hero.facts.2.label', 'Headquarters', 30), value: check('hero.facts.2.value', 'India', 60) },
    { label: check('hero.facts.3.label', 'Category', 30), value: check('hero.facts.3.value', 'AI-native CRM & CX platform', 60) },
  ],
}

const STATEMENT = {
  blockType: 'companyStatementPanel',
  eyebrow: check('statement.eyebrow', 'What we are', 60),
  heading: check(
    'statement.heading',
    'CRM, customer experience and marketing automation, run from the same record.',
    160,
  ),
  lede: check(
    'statement.lede',
    'Most platforms make you stitch a CRM, a chat tool and a campaign engine together after the fact. NeuronCx starts from one customer record and builds outward: the same data a service agent sees on a call is what a WhatsApp bot answers from and what a campaign targets on next.',
    480,
  ),
  imageAlt: check('statement.imageAlt', 'Team working from a shared customer record', 160),
  imageSide: 'right',
}

const PILLARS = {
  blockType: 'companyPillarCards',
  eyebrow: check('pillars.eyebrow', 'What we build', 60),
  heading: check('pillars.heading', 'One platform, four ways of acting on your customer data', 140),
  lede: check(
    'pillars.lede',
    'Each pillar reads and writes to the same record, so a conversation started on one channel continues correctly on the next.',
    320,
  ),
  showNumbers: true,
  cards: [
    {
      title: check('pillars.0.title', 'CRM', 50),
      text: check('pillars.0.text', 'A customer record built for B2C operations, holding multiple concurrent prospects and transactions per customer.', 220),
      imageAlt: check('pillars.0.imageAlt', 'Customer data dashboard', 160),
    },
    {
      title: check('pillars.1.title', 'Omnichannel CX', 50),
      text: check('pillars.1.text', 'WhatsApp, voice and web chat handled by the same conversational layer, each writing back to the one record.', 220),
      imageAlt: check('pillars.1.imageAlt', 'Support agent on a call', 160),
    },
    {
      title: check('pillars.2.title', 'Marketing automation', 50),
      text: check('pillars.2.text', 'Segments, consent and campaign timing driven from live customer data, not a separate export that goes stale.', 220),
      imageAlt: check('pillars.2.imageAlt', 'Marketing analytics on screen', 160),
    },
    {
      title: check('pillars.3.title', 'Call quality & agent skills', 50),
      text: check('pillars.3.text', 'Every call assessed against your own quality rubric, surfacing coaching points instead of a manually sampled few.', 220),
      imageAlt: check('pillars.3.imageAlt', 'Team reviewing call quality scores', 160),
    },
  ],
}

const APPROACH = {
  blockType: 'companyApproachRows',
  eyebrow: check('approach.eyebrow', 'How we work', 60),
  heading: check('approach.heading', 'Three decisions that shape every deployment', 140),
  rows: [
    {
      index: check('approach.0.index', '01 Grounded', 40),
      title: check('approach.0.title', 'Grounded in your operating model', 80),
      text: check('approach.0.text', 'We map your services, locations and rules into a structured model specific to your business, so agents act with real authority instead of a generic script.', 320),
      imageAlt: check('approach.0.imageAlt', 'Structured data and architecture on screen', 160),
    },
    {
      index: check('approach.1.index', '02 Unified', 40),
      title: check('approach.1.title', 'One record, every channel', 80),
      text: check('approach.1.text', "A customer's history, consent and open transactions follow them across WhatsApp, voice, web chat and your own team's screens, with no channel holding its own separate truth.", 320),
      imageAlt: check('approach.1.imageAlt', 'Customer messaging on a phone', 160),
    },
    {
      index: check('approach.2.index', '03 Beyond SaaS', 40),
      title: check('approach.2.title', 'Start on SaaS, extend into your own cloud', 80),
      text: check('approach.2.text', 'Go live quickly on our platform, then move custom workflows and your data layer into your own private cloud as your requirements grow, under your own security and data rules.', 320),
      imageAlt: check('approach.2.imageAlt', 'Private cloud server infrastructure', 160),
    },
  ],
}

const INDUSTRIES = {
  blockType: 'companyIndustryBanner',
  eyebrow: check('industries.eyebrow', 'Who we work with', 60),
  heading: check('industries.heading', 'Built for B2C operations with high enquiry volume', 140),
  imageAlt: check('industries.imageAlt', 'Front desk team assisting customers', 160),
  chips: [
    { label: check('industries.chips.0', 'Diagnostics & healthcare', 40) },
    { label: check('industries.chips.1', 'Higher education', 40) },
    { label: check('industries.chips.2', 'Hospitality', 40) },
    { label: check('industries.chips.3', 'Wellness & specialty clinics', 40) },
    { label: check('industries.chips.4', 'Multi-location B2C services', 40) },
  ],
}

const CASES = {
  blockType: 'companyCaseCards',
  eyebrow: check('cases.eyebrow', 'Case studies', 60),
  heading: check('cases.heading', 'Deployments across diagnostics, education and hospitality', 140),
  challengeLabel: check('cases.challengeLabel', 'Challenge', 20),
  outcomeLabel: check('cases.outcomeLabel', 'Outcome', 20),
  disclosure: check(
    'cases.disclosure',
    'Client names withheld pending publication clearance; outcomes described reflect deployed capability.',
    240,
  ),
  // Addresses are left empty on purpose. The reference page points these at
  // /case-studies/..., which is not a route on this site: customer stories
  // live at /customers/[slug], and a customer with Show real name off has no
  // page of its own at all. The component hides a link unless it has both a
  // label and an address, so the wording waits here for a real destination.
  footerLink: { label: check('cases.footerLink.label', 'View all case studies', 30), url: '' },
  cards: [
    {
      tag: check('cases.0.tag', 'Diagnostics', 30),
      title: check('cases.0.title', 'A multi-centre diagnostic chain', 90),
      challenge: check('cases.0.challenge', 'Appointment enquiries arriving across WhatsApp, phone and walk-in, each handled separately.', 260),
      outcome: check('cases.0.outcome', 'One record per patient across every channel, with call quality scored on every call. Full metrics pending client clearance for publication.', 260),
      imageAlt: check('cases.0.imageAlt', 'Diagnostic chain front desk', 160),
      link: { label: check('cases.0.link.label', 'Read the case study', 30), url: '' },
    },
    {
      tag: check('cases.1.tag', 'Higher education', 30),
      title: check('cases.1.title', "A private university's admissions office", 90),
      challenge: check('cases.1.challenge', 'Admissions enquiries spread across a call centre, email and a campus visit desk.', 260),
      outcome: check('cases.1.outcome', 'A single applicant record from first enquiry to enrolment, with campaign follow-up driven by live status. Full metrics pending client clearance for publication.', 260),
      imageAlt: check('cases.1.imageAlt', 'University campus admissions', 160),
      link: { label: check('cases.1.link.label', 'Read the case study', 30), url: '' },
    },
    {
      tag: check('cases.2.tag', 'Hospitality', 30),
      title: check('cases.2.title', 'A multi-property hospitality group', 90),
      challenge: check('cases.2.challenge', 'Booking enquiries and guest requests split across properties with no shared guest history.', 260),
      outcome: check('cases.2.outcome', 'A shared guest record across properties, with concierge requests routed and tracked centrally. Full metrics pending client clearance for publication.', 260),
      imageAlt: check('cases.2.imageAlt', 'Hotel front desk hospitality', 160),
      link: { label: check('cases.2.link.label', 'Read the case study', 30), url: '' },
    },
  ],
}

const FOUNDER = {
  blockType: 'companyFounderCard',
  eyebrow: check('founder.eyebrow', 'Leadership', 60),
  heading: check('founder.heading', 'Founder-led, and close to every deployment', 140),
  photoAlt: check('founder.photoAlt', 'James Prince, founder of NeuronCx', 160),
  badge: check('founder.badge', 'Founder', 24),
  name: check('founder.name', 'James Prince', 60),
  role: check('founder.role', 'Founder, NeuronCx', 80),
  quickFacts: [
    { label: check('founder.facts.0', 'Founded 2018', 40) },
    { label: check('founder.facts.1', 'Bengaluru, India', 40) },
    { label: check('founder.facts.2', 'Founder-led', 40) },
  ],
  bio: check(
    'founder.bio',
    'James founded NeuronCx in 2018 to bring CRM, customer engagement and marketing automation onto a single customer record for B2C operations. He stays directly involved in deployment design across the client roster.',
    420,
  ),
  quote: {
    text: check(
      'founder.quote.text',
      'Most platforms stitch three tools together after the sale. We started from one customer record and built outward, so every channel finally agrees on the same facts.',
      320,
    ),
    attribution: check('founder.quote.attribution', 'James Prince, Founder', 80),
  },
  links: [
    { label: check('founder.links.0.label', 'LinkedIn', 20), url: 'https://linkedin.com/in/james-neuroncx', icon: 'link' },
    { label: check('founder.links.1.label', 'Email', 20), url: 'mailto:support@neuroncx.in', icon: 'email' },
  ],
}

const CAREERS = {
  blockType: 'companyCareersSplit',
  eyebrow: check('careers.eyebrow', 'Careers', 60),
  heading: check('careers.heading', 'Build the layer every channel runs on', 120),
  text: check(
    'careers.text',
    "We are a small team working close to real deployments, across prompt engineering, platform architecture, and client-facing solution design. If you would rather build the system of record than bolt another tool onto one, we would like to hear from you.",
    420,
  ),
  button: { label: check('careers.button.label', 'See open roles', 28), url: 'mailto:support@neuroncx.in' },
  imageAlt: check('careers.imageAlt', 'Team collaborating in the office', 160),
  imageSide: 'right',
}

/**
 * Which photo belongs in which field, by the name the file was given. The
 * files come from the reference page and keep their names through the upload,
 * so a media entry can be found again without storing an id here.
 */
const PHOTOS: { key: string; block: string; field: string; array?: string; index?: number }[] = [
  { key: 'about-hero-team', block: 'companyRecordHero', field: 'image' },
  { key: 'about-statement-team', block: 'companyStatementPanel', field: 'image' },
  { key: 'about-pillar-crm', block: 'companyPillarCards', array: 'cards', index: 0, field: 'image' },
  { key: 'about-pillar-cx', block: 'companyPillarCards', array: 'cards', index: 1, field: 'image' },
  { key: 'about-pillar-marketing', block: 'companyPillarCards', array: 'cards', index: 2, field: 'image' },
  { key: 'about-pillar-quality', block: 'companyPillarCards', array: 'cards', index: 3, field: 'image' },
  { key: 'about-approach-grounded', block: 'companyApproachRows', array: 'rows', index: 0, field: 'image' },
  { key: 'about-approach-unified', block: 'companyApproachRows', array: 'rows', index: 1, field: 'image' },
  { key: 'about-approach-cloud', block: 'companyApproachRows', array: 'rows', index: 2, field: 'image' },
  { key: 'about-industries-banner', block: 'companyIndustryBanner', field: 'image' },
  { key: 'about-case-diagnostics', block: 'companyCaseCards', array: 'cards', index: 0, field: 'image' },
  { key: 'about-case-university', block: 'companyCaseCards', array: 'cards', index: 1, field: 'image' },
  { key: 'about-case-hospitality', block: 'companyCaseCards', array: 'cards', index: 2, field: 'image' },
  { key: 'about-founder-placeholder', block: 'companyFounderCard', field: 'photo' },
  { key: 'about-careers-team', block: 'companyCareersSplit', field: 'image' },
]

/**
 * Fills each upload field with the matching entry already in the media
 * library, and leaves the field empty when that photo has not been uploaded
 * yet. Returns how many were attached.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const attachPhotos = async (payload: any, layout: any[]): Promise<number> => {
  const media = await payload.find({ collection: 'media', limit: 500, depth: 0, overrideAccess: true })
  let count = 0
  for (const spot of PHOTOS) {
    const doc = media.docs.find((d: { filename?: string }) => (d.filename ?? '').includes(spot.key))
    if (!doc) continue
    const block = layout.find((b) => b.blockType === spot.block)
    const holder = spot.array ? block?.[spot.array]?.[spot.index!] : block
    if (!holder) continue
    holder[spot.field] = doc.id
    count += 1
  }
  return count
}

const CLOSING = {
  blockType: 'agenticClosing',
  heading: check('closing.heading', 'See NeuronCx on your own customer data', 120),
  ctaLabel: check('closing.ctaLabel', 'Book a demo', 40),
  ctaUrl: 'mailto:support@neuroncx.in',
}

const run = async () => {
  if (problems.length) {
    say('Refusing to run, these values break their own rules:')
    for (const problem of problems) say(`  ${problem}`)
    process.exit(1)
  }

  const payload = await getPayload({ config })

  const existing = await payload.find({
    collection: 'pages',
    where: { slug: { equals: 'company' } },
    limit: 1,
    depth: 0,
    draft: true,
    overrideAccess: true,
  })
  if (existing.docs.length) {
    const doc = existing.docs[0] as any
    say(`A page with slug company already exists (id ${doc.id}, ${doc._status}, ${(doc.layout || []).length} blocks).`)
    say('Refusing to overwrite it. Remove it by hand first, or point this script at a different slug.')
    process.exit(1)
  }

  const layout = [HERO, STATEMENT, PILLARS, APPROACH, INDUSTRIES, CASES, FOUNDER, CAREERS, CLOSING]
  const attached = await attachPhotos(payload, layout)

  const created = await payload.create({
    collection: 'pages',
    draft: true,
    overrideAccess: true,
    // revalidatePage only acts on published docs, so a draft write is safe
    // today by accident. Say so outright, the way the other seed scripts do.
    context: { disableRevalidate: true },
    data: {
      title: 'Company',
      slug: 'company',
      _status: 'draft',
      hero: { type: 'none' },
      layout,
      meta: {
        title: 'Company | NeuronCx',
        description:
          'NeuronCx brings CRM, omnichannel customer engagement and marketing automation onto a single customer record for B2C operations.',
      },
    } as any,
  })

  say(`Created page ${created.id}, status ${(created as any)._status}, ${layout.length} blocks:`)
  for (const block of layout) say(`  ${block.blockType}`)
  say('')
  if (attached === PHOTOS.length) {
    say(`All ${attached} photos were already in the media library and are attached.`)
  } else {
    say(`${attached} of ${PHOTOS.length} photos attached from the media library.`)
    say('The rest are not there yet. Upload them and set the fields by hand:')
    say('  hero image, statement panel image, four pillar card images,')
    say('  three approach row images, industry banner image, three case card')
    say('  images, founder photo, careers split image. Fifteen in all.')
  }
  process.exit(0)
}

run().catch((error) => {
  say(String(error?.stack || error))
  process.exit(1)
})
