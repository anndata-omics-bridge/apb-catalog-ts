// Which cataloged fields every rule supplies, and whether each level meets its set; apb_catalog.coverage.

import type { Bundle } from './bundle.js'
import { ruleLevels, versionLabel } from './rules.js'
import {
  entriesFor,
  entriesOn,
  loadSet,
  rowDescribes,
  setNames,
  type Entry,
  type LoadedSet,
  type ProducerEntries,
  type RequirementRow,
  type Variant,
} from './source.js'
import { qualifierNames, records, type TableRow } from './table.js'

// The columns before the set's `qualifier.<name>` columns; `producer`, `requirement`, `needs` and
// `verdict` follow.
const COVERAGE_COLUMNS = ['software', 'version', 'software_version_pattern', 'level', 'slot', 'table', 'name', 'key', 'kind']

const SEVERITY: Record<string, string> = { required: 'fail', recommended: 'warn', optional: 'pass' }

// Every set of the bundle with its prefix, its purpose, its users and its number of entries; the
// prefix asks the set alone, as 'c:q_value'.
export function sets(bundle: Bundle): TableRow[] {
  const rows = setNames(bundle).map((name) => {
    const set = loadSet(bundle, name)
    return {
      set: name,
      prefix: set.vocabulary.prefix,
      purpose: set.description.purpose,
      used_by: [...set.description.used_by],
      has_requirements: set.requirements.length > 0,
      entries: set.sources().reduce((count, source) => count + source.entries.length, 0),
    }
  })
  return records(rows, ['set', 'prefix', 'purpose', 'used_by', 'has_requirements', 'entries'])
}

// Check every rule against one set: one row per cataloged or required field of each rule level the
// set reviews; a set without vendor entries is checked against every level the bundle's entries
// name for each version of versions.csv. Columns: software (the quantification software of the
// rule), version (the label), software_version_pattern, level, slot, table (the varm table, else
// null), name (the field's name, null when unsupported), key, kind, one `qualifier.<name>` column
// per qualifier of the set, as in catalog_table, producer (the app, null for the quantification
// software's fields), requirement, needs (what to run before the field exists) and verdict. A set
// with requirements judges each level: `fail` when a required field is unsupported, `warn` when a
// recommended one is, `pass` otherwise; an unsupported optional field is listed but passes.
export function rule_coverage(bundle: Bundle, set_name: string): TableRow[] {
  const set = loadSet(bundle, set_name)
  const rows: TableRow[] = []
  for (const vendor of set.vendors) {
    for (const variant of vendor.variants) {
      rows.push(...variantRows(bundle, set, vendor.software_name, variant, entriesFor(vendor, variant)))
    }
  }
  if (!set.needsReview) {
    for (const found of ruleLevels(bundle)) {
      const variant = { level: found.level, software_version_pattern: found.software_version_pattern }
      rows.push(...variantRows(bundle, set, found.software_name, variant, []))
    }
  }
  const columns = [
    ...COVERAGE_COLUMNS,
    ...qualifierNames(set).map((name) => `qualifier.${name}`),
    'producer',
    'requirement',
    'needs',
    'verdict',
  ]
  return records(rows, columns)
}

interface Found {
  entry: Entry
  producer: ProducerEntries | null
}

function variantRows(
  bundle: Bundle,
  set: LoadedSet,
  software: string,
  variant: Variant,
  vendorEntries: Entry[],
): TableRow[] {
  const found: Found[] = [
    ...vendorEntries.map((entry) => ({ entry, producer: null })),
    ...producerFields(set.producers, variant),
  ]
  const required = set.requirements.filter((row) => row.level === variant.level)
  const missing = required.filter((row) => !found.some((item) => rowDescribes(row, item.entry)))
  const verdict = required.length > 0 ? coverageVerdict(missing.map((row) => row.requirement)) : null
  const base: TableRow = {
    software,
    version: versionLabel(bundle, variant.software_version_pattern),
    software_version_pattern: variant.software_version_pattern,
    level: variant.level,
    verdict,
  }
  const rows: TableRow[] = found.map((item) => ({
    ...base,
    ...coverageField(set, item.entry, item.producer),
    requirement: rowRequirement(required, item.entry),
  }))
  for (const row of missing) {
    const key = set.key(row.key)
    rows.push({
      ...base,
      key: row.key,
      kind: key.kind,
      ...qualifierColumns(set, key.fixed),
      slot: row.location,
      requirement: row.requirement,
    })
  }
  return requiredOrder(rows.length > 0 ? rows : [base], required)
}

// The apps' fields on a rule level: every entry of an app counts, with what to run.
function producerFields(producers: ProducerEntries[], variant: Variant): Found[] {
  return producers.flatMap((producer) => entriesOn(producer, variant.level).map((entry) => ({ entry, producer })))
}

// Rows in the order of the requirements their key answers, vendor fields before producer fields;
// stable otherwise.
function requiredOrder(rows: TableRow[], required: RequirementRow[]): TableRow[] {
  const keys = required.map((row) => row.key)
  const rank = (row: TableRow): number => {
    const index = typeof row.key === 'string' ? keys.indexOf(row.key) : -1
    return index === -1 ? required.length : index
  }
  const produced = (row: TableRow): number => (row.producer === undefined || row.producer === null ? 0 : 1)
  return [...rows].sort((left, right) => rank(left) - rank(right) || produced(left) - produced(right))
}

function rowRequirement(required: RequirementRow[], entry: Entry): string | null {
  return required.find((row) => rowDescribes(row, entry))?.requirement ?? null
}

// One `qualifier.<name>` column per qualifier of the set, null where no value is given.
function qualifierColumns(set: LoadedSet, values: Record<string, string>): TableRow {
  return Object.fromEntries(qualifierNames(set).map((name) => [`qualifier.${name}`, values[name] ?? null]))
}

function coverageVerdict(requirements: string[]): string {
  const severities = requirements.map((requirement) => SEVERITY[requirement])
  if (severities.includes('fail')) return 'fail'
  return severities.includes('warn') ? 'warn' : 'pass'
}

function coverageField(set: LoadedSet, entry: Entry, producer: ProducerEntries | null): TableRow {
  const reference = entry.reference
  return {
    slot: reference.location,
    table: reference.table,
    name: reference.name,
    key: entry.key,
    kind: entry.kind,
    ...qualifierColumns(set, entry.qualifiers),
    producer: producer === null ? null : producer.producer,
    needs: producer === null ? null : producer.instruction,
  }
}
