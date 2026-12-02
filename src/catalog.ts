// Look up APB fields by meaning, so callers never name vendor columns; apb_catalog.catalog.

import type { Bundle } from './bundle.js'
import { MissingRequiredField, UnresolvedField } from './conditions.js'
import { sortC, unique, type JsonObject } from './json.js'
import { Level, LevelNames, type Location, type Lookup, type Qualifiers } from './levels.js'
import { provenanceOf, type ParsedLevels } from './parsed_levels.js'
import type { Provenance, ProvenanceLevel } from './provenance.js'
import {
  AbsentLevel,
  ProducedLevel,
  ReviewedLevel,
  UnreviewedLevel,
  type FieldRequest,
  type LevelView,
  type Pending,
  type Resolution,
} from './resolver.js'
import { ruleLevels, rulesMatching } from './rules.js'
import {
  annotationApplies,
  boundEntry,
  checkPredicate,
  entriesFor,
  entriesOn,
  entrySource,
  keyAccepted,
  loadSet,
  pendingReason,
  producerRan,
  referenceKey,
  setNames,
  type Accepted,
  type AnnotationEntries,
  type Entry,
  type EntryReference,
  type LoadedSet,
  type ProducerEntries,
  type RequirementRow,
} from './source.js'
import { KEY_COLUMNS, entryRow, records, type TableRow } from './table.js'

export type Enforce = 'required' | 'recommended'

export interface CatalogOptions {
  // Throw MissingRequiredField when a field the set requires at that strength is missing.
  enforce?: Enforce | null
}

// The entry bound to the level's column: by name or by prefix. A prefix matching several columns
// binds to each, so the lookup reports them as ambiguous.
function bindEntry(entry: Entry, obsColumns: string[]): Entry[] {
  const reference = entry.reference
  if (reference.prefix !== null) {
    const prefix = reference.prefix.toLowerCase()
    return obsColumns.filter((column) => column.toLowerCase().startsWith(prefix)).map((column) => boundEntry(entry, column))
  }
  return [entry]
}

interface LevelInputs {
  retained: Set<string>
  obsColumns: string[]
  ran: (producer: ProducerEntries) => boolean
  annotations: AnnotationEntries[]
}

// Bind one level to its set: the reviewed vendor entries, then the apps' and annotations'. Only
// entries whose field the level holds answer; an app that has not run leaves its entries pending. A
// set with vendor entries answers only for a reviewed software version.
function levelView(
  name: string,
  software: string | null,
  pattern: string | null,
  ruleLevel: string | null,
  set: LoadedSet,
  inputs: LevelInputs,
): LevelView {
  if (software === null || pattern === null || ruleLevel === null) {
    return new UnreviewedLevel(name, null, null, 'the level records no rule_json software version')
  }
  let entries: Entry[] = []
  const reviewed = set.reviewed(software, pattern, ruleLevel)
  if (set.needsReview) {
    if (reviewed === null) {
      return new UnreviewedLevel(name, software, pattern, `the set reviews no entries for ${software} ${pattern} ${ruleLevel}`)
    }
    entries = heldEntries(entriesFor(reviewed.vendor, reviewed.variant), inputs.retained)
  }
  const produced = producerEntries(set.producers, ruleLevel, inputs)
  const annotated = inputs.annotations.flatMap((annotation) =>
    boundEntries(annotation, ruleLevel, inputs.obsColumns),
  )
  entries = [...entries, ...produced.entries, ...annotated]
  if (reviewed !== null) return new ReviewedLevel(name, reviewed, entries, produced.pending)
  return new ProducedLevel(name, software, pattern, entries, produced.pending)
}

// The entries whose field the level holds.
function heldEntries(entries: Entry[], retained: Set<string>): Entry[] {
  return entries.filter((entry) => retained.has(referenceKey(entry.reference)))
}

