// Reviewed meanings of retained APB fields, per vendor and software version; apb_catalog.source and
// .vocabulary.

import type { Bundle } from './bundle.js'
import type { Row } from './csv.js'
import { isObject, sortC, type JsonObject } from './json.js'
import { addressKey, entryAddress, entryPatterns, ruleLevels, type EntryAddress } from './rules.js'

export const UNKNOWN = 'unknown'

// The locations a request reads: var and varm both hold one value per feature.
export const READS: Record<string, string[]> = {
  obs: ['obs'],
  layers: ['layers'],
  var: ['var', 'varm'],
  varm: ['varm'],
}

// Accepted values per qualifier; a qualifier left out accepts any value.
export type Accepted = Record<string, string[]>

// Where an entry's field lives: by name, or by the column-name prefix it is found by.
export interface EntryReference {
  level: string
  location: string
  name: string | null
  table: string | null
  prefix: string | null
}

export interface Entry {
  entry_id: string
  software_version_pattern: string[]
  reference: EntryReference
  key: string
  kind: string
  qualifiers: Record<string, string>
}

// One access key of a set: the name callers ask by, standing for a kind and the qualifier values it
// fixes; a qualifier it does not fix stays open.
export interface Key {
  key: string
  kind: string
  fixed: Record<string, string>
  psi_ms: string[]
}

export interface Variant {
  level: string
  software_version_pattern: string
}

export interface VendorCatalogue {
  type: 'vendor'
  label: string
  software_name: string
  variants: Variant[]
  entries: Entry[]
}

export interface ProducerCatalogue {
  type: 'producer'
  label: string
  producer: string
  requires: string[]
  instruction: string | null
  entries: Entry[]
}

export interface AnnotationCatalogue {
  type: 'annotation'
  label: string
  convention: string
  entries: Entry[]
}

export type Source = VendorCatalogue | ProducerCatalogue | AnnotationCatalogue

// What one set's entries mean: its kinds, and the qualifiers that refine a kind, each with its
// admitted values; "unknown" is among the kinds and among every qualifier's values. `prefix` asks
// the set alone, as 'c:q_value'.
export interface SetVocabulary {
  prefix: string
  definition: string
  kind_definition: string
  kinds: Record<string, string>
  qualifiers: Record<string, { definition: string; values: Record<string, string> }>
}

// How strongly a consumer needs one meaning on one level: a field location and a key.
export interface RequirementRow {
  level: string
  location: string
  key: string
  requirement: string
}

// A request accepts one of the set's kinds, or none, and any subset of the qualifiers, each with
// admitted values; the kinds and every qualifier admit "unknown".
export function checkPredicate(vocabulary: SetVocabulary, kind: string | null, qualifiers: Accepted): void {
  if (kind !== null && !(kind in vocabulary.kinds)) {
    throw new Error(`the set does not admit the kind '${kind}'; kinds: ${sortC(Object.keys(vocabulary.kinds)).join(', ')}`)
  }
  for (const [name, accepted] of Object.entries(qualifiers)) {
    if (accepted.length === 0) throw new Error(`qualifier '${name}' accepts no value`)
    for (const value of accepted) checkValue(vocabulary, name, value)
  }
}

function checkValue(vocabulary: SetVocabulary, name: string, value: string): void {
  const qualifier = vocabulary.qualifiers[name]
  if (qualifier === undefined) {
    throw new Error(`unknown qualifier '${name}'; declared: ${sortC(Object.keys(vocabulary.qualifiers)).join(', ')}`)
  }
  if (!(value in qualifier.values)) {
    throw new Error(
      `qualifier '${name}' does not admit '${value}'; admitted: ${sortC(Object.keys(qualifier.values)).join(', ')}`,
    )
  }
}

export function referenceKey(reference: EntryReference): string {
  if (reference.name === null) throw new Error('the reference is not bound to a column')
  return addressKey(reference.location, reference.table, reference.name)
}

// A ";"-separated list of one CSV cell; none when the cell is empty.
function cellList(text: string, separator = ';'): string[] {
  return text === '' ? [] : text.split(separator)
}

// A catalog.csv row's entry id: its software, location and name joined by `/`.
function rowEntryId(row: Row): string {
  return `${row.software}/${row.location}/${row.name}`
}

// A row's qualifier and value as one record, empty when the row has neither; half a pair, a pair
// qualifying the kind, or a fixed other than true or false, or true without a qualifier, is refused.
function rowPair(label: string, row: Row): Record<string, string> {
  const { qualifier = '', value = '', fixed = '' } = row
  if ((qualifier === '') !== (value === '')) {
    throw new Error(`catalog.csv: ${label} has a qualifier and a value only together`)
  }
  if (qualifier === 'kind') throw new Error(`catalog.csv: ${label} qualifies the kind, which its kind column holds`)
  if ((fixed !== 'true' && fixed !== 'false') || (fixed === 'true' && qualifier === '')) {
    throw new Error(`catalog.csv: ${label} has fixed '${fixed}'; true on a row with a qualifier, else false`)
  }
  return qualifier === '' ? {} : { [qualifier]: value }
}

