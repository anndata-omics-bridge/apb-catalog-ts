// One APB result as apbCatalogR's read_parsed_levels returns it: its levels with AnnData's slots,
// read by their own names; R/parsed_levels.R. A DataCatalog wraps it to read the same levels by key.
//
// `(await read_parsed_levels(url)).levels.get('protein')?.var()` is the protein level's whole var
// table. Reading fetches only the result's provenance JSON; a Parquet file is fetched the first time
// its data is asked for, once.

import { isObject, type JsonObject } from './json.js'
import { Provenance, type Column, type Layer } from './provenance.js'

// A level's layers other than X, by name, as a Map's keys and get; the data arrives as a promise.
export interface ParsedLayers {
  keys(): string[]
  get(name: string): Promise<Layer | null>
}

// One level of a result, as an AnnData: X, its other layers, the whole obs and var tables, their
// row names, and the level's APB record as uns.apb.
export class ParsedLevel {
  readonly name: string
  readonly layers: ParsedLayers
  readonly uns: JsonObject
  readonly #provenance: Provenance

  constructor(name: string, provenance: Provenance) {
    const level = provenance.level(name)
    const others = level.layerOrder.filter((layer) => layer !== level.primaryLayer)
    this.name = name
    this.#provenance = provenance
    this.uns = { apb: level.apb }
    this.layers = {
      keys: () => [...others],
      get: (layer) => (others.includes(layer) ? provenance.layer(name, layer) : Promise.resolve(null)),
    }
  }

  // The primary layer, one array per run.
  X(): Promise<Layer> {
    return this.#provenance.layer(this.name, this.#provenance.level(this.name).primaryLayer)
  }

  // Every var column, in the result's order, the vendor's own included.
  var(): Promise<Map<string, Column>> {
    return this.#provenance.table(this.name, 'var')
  }

  // Every obs column, in the result's order.
  obs(): Promise<Map<string, Column>> {
    return this.#provenance.table(this.name, 'obs')
  }

  // One name per variable: its key columns, joined by "|".
  var_names(): Promise<string[]> {
    return this.#provenance.axisNames(this.name, 'var')
  }

  // One name per observation: its key columns, joined by "|".
  obs_names(): Promise<string[]> {
    return this.#provenance.axisNames(this.name, 'obs')
  }

  toString(): string {
    return `<ParsedLevel ${this.name}>`
  }
}

const provenances = new WeakMap<object, Provenance>()

// One result: its levels in the result's order, the root parse record as uns, and the root
// post-parse records, such as `sdrf` or `fasta`, as metadata.
export class ParsedLevels {
  readonly levels: ReadonlyMap<string, ParsedLevel>
  readonly uns: JsonObject
  readonly metadata: JsonObject

  constructor(provenance: Provenance) {
    const apb = isObject(provenance.manifest.apb) ? provenance.manifest.apb : {}
    this.levels = new Map([...provenance.levels.keys()].map((name) => [name, new ParsedLevel(name, provenance)]))
    this.uns = isObject(apb.parse) ? apb.parse : {}
    this.metadata = provenance.metadata
    provenances.set(this, provenance)
  }

  toString(): string {
    return `<ParsedLevels ${[...this.levels.keys()].join(', ')}>`
  }
}

// The provenance a result was read from, for DataCatalog; the package does not export it.
export function provenanceOf(result: unknown): Provenance {
  const found = typeof result === 'object' && result !== null ? provenances.get(result) : undefined
  if (found === undefined) throw new TypeError('result is a ParsedLevels, as read_parsed_levels() returns')
  return found
}

// Read the APB Parquet result whose provenance JSON, its manifest.json, is at `url`; only that JSON
// is fetched. Refuses another format or format version.
export async function read_parsed_levels(url: string | URL): Promise<ParsedLevels> {
  return new ParsedLevels(await Provenance.load(url))
}