function boundEntries(source: ProducerEntries | AnnotationEntries, ruleLevel: string, obsColumns: string[]): Entry[] {
  return entriesOn(source, ruleLevel).flatMap((entry) => bindEntry(entry, obsColumns))
}

// Every field the set's entries name on one level: without data, the catalog says what a level
// holds.
function cataloged(set: LoadedSet, level: string): Set<string> {
  return new Set(
    set
      .sources()
      .flatMap((source) => source.entries)
      .filter((entry) => (entry.reference.level === level || entry.reference.level === '*') && entry.reference.name !== null)
      .map((entry) => referenceKey(entry.reference)),
  )
}

// The apps' entries the level holds, and the entries of apps that have not run.
function producerEntries(
  producers: ProducerEntries[],
  ruleLevel: string,
  inputs: LevelInputs,
): { entries: Entry[]; pending: Pending[] } {
  const entries: Entry[] = []
  const pending: Pending[] = []
  for (const producer of producers) {
    const offered = boundEntries(producer, ruleLevel, inputs.obsColumns)
    if (inputs.ran(producer)) {
      entries.push(...heldEntries(offered, inputs.retained))
    } else {
      const reason = pendingReason(producer)
      pending.push(...offered.map((entry) => ({ entry, reason })))
    }
  }
  return { entries, pending }
}

function checkEnforce(enforce: Enforce | null): void {
  if (enforce !== null && enforce !== 'required' && enforce !== 'recommended') {
    throw new Error('enforce is null, "required" or "recommended"')
  }
}

// Check the named sets' requirements once, when the catalog opens. Under enforce required a missing
// recommended field goes to console.warn in one MissingRequiredField; under recommended it throws with
// the required ones. Throws when no named set has requirement rows.
function enforceSets(sets: Lookups[], enforce: Enforce | null): void {
  if (enforce === null) return
  const binding = sets.filter((lookups) => lookups.set.requirements.length > 0)
  if (binding.length === 0) {
    throw new Error(`the sets ${sets.map((lookups) => lookups.name).join(', ')} set no requirements, so nothing to enforce`)
  }
  const missing = binding.flatMap((lookups) => lookups.missing())
  const raising = missing.filter(([, row]) => enforce === 'recommended' || row.requirement === 'required')
  const warned = missing.filter(([, row]) => enforce === 'required' && row.requirement !== 'required')
  if (warned.length > 0) console.warn(new MissingRequiredField(warned))
  if (raising.length > 0) throw new MissingRequiredField(raising)
}

// The requests, answers and rows both catalogs share for one set.
class Lookups {
  constructor(
    readonly bundle: Bundle,
    readonly name: string,
    readonly set: LoadedSet,
    readonly views: Map<string, LevelView>,
  ) {}

  // The request for a key, or for every key when `key` is null, narrowed by further qualifiers.
  // Throws when the set has no such key, or a qualifier names the kind or a value the key fixes.
  request(level: string, location: Location, key: string | null, qualifiers: Qualifiers): FieldRequest {
    const found = key === null ? null : this.set.key(key)
    const fixed: Accepted = found === null ? {} : keyAccepted(found)
    const clashing = sortC(Object.keys(qualifiers).filter((name) => name === 'kind' || name in fixed))
    if (clashing.length > 0) throw new Error(`ask by key; ${key ?? 'the lookup'} fixes ${clashing.join(', ')}`)
    const asked = Object.fromEntries(Object.entries(qualifiers).map(([name, value]) => [name, [value]]))
    return { level, location, key, kind: found === null ? null : found.kind, qualifiers: { ...fixed, ...asked } }
  }

  answer(request: FieldRequest, absentPending = false): Resolution {
    checkPredicate(this.set.vocabulary, request.kind, request.qualifiers)
    const view = this.views.get(request.level) ?? new AbsentLevel(request.level)
    return view.resolve(request, absentPending)
  }