// A set's keys from its terms.csv rows, the catalogue's root: each key's kind and PSI-MS terms, the
// same on every row of the key, and the qualifier values it fixes, one row per value; a row with
// neither fixes none. apb-catalog checks the bundle's terms when it writes them.
function termKeys(name: string, rows: Row[]): Key[] {
  const grouped = new Map<string, Row[]>()
  for (const row of rows) grouped.set(row.key, [...(grouped.get(row.key) ?? []), row])
  return [...grouped].map(([key, found]) => {
    const one = (column: string): string[] => sortC([...new Set(found.map((row) => row[column] ?? ''))])
    const [kinds, terms] = [one('kind'), one('psi_ms')]
    const [kind] = kinds
    const [psi] = terms
    if (kind === undefined || psi === undefined || kinds.length !== 1 || terms.length !== 1) {
      throw new Error(
        `${name}: key '${key}' has the kinds ${kinds.join(', ')} and the PSI-MS terms ${terms.join(', ')}; every row of a key has one of each`,
      )
    }
    const fixed: Record<string, string> = {}
    for (const row of found) if (row.qualifier !== '') fixed[row.qualifier] = row.value
    return { key, kind, fixed, psi_ms: cellList(psi) }
  })
}

// The requirement rows of a set's terms.csv: one per term, a key at one location, that states one.
function termRequirements(rows: Row[]): RequirementRow[] {
  const found = new Map<string, RequirementRow>()
  for (const row of rows) {
    if (row.requirement === '') continue
    const [level = '', attribute = ''] = row.location.split('/')
    found.set(`${row.key}\x1f${row.location}`, { level, location: attribute, key: row.key, requirement: row.requirement })
  }
  return [...found.values()]
}

// Where an entry's field lives, from its id: a layer by its key, an obs or var column by its column,
// a varm column by table and column; an obs column ending in `*` is a prefix.
function addressReference(entryId: string, address: EntryAddress): EntryReference {
  const { level, attribute: location, key, column } = address
  const fail = (reason: string): never => {
    throw new Error(`${entryId}: ${reason}`)
  }
  if (location === 'layers') {
    if (key === '-' || column !== '-') fail('a layer names its key and no column')
    return { level, location, name: key, table: null, prefix: null }
  }
  if (column === '-') fail(`${location} names a column`)
  if (location === 'varm') {
    if (key === '-') fail('a varm column names its table as key')
    return { level, location, name: column, table: key, prefix: null }
  }
  if (key !== '-') fail(`${location} has no key`)
  if (!column.endsWith('*')) return { level, location, name: column, table: null, prefix: null }
  if (location !== 'obs') fail('a prefix names an obs column')
  return { level, location, name: null, table: null, prefix: column.slice(0, -1) }
}

// One entry from its catalog.csv rows, one per qualifier, with its key.
function rowEntry(bundle: Bundle, rows: Row[], address: EntryAddress, keys: Map<string, Key>): Entry {
  const [head] = rows
  const key = head === undefined ? undefined : keys.get(head.key)
  if (head === undefined || key === undefined) throw new Error(`${address.source}: a field has no key`)
  const id = rowEntryId(head)
  return {
    entry_id: id,
    software_version_pattern: entryPatterns(bundle, address),
    reference: addressReference(id, address),
    key: key.key,
    kind: key.kind,
    qualifiers: Object.assign({}, ...rows.map((row) => rowPair(id, row))) as Record<string, string>,
  }
}

// One catalogue per software of versions.csv, each reviewing every level the bundle's entries name
// for its versions, when the set has vendor entries; none otherwise.
function vendorCatalogues(bundle: Bundle, name: string, entries: Map<string, Entry[]>): VendorCatalogue[] {
  if (entries.size === 0) return []
  const variants = new Map<string, Variant[]>()
  for (const found of ruleLevels(bundle)) {
    const listed = variants.get(found.software_name) ?? []
    listed.push({ level: found.level, software_version_pattern: found.software_version_pattern })
    variants.set(found.software_name, listed)
  }
  const unknown = [...entries.keys()].filter((software) => !variants.has(software))
  if (unknown.length > 0) {
    throw new Error(`${name}: no packaged rule declares the software ${sortC(unknown).join(', ')}`)
  }
  return [...variants].map(([software, found]) => ({
    type: 'vendor',
    label: software,
    software_name: software,
    variants: found,
    entries: entries.get(software) ?? [],
  }))
}

