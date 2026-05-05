# @frenchexdev/ts-codegen-pipeline

Roslyn-style multi-stage TypeScript source generator pipeline. Companion to `@frenchexdev/build-pipeline`.

## What it does

- Reads classes (or methods/properties/accessors) carrying `@Generate({kind: ...})` decorators in TypeScript sources.
- Runs an ordered set of `SourceGenerator` implementations until **fixpoint** (no new emissions).
- All emissions live in an in-memory virtual file system during the loop. Disk is touched **once**, atomically, at the very end.
- On any error, the loop aborts — the disk is left untouched. There is no partial commit.

## Mental model

| Concept | Roslyn analogue |
|---|---|
| `SourceGenerator` | `ISourceGenerator` |
| `GenerationContext` | `GeneratorExecutionContext` |
| `virtFs.addSource(...)` | `ctx.AddSource(name, text)` |
| Fixpoint loop | Multi-pass codegen with feedback |
| Strictly-additive emission | Roslyn's "generators can never modify user source" |

## Quick start

```ts
// my-package/sourcegen.config.ts
import { defineConfig, PackageBarrelGenerator } from '@frenchexdev/ts-codegen-pipeline';

export default defineConfig({
  tsconfigPath: './tsconfig.json',
  consumerPackageRoot: import.meta.dirname,
  outDir: 'src',                     // or 'generated'
  generators: [
    new PackageBarrelGenerator({
      srcDir: 'src',
      exclude: ['types', 'spec-from-source'],   // selective re-exports kept hand-written
    }),
  ],
});
```

```bash
npx sourcegen run --config sourcegen.config.ts        # commit at fixpoint
npx sourcegen verify --config sourcegen.config.ts     # in-memory only; reports drift / hand-edits
npx sourcegen watch --config sourcegen.config.ts      # re-run on src/ changes
```

## Built-in generators

### `PackageBarrelGenerator`

Emits a mechanical `index.generated.ts` that re-exports every TS module in `src/` (or any configured `srcDir`). Skip list and recursion control via config. Used to dog-food `requirements-lib` (17 bulk re-exports auto-generated).

### `TestStubGenerator` — auto-bootstrap niveau 1

Emits a `<feature-kebab>.scaffold.generated.test.ts` per `Feature` class whose ACs aren't fully bound by existing `@Verifies<F>('acName')` tests. **Additive** : the scaffold contains only the missing ACs. Implement an AC's test in a hand-written file → next run, the AC drops from the scaffold. All ACs bound → scaffold purged.

Body content (ranked by enrichment):
- **Tier 1** — JSDoc embedded from `Requirement.fitCriteria.describes` walking the `@Satisfies` chain. The spec sentence is right next to the test you're about to write.
- **Tier 2** — for ACs matching `^property*`, the body is `fc.assert(fc.property(...))` instead of a plain throw. `import * as fc from 'fast-check';` added automatically.
- **Baseline** — `throw new Error('SCAFFOLD_NOT_IMPLEMENTED:<acName>')`. Distinctive, greppable, fails the test until you fill it.

Workflow :
1. Add an `abstract foo(): ACResult;` to a Feature class.
2. `npx sourcegen run` → scaffold gains a stub for `foo`. Vitest fails on it.
3. Either edit the scaffold in-place (banner hash will mismatch — `verify` reports `SG0010`) OR copy the method to a real `*.test.ts`, fill the body.
4. Next `sourcegen run` → scaffold loses `foo` (it's now bound elsewhere). Once empty, scaffold file is purged.

Config :

```ts
new TestStubGenerator({
  testDirs: ['test'],                     // existing-bindings scan roots
  scaffoldSubdir: 'scaffolds',            // under outDir, for vitest discovery
  specDirs: ['requirements/features',     // where Feature/Requirement classes live
             'requirements/requirements'],
  fastCheckImport: 'fast-check',
});
```

Pair `outDir: 'test/unit'` + `scaffoldSubdir: 'scaffolds'` so scaffolds land at `test/unit/scaffolds/*.scaffold.generated.test.ts` and vitest picks them up via its default `**/*.test.ts` glob.

## Writing your own generator

```ts
import {
  findDecorated,
  withBanner,
  type SourceGenerator,
  type GenerationContext,
  type GenerationResult,
} from '@frenchexdev/ts-codegen-pipeline';

export class CompanionGenerator implements SourceGenerator {
  readonly id = 'mypackage.companion';

  async execute(ctx: GenerationContext): Promise<GenerationResult> {
    const hits = findDecorated(ctx.project, 'Generate')
      .filter(h => h.target.kind === 'class')
      .filter(h => h.args.kind === 'companion');

    let emittedSomething = false;
    for (const hit of hits) {
      if (hit.target.kind !== 'class') continue;
      const name = hit.target.node.getNameOrThrow();
      const r = ctx.virtFs.addSource({
        relPath: `${name}.companion.generated.ts`,
        contents: withBanner(`export const ${name}Companion = '${name}';\n`,
                             { producerId: this.id }),
        producerId: this.id,
      });
      if (r.newOrChanged) emittedSomething = true;
    }
    return { emittedSomething, diagnostics: [] };
  }
}
```

## Hard constraints (don't fight these — they are load-bearing)

1. **Strictly additive.** Generators may only write under `outDir`. They cannot modify user sources or another generator's outputs. The virtFS rejects path traversal with `SG0040`.
2. **Idempotent emission.** Re-emitting the same `relPath` with the same contents is a silent no-op. Re-emitting the same path with different contents from the **same** producer is allowed (update). From a **different** producer it triggers `SG0020 EmissionDivergence` and aborts.
3. **Deterministic.** Generators are invoked in lexicographic order of their `id`. Banners carry `producerId` + `sha256:<12-hex>` content hash, no timestamps. Two consecutive runs produce byte-identical disk state.
4. **Fixpoint or fail.** The loop stops when an iteration produces no new emissions. If `MAX_ITERATIONS` (default 16) is reached, the runner aborts with `SG0030` and leaves the disk untouched.

## Extending user code without mutation

You will not mutate user sources. Instead, the generator emits a companion file that:
- inherits (`class FooCompanion extends Foo`)
- composes via mixin
- augments via TypeScript module augmentation (`declare module './foo' { ... }`) — closest to C# `partial class`
- re-exports with extra symbols

The user's `src/foo.ts` stays sacred. The generated file is the extension.

## Strategic horizon

This package is the foundation for a future TypeScript port of `Ide.Dsl` (the C# project from the blog corpus). API decisions here are weighed against that consumer. Don't fork the design without considering Ide.Dsl-TS use cases (parser-generator emission, LSP scaffolding, syntax highlighting from a DSL spec).

## See also

- [@frenchexdev/sourcegen-example](../sourcegen-example) — multi-iteration demo (Companion + Barrel) with end-to-end tests
- [@frenchexdev/build-pipeline](../build-pipeline) — companion package for build orchestration
