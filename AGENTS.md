# apb-catalog-ts — agent rules

The closest `AGENTS.md` wins. Explicit user instructions override this file. The workspace [AGENTS.md](../AGENTS.md) applies where this file is silent.

## What this package is

apb-catalog's API in TypeScript for the web apps, published as `@anndata-omics-bridge/apb-catalog`. It reimplements the catalog on the bundle apb-catalog releases, never apb2's conversion. Open work is in the workspace's TODO_npm_release.md under the apb-catalog-ts planning folder.

- The bundle is served with the data and fetched by `Bundle.load(url)`; the package ships no bundle
- `DataCatalog.load` starts from a result's provenance JSON (the Parquet result's `manifest.json`); lookups never fetch Parquet, data calls fetch one file once
- `tests/catalog.test.ts`, `tests/data-catalog.test.ts` and `tests/tables.test.ts` run every answer the test bundle records; a change that makes TypeScript answer differently from Python is a bug here, or a change that belongs in apb-catalog first
- Source files that mirror an apb-catalog module and an apbCatalogR file share its name: `source.ts`, `rules.ts`, `resolver.ts`, `catalog.ts`, `levels.ts`, `coverage.ts`, `table.ts`; `provenance.ts` replaces the R Parquet reader
- `src/index.ts` is the only public module
- `docs/` is the VitePress site published to GitHub Pages; every output it shows was run on the test bundle's synthetic results

## Conventions

As apb-export-ui's `web/` and APB Studio's `viewer/`: TypeScript 7, strict; tests with `tsx --test`; exact pinned versions; no semicolons, single quotes.

- Python's names and classes: `Catalog`, `DataCatalog`, `levels` with the slots `layers`, `var` and `obs`, `sets`, `rule_coverage`, `catalog_table`; keyword arguments become an options object, `**qualifiers` a qualifiers object, and `[...]` becomes `get`
- No browser-only or Node-only API in `src/`: it runs in both

## Commands

| Task | Command |
| --- | --- |
| Install | `npm ci` |
| Type check | `make typecheck` |
| Tests | `make test` |
| Gate | `make check` |
| Build `dist/` | `make build` |
| Docs site into `docs/.vitepress/dist` | `make docs` |
| Docs, served while editing | `make docs-serve` |

## Output style

Every reply must follow the output style that `outputStyle` selects in [settings.json](/Users/wolski/.claude/settings.json), currently [Answer-first](/Users/wolski/.claude/output-styles/answer-first.md). Read that file if your harness does not load it. No exceptions for long, investigative or follow-up replies.
