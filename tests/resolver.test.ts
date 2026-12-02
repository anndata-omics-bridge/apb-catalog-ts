// Paths the packaged sets do not reach: no packaged producer waits for a run. A plugin set that mixes
// vendor and apb-fasta fields does, so the resolver is exercised here directly, as apbCatalogR's
// test-resolver.R does.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { UnresolvedField } from '../src/conditions.js'
import { ProducedLevel, type FieldRequest, type Pending } from '../src/resolver.js'
import type { Entry } from '../src/source.js'

const entry: Entry = {
  entry_id: 'fasta-contaminant',
  software_version_pattern: [],
  reference: { level: 'protein', location: 'varm', name: 'is_contaminant', table: 'fasta', prefix: null },
  key: 'contaminant',
  kind: 'contaminant',
  qualifiers: {},
}
const pending: Pending[] = [{ entry, reason: 'apb-fasta has not run on this result; run apb-fasta verify' }]
const request: FieldRequest = { level: 'protein', location: 'var', key: 'contaminant', kind: 'contaminant', qualifiers: {} }
const level = new ProducedLevel('protein', 'DIA-NN', '2.*', [], pending)

test('a request a pending producer would answer is unknown, with what to run', () => {
  const resolution = level.resolve(request)
  assert.equal(resolution.status, 'unknown')
  assert.deepEqual(resolution.reasons, ['apb-fasta has not run on this result; run apb-fasta verify'])
  assert.throws(() => resolution.found(), UnresolvedField)
})

test("get's request reads a pending producer's field as absent", () => {
  const resolution = level.resolve(request, true)
  assert.equal(resolution.status, 'missing')
  assert.equal(resolution.found(), null)
})