  // The answer to one key; requirements were checked when the catalog opened. With absentPending,
  // a field whose producer has not run is absent rather than unknown.
  lookup(level: string, location: Location, key: string, qualifiers: Qualifiers, absentPending = false): Resolution {
    return this.answer(this.request(level, location, key, qualifiers), absentPending)
  }

  // Every required or recommended field a bound level lacks, with its requirement set; a field the
  // catalog cannot decide is not missing.
  missing(): [Resolution, RequirementRow][] {
    const found: [Resolution, RequirementRow][] = []
    for (const row of this.set.requirements) {
      if (row.requirement === 'optional' || !this.views.has(row.level)) continue
      const resolution = this.answer(this.request(row.level, row.location as Location, row.key, {}))
      if (resolution.status !== 'missing') continue
      resolution.requirement = row.requirement
      found.push([resolution, row])
    }
    return found
  }

  // The one field asked for, null when the level has none; with absentPending, also when only a
  // field whose producer has not run would answer.
  find(level: string, location: Location, key: string, qualifiers: Qualifiers, absentPending = false): EntryReference | null {
    return this.lookup(level, location, key, qualifiers, absentPending).found()
  }

  // Every field one key names on a level: each match of an ambiguous answer. Throws UnresolvedField
  // when a field the key may name is undecided, or its producer has not run.
  findAll(level: string, location: Location, key: string): EntryReference[] {
    const resolution = this.lookup(level, location, key, {})
    if (resolution.status !== 'ambiguous') {
      const found = resolution.found()
      return found === null ? [] : [found]
    }
    const answering = new Set(this.views.get(level)?.entries.map((entry) => referenceKey(entry.reference)))
    if (resolution.candidates.some((candidate) => candidate.undecided.length > 0 || !answering.has(referenceKey(candidate.reference)))) {
      throw new UnresolvedField(resolution)
    }
    return resolution.candidates.map((candidate) => candidate.reference)
  }

  // The keys a field the level holds answers; a later producer's keys wait until it runs, so every
  // key listed reads.
  keys(level: string, location: Location): string[] {
    const resolution = this.answer(this.request(level, location, null, {}))
    const held = new Set(this.views.get(level)?.entries.map((entry) => referenceKey(entry.reference)))
    const answering = new Set(
      resolution.candidates.filter((candidate) => held.has(referenceKey(candidate.reference))).map((candidate) => candidate.key),
    )
    return resolution.offered().filter((key) => answering.has(key))
  }

  // How this set alone answers keys, as a name with its prefix asks it.
  alone(): Lookup {
    return {
      field: (level, location, key, qualifiers, absentPending) => this.find(level, location, key, qualifiers, absentPending),
      fields: (level, location, key) => this.findAll(level, location, key),
      offered: (level, location) => this.keys(level, location),
      known: new Set(this.set.keys.map((key) => key.key)),
      sets: new Map(),
    }
  }

  rows(view: LevelView, entries: Entry[]): TableRow[] {
    return entries.map((entry) =>
      entryRow(this.bundle, this.name, this.set, entrySource(entry), view.softwareVersionPattern, entry),
    )
  }
}

function present(rows: TableRow[]): TableRow[] {
  return rows.map((row) => ({ ...row, present: true, constant: null }))
}

// The rows in catalog_table's column order, then `present` and `constant`, however many sets and
// qualifiers they come from.
function fieldsFrame(rows: TableRow[]): TableRow[] {
  const qualifiers = unique(rows.flatMap((row) => Object.keys(row))).filter((column) => column.startsWith('qualifier.'))
  const columns = [...KEY_COLUMNS, 'key', 'kind', ...qualifiers, 'requirement', 'entry_id', 'present', 'constant']
  return records(rows, columns)
}

// Which column one software version reports for each meaning, from the catalog alone, without
// data. `levels.get('peptidoform_ion')?.layers.get('intensity')` is 'Precursor_Quantity' for DIA-NN
// 2.6.0 in abundance: the slots of DataCatalog's levels, holding names. The rule levels whose
// version pattern admits the version give the levels; the set's entries for that pattern give each
// level's fields. Lookups that several fields answer, or that an unreviewed level cannot, throw
// UnresolvedField. `enforce` checks the set's requirements against the rule's levels once, here.
export class Catalog {
  readonly levels: ReadonlyMap<string, LevelNames>
  readonly #lookups: Lookups