// A set's vocabulary from its sets.csv row, its kinds, its qualifiers and their values.
function setVocabulary(head: Row, kinds: Row[], qualifierRows: Row[], values: Row[]): SetVocabulary {
  const qualifiers: SetVocabulary['qualifiers'] = {}
  for (const row of qualifierRows) qualifiers[row.qualifier] = { definition: row.definition, values: {} }
  for (const row of values) {
    const qualifier = qualifiers[row.qualifier]
    if (qualifier === undefined) throw new Error(`qualifier_values.csv defines '${row.value}' of no qualifier`)
    qualifier.values[row.value] = row.definition
  }
  return {
    prefix: head.prefix,
    definition: head.definition,
    kind_definition: head.kind_definition,
    kinds: Object.fromEntries(kinds.map((row) => [row.kind, row.definition])),
    qualifiers,
  }
}

interface DataPackage {
  version: string
  resources: { name: string; schema: { fields: { name: string }[] } }[]
}

// One catalogue table of the bundle, read once; its columns must be those datapackage.json declares.
function catalogueRows(bundle: Bundle, table: string): Row[] {
  return bundle.memo(`table:${table}`, () => {
    const found = bundle.csv('catalogues', `${table}.csv`)
    const datapackage = bundle.json('catalogues', 'datapackage.json') as unknown as DataPackage
    const resource = datapackage.resources.find((candidate) => candidate.name === table)
    const declared = resource?.schema.fields.map((field) => field.name) ?? []
    if (found.columns.join(',') !== declared.join(',')) {
      throw new Error(`${table}.csv has the columns ${found.columns.join(', ')}, not ${declared.join(', ')}`)
    }
    return found.rows
  })
}

// The entry with its reference bound to one level's column, its id naming that column.
export function boundEntry(entry: Entry, name: string): Entry {
  const entry_id = [...entry.entry_id.split('/').slice(0, 5), name].join('/')
  return { ...entry, entry_id, reference: { ...entry.reference, name, prefix: null } }
}

// The entries a vendor catalogue reviewed for one of its rule variants.
export function entriesFor(vendor: VendorCatalogue, variant: Variant): Entry[] {
  return vendor.entries.filter(
    (entry) =>
      entry.software_version_pattern.includes(variant.software_version_pattern) &&
      entry.reference.level === variant.level,
  )
}

// This entry on one level: itself, an entry of every level (`*`) taking that level in its reference
// and id, or null on another level.
function entryOn(entry: Entry, level: string): Entry | null {
  if (entry.reference.level === level) return entry
  if (entry.reference.level !== '*') return null
  const [source, version, , ...rest] = entry.entry_id.split('/')
  return { ...entry, entry_id: [source, version, level, ...rest].join('/'), reference: { ...entry.reference, level } }
}

// The entries a producer or annotation catalogue supplies on one level, those of every level included.
export function entriesOn(source: Source, level: string): Entry[] {
  return source.entries.flatMap((entry) => entryOn(entry, level) ?? [])
}

// Who an entry comes from: the software, an app, or `annotation:<convention>`, the first field of its id.
export function entrySource(entry: Entry): string {
  return entry.entry_id.split('/')[0] as string
}

// Whether a result's metadata records a producer's run.
export function producerRan(producer: ProducerCatalogue, metadata: JsonObject): boolean {
  let section: JsonObject = metadata
  for (const [depth, key] of producer.requires.entries()) {
    if (!(key in section)) return false
    if (depth === producer.requires.length - 1) break
    const next = section[key]
    if (!isObject(next)) return false
    section = next
  }
  return true
}

export function pendingReason(producer: ProducerCatalogue): string {
  return `${producer.producer} has not run on this result; ${producer.instruction}`
}

export function annotationApplies(annotation: AnnotationCatalogue, metadata: JsonObject): boolean {
  return annotation.convention in metadata
}

// Whether an entry on a requirement row's level answers the row.
export function rowDescribes(row: RequirementRow, entry: Entry): boolean {
  return (
    entry.reference.level === row.level &&
    (READS[row.location] ?? []).includes(entry.reference.location) &&
    entry.key === row.key
  )
}

// The qualifier values a request for a key accepts besides its kind: the values it fixes.
export function keyAccepted(key: Key): Accepted {
  return Object.fromEntries(Object.entries(key.fixed).map(([name, value]) => [name, [value]]))
}

interface ReviewedRule {
  catalogue: VendorCatalogue
  variant: Variant
}

