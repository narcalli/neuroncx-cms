/**
 * Checks that "Show real name" is enforced by the CMS itself. Creates test
 * customers through the Local API, then reads them the way a visitor would,
 * over the public REST and GraphQL APIs of a running CMS and through a page
 * block and a testimonial link, and checks what comes back. Deletes
 * everything it created at the end.
 *
 * Usage (from neuroncx-cms, with the CMS running on CMS_URL, default
 * http://localhost:3001):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/test-customer-clearance.ts
 *
 * Also checks that the client name and the admin title, which are for people
 * signed in to the CMS, never reach a visitor: not returned, not searchable,
 * not sortable. Visitor-side counts only look at the records made here, so
 * other customers in the database do not affect the result.
 *
 * Local database only: it refuses to run when DATABASE_URL is not on this
 * machine, because it creates and deletes records.
 */
import fs from 'fs'
import { getPayload } from 'payload'

import config from '../src/payload.config'
import { getRagSource, isRagSource } from '../src/rag/sources'

const CMS = (process.env.CMS_URL || 'http://localhost:3001').replace(/\/$/, '')
const out: string[] = []
let failures = 0
const check = (ok: boolean, what: string) => {
  if (!ok) failures++
  out.push(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`)
}

if (!/(localhost|127\.0\.0\.1)/.test(process.env.DATABASE_URL || '')) {
  fs.writeSync(1, 'Refusing to run: DATABASE_URL is not a local database.\n')
  process.exit(1)
}

const payload = await getPayload({ config })
const ctx = { disableRevalidate: true, skipRag: true }
const rich = (t: string) => ({
  root: { type: 'root', version: 1, direction: 'ltr', format: '', indent: 0, children: [{ type: 'paragraph', version: 1, direction: 'ltr', format: '', indent: 0, textFormat: 0, children: [{ type: 'text', version: 1, text: t, format: 0, detail: 0, mode: 'normal', style: '' }] }] },
})
const sector = (await payload.find({ collection: 'sectors', limit: 1, overrideAccess: true })).docs[0]
const product = (await payload.find({ collection: 'products', limit: 1, overrideAccess: true })).docs[0]
const media = (await payload.find({ collection: 'media', limit: 1, overrideAccess: true })).docs[0]

// Fields a visitor must never get for a customer with Show real name off.
const HIDDEN = ['image', 'description', 'heroHeading', 'heroSubheading', 'facts', 'story', 'whatTheyUse']
// Removed fields: the story fields the article replaced, and the profile
// facts the Facts strip replaced. Values saved before they were removed
// stay in the database, but must never be served.
const REMOVED = [
  'challengeEyebrow', 'challenge', 'approachEyebrow', 'approach', 'storySections', 'quotes', 'results',
  'city', 'locations', 'locationsLabel', 'since',
]
// GraphQL answers a group with an object even when it was dropped, with every
// field null, so an object counts only when something in it has a value.
const present = (v: unknown): boolean =>
  v != null &&
  !(Array.isArray(v) && v.length === 0) &&
  !(typeof v === 'object' && !Array.isArray(v) && !Object.values(v as object).some(present))

const base = (n: string) => ({
  name: `ZT ${n}`,
  slug: `zt-${n.toLowerCase()}`,
  anonymisedName: `A test organisation (${n})`,
  clientName: `ZT Client ${n}`,
  summary: 'What changed for them, in one line.',
  sectors: sector ? [sector.id] : [],
  products: product ? [product.id] : [],
  image: media?.id,
  facts: [{ label: 'City', value: 'Testpur' }],
  whatTheyUse: { heading: 'ZT tools' },
  description: rich('About the organisation.'),
  heroHeading: 'How they cut no-shows',
  heroSubheading: 'A subheading.',
  story: rich('The story as one article.'),
})
const created: { collection: 'customers' | 'pages'; id: string }[] = []
const make = async (data: any, draft = false) => {
  const doc = await payload.create({ collection: 'customers', data: draft ? data : { ...data, _status: 'published' }, draft, overrideAccess: true, context: ctx })
  created.push({ collection: 'customers', id: String(doc.id) })
  return doc
}
// The signed-in-only fields: absent, or null in GraphQL.
const noPrivate = (d: any) => d && d.clientName == null && d.adminTitle == null
const noSwitchFields = (d: any) => d && !('anonymisedName' in d && d.anonymisedName != null) && !('showName' in d && d.showName != null)

try {
  // Orders 1 and 2 put Named first; a sort by client name would put Anon first.
  const named = await make({ ...base('Named'), showName: true, hasOwnPage: true, status: 'active', order: 1 })
  const anon = await make({ ...base('Anon'), showName: false, hasOwnPage: false, status: 'active', order: 2 })
  await make({ ...base('Past'), showName: true, status: 'past' })
  await make({ ...base('Draft'), showName: true, status: 'active' }, true)

  out.push('Validation (publishing through the Local API):')
  const refused = async (data: any, what: string) => {
    try {
      await make({ ...base(what.replace(/\W/g, '')), ...data })
      check(false, `${what}: was accepted`)
    } catch (e: any) {
      const msg = JSON.stringify(e?.data?.errors || e.message)
      check(msg.includes('Turn on Show real name and add a hero heading'), `${what}: refused with "Turn on Show real name and add a hero heading..."`)
    }
  }
  await refused({ hasOwnPage: true, showName: false }, 'own page with Show real name off')
  await refused({ hasOwnPage: true, showName: true, heroHeading: '' }, 'own page without a hero heading')

  // Public REST, as a visitor. Only the records made here are counted.
  const ours = new Set(created.map((c) => c.id))
  const mine = (docs: any[] = []) => docs.filter((d) => ours.has(String(d.id)))
  const restAll = await (await fetch(`${CMS}/api/customers?limit=500&depth=1`)).json()
  const rest = { docs: mine(restAll.docs) }
  const find = (id: string) => rest.docs.find((d: any) => d.id === id)
  out.push(`Public REST /api/customers (visitor): ${rest.docs.length} test records returned: ${rest.docs.map((d: any) => d.name).join(' | ')}`)
  check(rest.docs.length === 2, 'past and draft customers not returned (2 of 4)')
  for (const d of rest.docs) check(noSwitchFields(d), `"${d.name}": no anonymisedName and no showName`)
  check(restAll.docs.every(noPrivate), 'REST: no clientName and no adminTitle on any customer')

  const n = find(String(named.id))
  check(n?.name === 'ZT Named' && n?.slug === 'zt-named' && n?.hasOwnPage === true, 'Show real name on: real name, slug and own page')
  check(present(n?.image) && present(n?.heroHeading), 'Show real name on: logo and hero heading')
  check(n?.facts?.[0]?.value === 'Testpur' && n?.whatTheyUse?.heading === 'ZT tools' && present(n?.description), 'Show real name on: facts, What they use headings and description')
  check(present(n?.story), 'Show real name on: the story article is served')

  const a = find(String(anon.id))
  check(a?.name === 'A test organisation (Anon)', `Show real name off: anonymised name ("${a?.name}")`)
  check(a?.slug == null && a?.hasOwnPage === false, 'Show real name off: no slug, no own page')
  const leaked = HIDDEN.filter((k) => present(a?.[k]))
  check(leaked.length === 0, `Show real name off: none of the hidden fields${leaked.length ? ` (leaked: ${leaked.join(', ')})` : ''}`)

  // Searching or sorting by a hidden field must not reveal anything.
  const count = async (q: string) => (await (await fetch(`${CMS}/api/customers?${q}`)).json()).totalDocs
  check((await count('where[name][like]=ZT Anon')) === 0, 'searching a Show-real-name-off customer by real name finds nothing')
  check((await count('where[slug][equals]=zt-anon')) === 0, 'looking up a Show-real-name-off customer by slug finds nothing')
  check((await count('where[name][equals]=ZT Named')) === 1, 'searching a named customer by name still works')
  const sorted = await (await fetch(`${CMS}/api/customers?sort=-name&limit=500`)).json()
  check(mine(sorted.docs).length === 2, 'sorting by a hidden field is ignored, not an error')

  // The signed-in-only fields cannot be searched or sorted on by a visitor.
  const refusedOrEmpty = async (q: string) => {
    const res = await fetch(`${CMS}/api/customers?${q}`)
    const body = await res.json().catch(() => ({}))
    return !res.ok || (body.totalDocs === 0 && !(body.docs || []).length)
  }
  check(await refusedOrEmpty('where[clientName][equals]=ZT Client Named'), 'searching by clientName is refused')
  check(await refusedOrEmpty('where[clientName][like]=ZT Client'), 'a partial search by clientName is refused')
  check(await refusedOrEmpty('where[adminTitle][like]=ZT Client'), 'searching by adminTitle is refused')
  check(await refusedOrEmpty('where[or][0][name][equals]=nothing-matches&where[or][1][clientName][like]=ZT'), 'clientName inside an or is refused')
  for (const key of ['clientName', '-clientName', 'adminTitle', '-adminTitle']) {
    const res = await fetch(`${CMS}/api/customers?sort=${key}&limit=500`)
    const order = mine((await res.json().catch(() => ({}))).docs).map((d: any) => d.id)
    check(res.ok && order.join() === [String(named.id), String(anon.id)].join(), `sort=${key} is ignored (default order kept)`)
  }

  // Public GraphQL, as a visitor.
  const gql = await (
    await fetch(`${CMS}/api/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '{ Customers(limit: 500) { docs { id name clientName adminTitle slug hasOwnPage anonymisedName showName facts { label value } whatTheyUse { heading } image { id } heroHeading story description } } }' }),
    })
  ).json()
  const gAll = gql?.data?.Customers?.docs || []
  const g = mine(gAll)
  out.push(`Public GraphQL Customers (visitor): ${g.length} returned: ${g.map((d: any) => d.name).join(' | ')}${gql.errors ? ` | errors: ${JSON.stringify(gql.errors).slice(0, 200)}` : ''}`)
  const gn = g.find((d: any) => d.id === String(named.id))
  const ga = g.find((d: any) => d.id === String(anon.id))
  check(g.length === 2, 'GraphQL: past and draft customers not returned')
  check(gAll.length > 0 && gAll.every(noPrivate), 'GraphQL: clientName and adminTitle null on every customer')
  const gqlWhere = await (
    await fetch(`${CMS}/api/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '{ Customers(where: { clientName: { like: "ZT Client" } }) { docs { id } } }' }),
    })
  ).json()
  check(Boolean(gqlWhere.errors) || !(gqlWhere.data?.Customers?.docs || []).length, 'GraphQL: searching by clientName is refused')
  check(g.every(noSwitchFields), 'GraphQL: anonymisedName and showName null on every entry')
  check(gn?.name === 'ZT Named' && gn?.slug === 'zt-named' && present(gn?.image) && present(gn?.story), 'GraphQL Show real name on: real name, slug, logo and story')
  check(!gql.errors, `GraphQL: the query runs without errors${gql.errors ? `: ${JSON.stringify(gql.errors).slice(0, 160)}` : ''}`)
  check(ga?.name === 'A test organisation (Anon)' && ga?.slug == null && ga?.hasOwnPage === false && HIDDEN.every((k) => !present(ga?.[k])), 'GraphQL Show real name off: anonymised, none of the hidden fields')

  // Customers pulled into a page through a block and a testimonial link.
  const page = await payload.create({ collection: 'pages', overrideAccess: true, context: ctx, data: { title: 'ZT clearance page', slug: 'zt-clearance-page', _status: 'published', hero: { type: 'none' }, layout: [
    { blockType: 'caseStudyGrid', populateBy: 'selection', selectedDocs: [anon.id, named.id] },
    { blockType: 'testimonial', layout: 'carousel', quotes: [
      { quote: 'Typed quote one', attributionName: 'Someone', organisation: 'Org', linkedStory: anon.id },
      { quote: 'Typed quote two', attributionName: 'Someone else', organisation: 'Org', linkedStory: named.id },
    ] },
  ] } as any })
  created.push({ collection: 'pages', id: String(page.id) })
  const pr = await (await fetch(`${CMS}/api/pages?where[slug][equals]=zt-clearance-page&depth=2`)).json()
  const lay = pr.docs?.[0]?.layout || []
  const [gridAnon, gridNamed] = lay[0]?.selectedDocs || []
  const [linkAnon, linkNamed] = (lay[1]?.quotes || []).map((q: any) => q.linkedStory)
  out.push(`Through a page (visitor, REST depth 2): grid sees "${gridAnon?.name}" and "${gridNamed?.name}"; testimonial links see "${linkAnon?.name}" and "${linkNamed?.name}"`)
  check(gridAnon?.name === 'A test organisation (Anon)' && gridAnon?.slug == null && HIDDEN.every((k) => !present(gridAnon?.[k])) && noSwitchFields(gridAnon), 'page block, Show real name off: anonymised and stripped')
  check(gridNamed?.name === 'ZT Named' && present(gridNamed?.story) && noSwitchFields(gridNamed), 'page block, Show real name on: everything, minus the switch fields')
  check(linkAnon?.name === 'A test organisation (Anon)' && linkAnon?.hasOwnPage === false && noSwitchFields(linkAnon), 'testimonial link, Show real name off: anonymised, no own page')
  check(linkNamed?.name === 'ZT Named' && linkNamed?.hasOwnPage === true && noSwitchFields(linkNamed), 'testimonial link, Show real name on: real name, own page')
  check([gridAnon, gridNamed, linkAnon, linkNamed].every(noPrivate), 'page block and testimonial links: no clientName and no adminTitle')

  // The knowledge base, the NCX sync and the WhatsApp bot. Customers are not
  // a source of their own; a customer only reaches the knowledge base as a
  // name on an entry that links to it (micro apps resolve their customers).
  out.push('Knowledge base, NCX sync and bot:')
  check(!isRagSource('customers'), 'customers are not synced to the knowledge base on their own')
  // With the bot's own key, so the request gets past the key check to the collection lookup.
  const waKey = process.env.WA_API_KEY || ''
  const wa = await fetch(`${CMS}/api/wa/customers`, { headers: { 'x-api-key': waKey } })
  check(Boolean(waKey) && wa.status === 404, `the WhatsApp bot endpoint has no customers menu (status ${wa.status}${waKey ? '' : ', WA_API_KEY not set'})`)
  // Worst case: the linked customers arrive fully read through the Local API,
  // client name and admin title included. The serializer must still send only
  // the names a visitor sees.
  const microApps = getRagSource('microApps')
  const fullRead = async (id: string | number) =>
    payload.findByID({ collection: 'customers', id, overrideAccess: true, depth: 0 })
  const entryDoc = {
    id: 'zt-kb-entry',
    name: 'ZT knowledge base entry',
    status: 'live',
    _status: 'published',
    customers: [await fullRead(named.id), await fullRead(anon.id)],
  }
  check(Boolean((entryDoc.customers[0] as any).clientName), 'the stand-in entry carries a client name, so the next checks mean something')
  const sections = microApps?.serialize ? await microApps.serialize(payload, entryDoc) : []
  const sent = JSON.stringify(sections)
  const title = microApps ? microApps.titleOf(entryDoc) + microApps.urlOf(entryDoc) : ''
  check(sent.includes('ZT Named') && sent.includes('A test organisation (Anon)'), 'the linked customers are sent, by the names a visitor sees')
  check(!/ZT Client/.test(sent + title), 'no client name or admin title in what the knowledge base receives')
  check(!sent.includes('ZT Anon'), 'no real name of a Show-real-name-off customer either')

  // The removed fields: a value saved before they were removed is still in
  // the database, but is never served, to a visitor or to the admin.
  out.push('Removed fields:')
  const model0 = (payload.db as any).collections.customers
  await model0.updateOne(
    { _id: named.id },
    { $set: { challenge: rich('Stale challenge ZTSTALE.'), quotes: [{ quote: 'Stale quote ZTSTALE.', person: 'X' }], results: [{ metric: 'Stale ZTSTALE', value: '1' }], challengeEyebrow: 'ZTSTALE', city: 'ZTSTALE', locations: 99, locationsLabel: 'ZTSTALE', since: 1999 } },
  )
  const staleRest = await (await fetch(`${CMS}/api/customers/${named.id}?depth=1`)).text()
  const staleLocal = JSON.stringify(await payload.findByID({ collection: 'customers', id: named.id, overrideAccess: true }))
  check(!staleRest.includes('ZTSTALE') && REMOVED.every((k) => !staleRest.includes(`"${k}"`)), 'a visitor never receives a stored value of a removed field')
  check(!staleLocal.includes('ZTSTALE'), 'the admin and scripts never receive one either')

  // Server-side code still gets the record as saved.
  const raw = (await payload.find({ collection: 'customers', where: { slug: { equals: 'zt-anon' } }, overrideAccess: true })).docs[0] as any
  check(raw?.name === 'ZT Anon' && raw?.showName === false && raw?.anonymisedName && raw?.clientName === 'ZT Client Anon', 'Local API (scripts, admin): the record as saved, client name included')

  // The admin title: the client name, otherwise the name; kept on saves that
  // do not touch either; worked out on read for a record saved before it existed.
  out.push('Admin title (Local API):')
  check(raw?.adminTitle === 'ZT Client Anon', `set from the client name ("${raw?.adminTitle}")`)
  const plain = await make({ ...base('Title'), clientName: null, showName: true, status: 'active' })
  check(plain.adminTitle === 'ZT Title', `no client name: set from the name ("${plain.adminTitle}")`)
  const upd = (id: string | number, data: any) => payload.update({ collection: 'customers', id, data, overrideAccess: true, context: ctx })
  check((await upd(plain.id, { order: 7 })).adminTitle === 'ZT Title', 'a save that changes neither name keeps it')
  check((await upd(plain.id, { clientName: 'ZT Client Later' })).adminTitle === 'ZT Client Later', 'adding a client name updates it')
  check((await upd(plain.id, { clientName: '' })).adminTitle === 'ZT Title', 'clearing the client name goes back to the name')
  check((await upd(plain.id, { adminTitle: 'Typed by hand' } as any)).adminTitle === 'ZT Title', 'a value sent for it is replaced')
  const model = (payload.db as any).collections.customers
  await model.updateOne({ _id: plain.id }, { $unset: { adminTitle: 1 } })
  const unsaved = await payload.findByID({ collection: 'customers', id: plain.id, overrideAccess: true })
  const stored = (await model.findOne({ _id: plain.id }).lean())?.adminTitle
  check(stored === undefined && unsaved.adminTitle === 'ZT Title', 'a record never re-saved still reads with a title, not a blank')

  // The story article: empty when a customer is created, and nothing is added on save.
  out.push('Story article (Local API):')
  const storyField = (payload.collections as any).customers.config.flattenedFields.find((f: any) => f.name === 'story')
  check(Boolean(storyField) && storyField.type === 'richText' && storyField.defaultValue === undefined, 'the story field has no default value')
  const { story: _unused, ...withoutStory } = base('Empty')
  const fresh = await make({ ...withoutStory, showName: true, status: 'active' })
  const isEmpty = (v: any) => v == null || !(v?.root?.children || []).length
  check(isEmpty(fresh.story), 'a new customer starts with an empty story')
  const resaved = await upd(fresh.id, { order: 9 })
  const resavedAgain = await upd(fresh.id, { summary: 'Saved again with a different summary.' })
  check(isEmpty(resaved.story) && isEmpty(resavedAgain.story), 'saving an existing customer leaves its story empty')
} finally {
  for (const r of created.reverse()) await payload.delete({ collection: r.collection, id: r.id, overrideAccess: true, context: ctx }).catch(() => {})
  out.push(`Cleanup: deleted ${created.length} test records`)
}

out.push(failures ? `${failures} check(s) FAILED` : 'All checks passed')
fs.writeSync(1, out.join('\n') + '\n')
process.exit(failures ? 1 : 0)