  constructor(
    bundle: Bundle,
    software: string,
    software_version: string,
    set_name: string,
    options: CatalogOptions = {},
  ) {
    const enforce = options.enforce ?? null
    checkEnforce(enforce)
    const set = loadSet(bundle, set_name)
    const matched = rulesMatching(bundle, software, software_version)
    if (matched.length === 0) {
      const known = unique(
        ruleLevels(bundle)
          .filter((found) => found.software_name.toLowerCase() === software.toLowerCase())
          .map((found) => found.software_version_pattern),
      )
      throw new Error(`no packaged ${software} rule admits version '${software_version}'; patterns: ${sortC(known).join(', ')}`)
    }
    const views = new Map<string, LevelView>()
    for (const found of matched) {
      views.set(
        found.level,
        levelView(found.level, found.software_name, found.software_version_pattern, found.level, set, {
          retained: cataloged(set, found.level),
          obsColumns: [],
          ran: (producer) => producer.requires.length === 0,
          annotations: [],
        }),
      )
    }
    const lookups = new Lookups(bundle, set_name, set, views)
    enforceSets([lookups], enforce)
    const lookup: Lookup = {
      field: (level, location, key, qualifiers, absentPending) => lookups.find(level, location, key, qualifiers, absentPending),
      fields: (level, location, key) => lookups.findAll(level, location, key),
      offered: (level, location) => lookups.keys(level, location),
      known: new Set(set.keys.map((key) => key.key)),
      sets: new Map([[set.vocabulary.prefix, lookups.alone()]]),
    }
    this.#lookups = lookups
    this.levels = new Map([...views.keys()].map((name) => [name, new LevelNames(name, lookup)]))
  }

  // What this set holds and who uses it.
  get description(): { purpose: string; used_by: string[] } {
    return this.#lookups.set.description
  }

  // Every cataloged field the rule declares, one row per field, as catalog_table shows them, with
  // `present` true for each.
  fields(): TableRow[] {
    const lookups = this.#lookups
    return fieldsFrame([...lookups.views.values()].flatMap((view) => present(lookups.rows(view, view.entries))))
  }

  toString(): string {
    return `<Catalog ${this.#lookups.name}: ${[...this.#lookups.views.keys()].join(', ')}>`
  }
}

// What one result's fields mean to its consumers, as R's DataCatalog$new(result, ...). Composes the
// named sets alone: apb_alpha, the fields apb2 convert writes, answers only when named. A key routes
// to the sets that define it, and two sets naming different fields for one key on one level is an
// error. With no set named, every name is the level's own. A named set that can answer nothing on
// the result throws, saying what to run; `enforce` checks the requirements once, here.
// `new DataCatalog(bundle, await read_parsed_levels(url), ['confidence_alpha']).levels.get('peptidoform_ion')?.layers.get('pep')`
// is MaxQuant's PEP layer. Lookups read only the result's provenance JSON; a Parquet file is fetched
// only when its data is asked for. Ambiguous or unreviewed answers throw UnresolvedField.
export class DataCatalog {
  readonly levels: ReadonlyMap<string, Level>
  readonly #provenance: Provenance
  readonly #sets: Map<string, Lookups>
  readonly #known: Set<string>