// One packaged catalogue set: its vocabulary, vendor, producer and annotation catalogues and
// requirements, indexed by software and version. Producers hold the fields apps write after
// conversion and annotations the sample-annotation fields; both apply to every software version. A
// set made only of them has no vendor catalogue and needs no review.
export class CatalogueSet {
  readonly name: string
  readonly vocabulary: SetVocabulary
  readonly vocabulary_version: string
  readonly description: { purpose: string; used_by: string[] }
  readonly catalogues: VendorCatalogue[]
  readonly producers: ProducerCatalogue[]
  readonly annotations: AnnotationCatalogue[]
  readonly keys: Key[]
  readonly requirements: RequirementRow[]
  readonly #byVersion = new Map<string, ReviewedRule>()

  constructor(bundle: Bundle, name: string) {
    const rows = (table: string): Row[] => catalogueRows(bundle, table).filter((row) => row.set === name)
    const heads = rows('sets')
    const head = heads[0]
    if (heads.length !== 1 || head === undefined) {
      throw new Error(`unknown catalogue '${name}'; packaged: ${setNames(bundle).join(', ')}`)
    }
    const setVocab = setVocabulary(head, rows('kinds'), rows('qualifiers'), rows('qualifier_values'))
    const keys = termKeys(name, rows('terms'))
    const byKey = new Map(keys.map((key) => [key.key, key]))
    const bySource = new Map<string, Entry[]>()
    const fields = new Map<string, Row[]>()
    for (const row of rows('catalog')) {
      const field = JSON.stringify([rowEntryId(row), row.key])
      fields.set(field, [...(fields.get(field) ?? []), row])
    }
    for (const field of fields.values()) {
      const address = entryAddress(rowEntryId(field[0] as Row))
      const entry = rowEntry(bundle, field, address, byKey)
      bySource.set(address.source, [...(bySource.get(address.source) ?? []), entry])
    }
    const runs = rows('producers')
    const vendors = new Map<string, Entry[]>()
    const producers: ProducerCatalogue[] = []
    const annotations: AnnotationCatalogue[] = []
    for (const [source, entries] of bySource) {
      const run = runs.find((row) => row.producer === source)
      if (source.startsWith('annotation:')) {
        annotations.push({ type: 'annotation', label: source, convention: source.slice('annotation:'.length), entries })
      } else if (run !== undefined) {
        producers.push({
          type: 'producer',
          label: source,
          producer: source,
          requires: cellList(run.requires, '.'),
          instruction: run.instruction === '' ? null : run.instruction,
          entries,
        })
      } else vendors.set(source, entries)
    }
    const datapackage = bundle.json('catalogues', 'datapackage.json') as unknown as DataPackage
    this.name = name
    this.vocabulary = setVocab
    this.vocabulary_version = datapackage.version
    this.description = { purpose: head.purpose, used_by: cellList(head.used_by) }
    this.catalogues = vendorCatalogues(bundle, name, vendors)
    this.producers = producers
    this.annotations = annotations
    this.keys = keys
    this.requirements = termRequirements(rows('terms'))
    for (const row of this.requirements) this.key(row.key)
    for (const catalogue of this.catalogues) {
      for (const variant of catalogue.variants) {
        const key = [catalogue.software_name, variant.software_version_pattern, variant.level].join('\x1f')
        this.#byVersion.set(key, { catalogue, variant })
      }
    }
  }

  // Every catalogue of the set: vendor, producer and annotation.
  sources(): Source[] {
    return [...this.catalogues, ...this.producers, ...this.annotations]
  }

  // The rule reviewed for one software version's level, or null.
  reviewed(software: string, pattern: string, level: string): ReviewedRule | null {
    return this.#byVersion.get([software, pattern, level].join('\x1f')) ?? null
  }

  // One key of the set, by name.
  key(name: string): Key {
    const found = this.keys.find((key) => key.key === name)
    if (found === undefined) {
      throw new Error(`unknown key '${name}'; keys: ${sortC(this.keys.map((key) => key.key)).join(', ')}`)
    }
    return found
  }

  // Whether the set has this key.
  hasKey(name: string): boolean {
    return this.keys.some((key) => key.key === name)
  }

  // The requirement row a request on one level and location asks for with its key, or null.
  requirementFor(level: string, location: string, key: string | null): RequirementRow | null {
    return this.requirements.find((row) => row.level === level && row.location === location && row.key === key) ?? null
  }

  // Whether a level answers only once a vendor catalogue reviewed its rule.
  get needsReview(): boolean {
    return this.catalogues.length > 0
  }
}

export type { ReviewedRule }

export function catalogueSet(bundle: Bundle, name: string): CatalogueSet {
  return bundle.memo(`set:${name}`, () => new CatalogueSet(bundle, name))
}

export function setNames(bundle: Bundle): string[] {
  return catalogueRows(bundle, 'sets').map((row) => row.set)
}
