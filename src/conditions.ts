// The errors apb-catalog raises in Python, with the same messages.

import type { FieldRequest, Resolution } from './resolver.js'
import type { RequirementRow } from './source.js'

// The key asked for, its kind and the qualifiers the request accepts, for messages.
function wanted(request: FieldRequest): string {
  const kind = request.kind === null ? [] : [`kind=${request.kind}`]
  const accepted = [...kind, ...Object.entries(request.qualifiers).map(([name, values]) => `${name}=${values.join('|')}`)].join(', ')
  return request.key === null ? accepted : `${request.key} (${accepted})`
}

// A name that is neither a key the level answers nor one of the level's own; Python's KeyError.
export class KeyError extends Error {
  override name = 'KeyError'
}

// A lookup that several fields answer, or that an unreviewed level cannot answer.
export class UnresolvedField extends Error {
  override name = 'UnresolvedField'
  readonly resolution: Resolution

  constructor(resolution: Resolution) {
    const request = resolution.request
    const names = resolution.candidates.map((candidate) => candidate.reference.name)
    super(
      `${wanted(request)} on ${request.level} is ${resolution.status}: ` +
        resolution.reasons.join('; ') +
        (names.length > 0 ? `; candidates: ${names.join(', ')}` : ''),
    )
    this.resolution = resolution
  }
}

// Fields the named sets require are missing, every one listed, one line each. Thrown when a catalog
// opens under enforce, or passed to console.warn for recommended fields under enforce required.
export class MissingRequiredField extends Error {
  override name = 'MissingRequiredField'
  readonly missing: [Resolution, RequirementRow][]

  constructor(missing: [Resolution, RequirementRow][]) {
    super(missing.map(([resolution, row]) => missingLine(resolution, row)).join('\n'))
    this.missing = missing
  }
}

// One missing field: its requirement, what was asked, on which level, and why it is absent.
function missingLine(resolution: Resolution, row: RequirementRow): string {
  return `${row.requirement} field ${wanted(resolution.request)} on ${row.level} is missing: ` + resolution.reasons.join('; ')
}
