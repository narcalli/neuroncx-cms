/**
 * Fills the Customers collection with a handful of anonymous placeholder
 * records, so the Customer Directory block's grid, filter pills and card
 * colour variety are actually visible on /customers. Real content gap, not a
 * code gap: the collection and the block both already support this, there
 * was just one record (ovum) to show.
 *
 * Every record here is anonymous (showName: false) and has no own page: the
 * minimum shape the as-built doc calls usable (an anonymisedName, a summary,
 * a sector). Nothing invents a named client; anonymisedName describes type
 * and scale only, the way the admin's own field guidance asks for.
 *
 * Also tags a sector onto the existing ovum record, which had none, so its
 * card gets an eyebrow too.
 *
 * Idempotent: running it again updates the same slugs instead of duplicating
 * them.
 *
 * Usage (from neuroncx-cms):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/seed-customer-directory-placeholders.ts
 *
 * Runs only against a database on this machine. Add --remote to run it
 * anywhere else; it says which database first.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import sharp from 'sharp'
import { getPayload } from 'payload'

import config from '../src/payload.config'

const say = (s: string) => fs.writeSync(1, s + '\n')
const url = process.env.DATABASE_URL || ''
const host = url.replace(/^mongodb(\+srv)?:\/\/([^@/]*@)?([^/?]+).*$/, '$3')
const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)

say(`Database: ${host || '(DATABASE_URL not set)'}`)
if (!local && !process.argv.includes('--remote')) {
  say('Refusing to run: this database is not on this machine. Add --remote to run it anyway.')
  process.exit(1)
}

type CardColour = 'navy' | 'slate' | 'crimson' | 'teal' | 'navyTeal' | 'ocean' | 'wash' | 'crimsonNavy'

const PLACEHOLDERS: {
  slug: string
  anonymisedName: string
  summary: string
  cardColour: CardColour
}[] = [
  {
    slug: 'placeholder-diagnostics-group',
    anonymisedName: 'A multi-branch diagnostics group in South India',
    summary: 'Enquiry capture and one booking desk across every lab branch.',
    cardColour: 'navy',
  },
  {
    slug: 'placeholder-pharmacy-chain',
    anonymisedName: 'A regional pharmacy chain',
    summary: 'Refill reminders that route to the nearest branch with stock.',
    cardColour: 'crimson',
  },
  {
    slug: 'placeholder-dental-network',
    anonymisedName: 'A dental clinic network',
    summary: 'Recall campaigns that target the clinics and weeks with open chairs.',
    cardColour: 'wash',
  },
  {
    slug: 'placeholder-eye-care-chain',
    anonymisedName: 'A specialty eye care chain',
    summary: 'Post-surgery follow-ups scheduled automatically from the procedure record.',
    cardColour: 'teal',
  },
  {
    slug: 'placeholder-hospital-group',
    anonymisedName: 'A mid-size hospital group',
    summary: 'Agent allocation and appointment booking across four branches.',
    cardColour: 'slate',
  },
]

/** A plain placeholder photo, since none of these clients have agreed to a real one. */
const drawPlaceholderPhoto = async (file: string) => {
  await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 60, g: 80, b: 110 } } })
    .composite([
      {
        input: { create: { width: 500, height: 90, channels: 3, background: { r: 255, g: 255, b: 255 } } },
        top: 180,
        left: 120,
      },
      {
        input: { create: { width: 320, height: 60, channels: 3, background: { r: 255, g: 255, b: 255 } } },
        top: 330,
        left: 120,
      },
    ])
    .png()
    .toFile(file)
}

