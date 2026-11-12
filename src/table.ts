// Every set as one long table: one row per entry and software version it applies to;
// apb_catalog.table.

import type { Bundle } from './bundle.js'
import type { Json } from './json.js'
import { versionLabel } from './rules.js'
import { loadSet, rowDescribes, setNames, type Entry, type LoadedSet } from './source.js'

export type TableRow = Record<string, Json>

export const KEY_COLUMNS = ['set', 'source', 'version', 'software_version_pattern', 'level', 'slot', 'table', 'name']

// The column an entry names: its name, or the prefix it is found by.
function fieldName(entry: Entry): string {
  const reference = entry.reference
  if (reference.name !== null) return reference.name
  return `prefix:${reference.prefix}`
}

// The set's qualifiers, in vocabulary order; the kind is a column of its own.
export function qualifierNames(set: LoadedSet): string[] {
  return Object.keys(set.vocabulary.qualifiers)
}

// The entry's version label: the one its id names, and for a vendor entry of every version (`*`)
// the label of the pattern the row applies to; apps and annotations keep `*`.
function entryVersion(bundle: Bundle, entry: Entry, softwareVersionPattern: string | null): string {
  const named = entry.entry_id.split('/')[1] as string
  if (named === '*' && entry.software_version_pattern.length > 0 && softwareVersionPattern !== null) {
    return versionLabel(bundle, softwareVersionPattern)
  }
  return named
}

// One table row: who writes the field and for which version, where it lives, its key and
// qualifiers, its requirement.
export function entryRow(
  bundle: Bundle,
  setName: string,
  set: LoadedSet,
  source: string,
  softwareVersionPattern: string | null,
  entry: Entry,
): TableRow {
  const reference = entry.reference
  const row: TableRow = {
    set: setName,
    source,
    version: entryVersion(bundle, entry, softwareVersionPattern),
    software_version_pattern: softwareVersionPattern,
    level: reference.level,
    slot: reference.location,
    table: reference.table,
    name: fieldName(entry),
    key: entry.key,
    kind: entry.kind,
  }
  for (const qualifier of qualifierNames(set)) {
    row[`qualifier.${qualifier}`] = entry.qualifiers[qualifier] ?? null
  }
  row.requirement = set.requirements.find((requirement) => rowDescribes(requirement, entry))?.requirement ?? null
  row.entry_id = entry.entry_id
  return row
}

// Every row of one set: vendor entries once per software version pattern, the others once, without
// a pattern.
function setRows(bundle: Bundle, setName: string, set: LoadedSet): TableRow[] {
  const rows: TableRow[] = []
  for (const vendor of set.vendors) {
    for (const entry of vendor.entries) {
      for (const pattern of entry.software_version_pattern) {
        rows.push(entryRow(bundle, setName, set, vendor.label, pattern, entry))
      }
    }
  }
  for (const source of [...set.producers, ...set.annotations]) {
    for (const entry of source.entries) rows.push(entryRow(bundle, setName, set, source.label, null, entry))
  }
  return rows
}

export function setColumns(set: LoadedSet): string[] {
  return [
    ...KEY_COLUMNS,
    'key',
    'kind',
    ...qualifierNames(set).map((name) => `qualifier.${name}`),
    'requirement',
    'entry_id',
  ]
}

// Rows with exactly these columns, in this order; a column a row lacks is null there.
export function records(rows: TableRow[], columns: string[]): TableRow[] {
  return rows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column] ?? null])))
}

// The whole catalog, every set of the bundle, or one set, as one long table, one row per entry and
// software version it applies to, as `apb-catalog table` prints it.
export function catalog_table(bundle: Bundle, set_name: string | null = null): TableRow[] {
  const names = set_name === null ? setNames(bundle) : [set_name]
  const rows: TableRow[] = []
  const columns = new Set<string>()
  for (const name of names) {
    const set = loadSet(bundle, name)
    rows.push(...setRows(bundle, name, set))
    for (const column of setColumns(set)) columns.add(column)
  }
  const qualifiers = [...columns].filter((column) => column.startsWith('qualifier.'))
  return records(rows, [...KEY_COLUMNS, 'key', 'kind', ...qualifiers, 'requirement', 'entry_id'])
}
