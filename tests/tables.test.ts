// The catalog tables match apb-catalog's.

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { Bundle, catalog_table, rule_coverage, sets } from '../src/index.js'
import { isObject } from '../src/json.js'
import { Mismatches } from './cases.js'
import { BUNDLE, readCases, serve, type Served } from './support.js'

let served: Served
let bundle: Bundle

before(async () => {
  served = await serve({ bundle: BUNDLE })
  bundle = await Bundle.load(served.url('bundle/manifest.json'))
})

after(() => served.close())

test('sets, rule_coverage and catalog_table match apb-catalog', (context) => {
  const tables = readCases('tables.json')
  assert.ok(isObject(tables))
  const coverage = tables.rule_coverage
  const table = tables.catalog_table
  assert.ok(Array.isArray(tables.sets) && isObject(coverage) && isObject(table))
  const mismatches = new Mismatches()
  mismatches.compareRows(sets(bundle), tables.sets, 'sets')
  for (const [name, rows] of Object.entries(coverage)) {
    mismatches.compareRows(rule_coverage(bundle, name), rows as unknown[], `rule_coverage ${name}`)
  }
  for (const [name, rows] of Object.entries(table)) {
    const found = name === 'all' ? catalog_table(bundle) : catalog_table(bundle, name)
    mismatches.compareRows(found, rows as unknown[], `catalog_table ${name}`)
  }
  assert.ok(mismatches.checked >= 1 + Object.keys(coverage).length + Object.keys(table).length)
  context.diagnostic(`${mismatches.checked} answers checked`)
  assert.equal(mismatches.found.length, 0, mismatches.report())
})
