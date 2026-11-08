// A result read as apbCatalogR's read_parsed_levels reads it: each level's whole obs and var, its
// layers by their own names, and the same data a DataCatalog wrapping it reads by key.

import assert from 'node:assert/strict'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Bundle, DataCatalog, read_parsed_levels, type Column, type ParsedLevels } from '../src/index.js'
import { isObject, strings, type Json, type JsonObject } from '../src/json.js'
import { BUNDLE, readJson, serve, unpackResults, type Served } from './support.js'

const RESULT = 'diann_v1_7-peptidoform_fragment.parquet'
const LEVEL = 'peptidoform_fragment'

let served: Served
let bundle: Bundle
let manifest: JsonObject
let result: ParsedLevels

before(async () => {
  const results = unpackResults()
  served = await serve({ bundle: BUNDLE, results })
  bundle = await Bundle.load(served.url('bundle/manifest.json'))
  const found = readJson(join(results, RESULT, 'manifest.json'))
  assert.ok(isObject(found))
  manifest = found
  result = await read_parsed_levels(served.url(`results/${RESULT}/manifest.json`))
})

after(() => served.close())

// One table entry or field of the level, as the manifest writes it.
function described(...path: string[]): Json | undefined {
  let found: Json | undefined = manifest.levels
  for (const part of [LEVEL, ...path]) found = isObject(found) ? found[part] : undefined
  return found
}

test('the levels are the result\'s, in its order; the root records are uns and metadata', () => {
  assert.deepEqual([...result.levels.keys()], strings(manifest.level_order))
  assert.equal(String(result), `<ParsedLevels ${LEVEL}>`)
  assert.ok(isObject(result.uns) && isObject(result.metadata))
})

test('var and obs are every column, in the result\'s order, as a DataCatalog reads each by v:', async () => {
  const level = result.levels.get(LEVEL)
  assert.ok(level !== undefined)
  const catalog = new DataCatalog(bundle, result, ['apb_alpha']).levels.get(LEVEL)
  assert.ok(catalog !== undefined)
  for (const location of ['var', 'obs'] as const) {
    const table: Map<string, Column> = await (location === 'var' ? level.var() : level.obs())
    assert.deepEqual([...table.keys()], strings(described(location, 'columns')), location)
    for (const [name, column] of table) {
      assert.deepEqual(column, await catalog[location].get(`v:${name}`), `${location} ${name}`)
    }
  }
  assert.ok((await level.var()).has('Precursor_Charge'), 'a vendor column the catalog does not name is there')
})

test('X is the primary layer; layers are the others, by their own names', async () => {
  const level = result.levels.get(LEVEL)
  const catalog = new DataCatalog(bundle, result, []).levels.get(LEVEL)
  assert.ok(level !== undefined && catalog !== undefined)
  const primary = String(described('primary_layer'))
  const others = strings(described('layer_order')).filter((layer) => layer !== primary)
  assert.deepEqual(await level.X(), await catalog.X())
  assert.deepEqual(level.layers.keys(), others)
  assert.deepEqual(await level.layers.get(others[0] as string), await catalog.layers.get(`v:${others[0] as string}`))
  assert.equal(await level.layers.get(primary), null)
  assert.equal(await level.layers.get('nope'), null)
  assert.deepEqual(await level.var_names(), await catalog.var_names())
  assert.deepEqual(await level.obs_names(), await catalog.obs_names())
  assert.ok(isObject(level.uns.apb))
})

test('a DataCatalog wraps only what read_parsed_levels returns', () => {
  assert.throws(() => new DataCatalog(bundle, 'results/x.parquet/manifest.json' as never, []), /result is a ParsedLevels/)
})