  // Bind the sets to the levels of a result read_parsed_levels returned.
  constructor(bundle: Bundle, result: ParsedLevels, sets: string[], options: CatalogOptions = {}) {
    const provenance = provenanceOf(result)
    const enforce = options.enforce ?? null
    checkEnforce(enforce)
    this.#sets = new Map(unique(sets).map((name) => [name, dataLookups(bundle, provenance, name)]))
    checkSharedKeys(this.#sets)
    this.#known = new Set([...this.#sets.values()].flatMap((lookups) => lookups.set.keys.map((key) => key.key)))
    enforceSets([...this.#sets.values()], enforce)
    this.#provenance = provenance
    const lookup: Lookup = {
      field: (level, location, key, qualifiers, absentPending) => this.#find(level, location, key, qualifiers, absentPending),
      fields: (level, location, key) => this.#keyFields(level, location, key),
      offered: (level, location) => this.#offered(level, location),
      known: this.#known,
      sets: new Map([...this.#sets.values()].map((lookups) => [lookups.set.vocabulary.prefix, lookups.alone()])),
    }
    this.levels = new Map([...provenance.levels.keys()].map((name) => [name, new Level(name, provenance, lookup)]))
  }

  // The sets `new DataCatalog(bundle, result, [name])` opens: every set the bundle holds but one
  // whose app has not run on the result or whose annotation it does not record. Nothing throws.
  static answering_sets(bundle: Bundle, result: ParsedLevels): string[] {
    const metadata = provenanceOf(result).metadata
    return setNames(bundle).filter((name) => answers(loadSet(bundle, name), metadata))
  }

  // What the first set named holds and who uses it.
  get description(): { purpose: string; used_by: string[] } {
    return this.#first().set.description
  }

  // Every cataloged field of the result in every composed set, one row per field, as
  // catalog_table shows them, with `present` and, for a field apb2 left out because it held one
  // value, that `constant`.
  fields(): TableRow[] {
    const rows = [...this.#sets.values()].flatMap((lookups) =>
      [...lookups.views].flatMap(([name, view]) => levelFields(lookups, view, this.#provenance.level(name))),
    )
    return fieldsFrame(rows)
  }

  toString(): string {
    return `<DataCatalog ${[...this.#sets.keys()].join(', ')}: ${[...this.levels.keys()].join(', ')}>`
  }

  // The first set named; throws when no set was named.
  #first(): Lookups {
    const first = this.#sets.values().next()
    if (first.done === true) throw new Error('no set named')
    return first.value
  }

  // The sets that define a key and declare every further qualifier asked; the first set that
  // defines it when none declares them, so its lookup names what it lacks.
  #defining(key: string, qualifiers: Qualifiers = {}): Lookups[] {
    const found = [...this.#sets.values()].filter((lookups) => lookups.set.hasKey(key))
    if (found.length === 0) throw new Error(`unknown key '${key}'; keys: ${sortC(this.#known).join(', ')}`)
    const declaring = found.filter((lookups) =>
      Object.keys(qualifiers).every((name) => name in lookups.set.vocabulary.qualifiers),
    )
    return declaring.length > 0 ? declaring : found.slice(0, 1)
  }

  // The field one key names, asked of every set that defines the key; the first found.
  #find(level: string, location: Location, key: string, qualifiers: Qualifiers, absentPending: boolean): EntryReference | null {
    let found: EntryReference | null = null
    for (const lookups of this.#defining(key, qualifiers)) {
      const reference = lookups.find(level, location, key, qualifiers, absentPending)
      found = found ?? reference
    }
    return found
  }

  // Every field one key names, from every set that defines the key.
  #keyFields(level: string, location: Location, key: string): EntryReference[] {
    const found = new Map<string, EntryReference>()
    for (const lookups of this.#defining(key)) {
      for (const reference of lookups.findAll(level, location, key)) {
        if (!found.has(referenceKey(reference))) found.set(referenceKey(reference), reference)
      }
    }
    return [...found.values()]
  }

  // The keys the level offers at one location, from every set.
  #offered(level: string, location: Location): string[] {
    return sortC(unique([...this.#sets.values()].flatMap((lookups) => lookups.keys(level, location))))
  }
}

// One set bound to every level of a result.
function dataLookups(bundle: Bundle, provenance: Provenance, name: string): Lookups {
  const set = loadSet(bundle, name)
  checkAnswers(name, set, provenance.metadata)
  const annotations = set.annotations.filter((annotation) => annotationApplies(annotation, provenance.metadata))
  const views = new Map<string, LevelView>()
  for (const [levelName, level] of provenance.levels) {
    const version = level.ruleVersion()
    views.set(
      levelName,
      levelView(levelName, version.software, version.pattern, version.level, set, {
        retained: level.retained(),
        obsColumns: level.obs.columns,
        ran: (producer) => producerRan(producer, provenance.metadata),
        annotations,
      }),
    )
  }
  return new Lookups(bundle, name, set, views)
}

// Whether a set can answer on a result: it has vendor entries, one of its apps has run, or the
// result records one of its annotation conventions.
function answers(set: LoadedSet, metadata: JsonObject): boolean {
  return (
    set.needsReview ||
    set.annotations.some((annotation) => annotationApplies(annotation, metadata)) ||
    set.producers.some((producer) => producerRan(producer, metadata))
  )
}

// A set needs a source the result answers from, as `answers` decides. Throws, saying what to run,
// when it can answer nothing.
function checkAnswers(name: string, set: LoadedSet, metadata: JsonObject): void {
  if (answers(set, metadata)) return
  const reasons = set.producers.map((producer) => pendingReason(producer))
  if (set.annotations.length > 0) {
    const conventions = sortC(set.annotations.map((found) => found.convention)).join(', ')
    reasons.push(`the result records no sample annotation (${conventions}); run apb2 annotate`)
  }
  throw new Error(`${name}: ${reasons.join('; ') || 'no source of the set applies to the result'}`)
}

// Sets that share a key must name the same fields with it, level by level and slot by slot; a set
// may name more, told apart by a qualifier the other set lacks. Throws when two sets name different
// fields for one key in one slot of a level.
function checkSharedKeys(sets: Map<string, Lookups>): void {
  const named = new Map<string, Map<string, Set<string>>>()
  for (const [setName, lookups] of sets) {
    for (const [level, view] of lookups.views) {
      for (const entry of view.entries) {
        const location = entry.reference.location === 'varm' ? 'var' : entry.reference.location
        const slot = [level, entry.key, location].join('\x1f')
        const bySet = named.get(slot) ?? new Map<string, Set<string>>()
        named.set(slot, bySet)
        const fields = bySet.get(setName) ?? new Set<string>()
        bySet.set(setName, fields)
        fields.add(referenceKey(entry.reference))
      }
    }
  }
  const within = (one: Set<string>, other: Set<string>): boolean => [...one].every((field) => other.has(field))
  for (const [slot, bySet] of named) {
    const fields = [...bySet.values()]
    if (fields.some((one) => fields.some((other) => !(within(one, other) || within(other, one))))) {
      const [level, key, location] = slot.split('\x1f')
      throw new Error(`key '${key}' names different ${location} fields on ${level} in the sets ${sortC(bySet.keys()).join(', ')}`)
    }
  }
}

// The rows of one level's fields: those it holds, and for a reviewed level those it lacks, with the
// single value of a field apb2 left out.
function levelFields(lookups: Lookups, view: LevelView, level: ProvenanceLevel): TableRow[] {
  const leftOut = level.leftOut()
  const rows = present(lookups.rows(view, view.entries)).map((row, index) => ({
    ...row,
    constant: leftOut.get(referenceKey((view.entries[index] as Entry).reference)) ?? null,
  }))
  if (!(view instanceof ReviewedLevel)) return rows
  const held = new Set(view.entries.map((entry) => entry.entry_id))
  const absent = entriesFor(view.rule.vendor, view.rule.variant).filter((entry) => !held.has(entry.entry_id))
  const absentRows = lookups.rows(view, absent).map((row, index) => ({
    ...row,
    present: false,
    constant: leftOut.get(referenceKey((absent[index] as Entry).reference)) ?? null,
  }))
  return [...rows, ...absentRows]
}
