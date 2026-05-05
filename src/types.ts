import type { Project } from 'ts-morph';

/**
 * A source generator. Roslyn analogue: ISourceGenerator.
 *
 * Generators must be deterministic and idempotent: running twice on the
 * same virtFS state must yield the same emissions. This is the load-bearing
 * property for fixpoint convergence.
 */
export interface SourceGenerator {
  readonly id: string;
  execute(ctx: GenerationContext): Promise<GenerationResult>;
}

/** Roslyn analogue: GeneratorExecutionContext. */
export interface GenerationContext {
  readonly project: Project;
  readonly virtFs: VirtFs;
  readonly consumerPackageRoot: string;
  readonly outDir: string;
  readonly iteration: number;
  readonly delta: VirtFsDelta;
  readonly logger: { info(m: string): void; warn(m: string): void };
}

/**
 * Read-only journal slice so a generator can react only to what is new,
 * instead of rescanning the whole virtFS each iteration.
 */
export interface VirtFsDelta {
  readonly emittedSinceStart: readonly EmittedRecord[];
  /** Emissions made during iteration `iteration - 1`. Empty at iteration 0. */
  readonly emittedLastIteration: readonly EmittedRecord[];
  filterEmittedSince(iteration: number): readonly EmittedRecord[];
}

export interface EmittedRecord {
  readonly relPath: string;
  readonly contents: string;
  readonly producerId: string;
  readonly emittedAtIteration: number;
}

/**
 * In-memory FS, the only writer between iterations. Strictly additive:
 * `addSource` only accepts paths inside `outDir`; paths escaping yield
 * `SG0040 InvalidEmissionPath`. Two generators emitting different
 * contents for the same `relPath` yield `SG0020 EmissionDivergence`.
 */
export interface VirtFs {
  has(relPath: string): boolean;
  read(relPath: string): string;
  addSource(file: GeneratedFile): AddSourceResult;
  listEmitted(): readonly EmittedRecord[];
}

export interface AddSourceResult {
  readonly newOrChanged: boolean;
  readonly diagnostics?: readonly Diagnostic[];
}

/** Roslyn analogue: GeneratedSourceResult. */
export interface GeneratedFile {
  readonly relPath: string;
  readonly contents: string;
  readonly producerId: string;
}

export interface Diagnostic {
  readonly severity: 'error' | 'warning' | 'info';
  /** Stable code, e.g. `SG0010`, `SG0020`, `SG0040`. */
  readonly code: string;
  readonly message: string;
  readonly file?: string;
  readonly producerId: string;
}

/**
 * Returned by `SourceGenerator.execute`. The runner reaches the fixpoint
 * when an entire iteration completes with no generator returning
 * `emittedSomething: true`.
 */
export interface GenerationResult {
  readonly emittedSomething: boolean;
  readonly diagnostics: readonly Diagnostic[];
}

export interface SourceGenConfig {
  readonly tsconfigPath: string;
  readonly consumerPackageRoot: string;
  readonly generators: readonly SourceGenerator[];
  /** Default 16. Caps oscillating non-converging generators. */
  readonly maxIterations?: number;
  /**
   * Output directory for generated files. Relative paths are resolved
   * against `consumerPackageRoot`. Defaults to `'generated'`. Use
   * `'src'` for in-source barrels (the strictly-additive guarantee
   * still holds: emissions stay under outDir).
   */
  readonly outDir?: string;
}

export interface RunOutcome {
  readonly ok: boolean;
  readonly iterations: number;
  readonly diagnostics: readonly Diagnostic[];
}