const main = async () => {
  const payload = await getPayload({ config })

  const sectors = await payload.find({
    collection: 'sectors',
    limit: 10,
    depth: 0,
    overrideAccess: true,
  })
  const sectorIds = sectors.docs.map((s) => s.id)
  say(`Sectors found: ${sectors.docs.length}${sectors.docs.length ? ' (' + sectors.docs.map((s: any) => s.title || s.id).join(', ') + ')' : ''}`)
  if (!sectorIds.length) {
    say('No sectors exist yet, so the placeholders and ovum will have none. The grid and colours still work; the filter pills need at least two sectors to show at all.')
  }

  // One placeholder is marked Featured and given a photo, so the wide
  // FeaturedCard banner (and the gradient overlay on its photo) actually
  // renders too, not just the plain grid.
  const featuredSlug = PLACEHOLDERS[0].slug
  const found_media = await payload.find({
    collection: 'media',
    where: { filename: { like: 'customer-directory-placeholder-photo' } },
    limit: 1,
    overrideAccess: true,
  })
  let photoId = found_media.docs[0]?.id
  if (!photoId) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cust-dir-photo-'))
    const file = path.join(dir, 'customer-directory-placeholder-photo.png')
    await drawPlaceholderPhoto(file)
    const media = await payload.create({
      collection: 'media',
      data: { alt: 'Placeholder photo for the Customer Directory demo' },
      filePath: file,
      overrideAccess: true,
    })
    photoId = media.id
    fs.rmSync(dir, { recursive: true, force: true })
    say(`media: created placeholder photo -> ${photoId}`)
  }

  for (const [i, p] of PLACEHOLDERS.entries()) {
    const sector = sectorIds.length ? [sectorIds[i % sectorIds.length]] : []
    const isFeatured = p.slug === featuredSlug
    const data = {
      name: p.anonymisedName,
      anonymisedName: p.anonymisedName,
      summary: p.summary,
      showName: false,
      hasOwnPage: false,
      featured: isFeatured,
      status: 'active' as const,
      cardColour: p.cardColour,
      sectors: sector,
      _status: 'published' as const,
      ...(isFeatured ? { cardPhoto: photoId, cardPhotoAlt: 'Placeholder photo for the Customer Directory demo' } : {}),
    }

    const found = await payload.find({
      collection: 'customers',
      where: { slug: { equals: p.slug } },
      limit: 1,
      overrideAccess: true,
    })

    const doc = found.docs[0]
      ? await payload.update({ collection: 'customers', id: found.docs[0].id, data, draft: false, overrideAccess: true })
      : await payload.create({ collection: 'customers', data: { ...data, slug: p.slug }, draft: false, overrideAccess: true })

    say(`${found.docs[0] ? 'updated' : 'created'}: ${p.slug} -> ${doc.id}`)
  }

  // ovum had no sector; give it the first one found, so its own card gets an
  // eyebrow too. Left alone if there is still nothing to tag it with.
  if (sectorIds.length) {
    const ovum = await payload.find({
      collection: 'customers',
      where: { slug: { equals: 'ovum' } },
      limit: 1,
      overrideAccess: true,
    })
    if (ovum.docs[0] && !(ovum.docs[0] as any).sectors?.length) {
      await payload.update({
        collection: 'customers',
        id: ovum.docs[0].id,
        data: { sectors: [sectorIds[0]] },
        overrideAccess: true,
      })
      say('ovum: tagged with a sector (had none)')
    } else if (ovum.docs[0]) {
      say('ovum: already has a sector, left alone')
    } else {
      say('ovum: not found, nothing to tag')
    }
  }

  // Confirm the customers page's directory block is set to show the grid.
  const page = await payload.find({
    collection: 'pages',
    where: { slug: { equals: 'customers' } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  const layout = page.docs[0]?.layout as any[] | undefined
  const blockIndex = layout?.findIndex((b) => b.blockType === 'customerDirectory') ?? -1
  if (layout && blockIndex >= 0) {
    const block = layout[blockIndex]
    say(`customers page directory block (before): layout="${block.layout}", populateBy="${block.populateBy}", showFilters=${block.showFilters}`)
    if (block.layout !== 'featured') {
      const newLayout = [...layout]
      newLayout[blockIndex] = { ...block, layout: 'featured' }
      await payload.update({
        collection: 'pages',
        id: page.docs[0]!.id,
        data: { layout: newLayout } as never,
        overrideAccess: true,
        context: { disableRevalidate: true },
      })
      say('customers page directory block: layout set to "featured" (was "' + block.layout + '")')
    } else {
      say('customers page directory block: already "featured", left alone')
    }
  } else {
    say('customers page has no customerDirectory block found in its layout to report on.')
  }

  say('\nDone. Reload http://localhost:3000/customers locally to see it.')
}

main()
  .then(() => {
    process.exit(0)
  })
  .catch((err) => {
    say(`FAILED: ${(err as Error).stack || err}`)
    process.exit(1)
  })
