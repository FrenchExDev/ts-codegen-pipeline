#!/usr/bin/env node
import { Command } from 'commander';
import * as chokidar from 'chokidar';
import * as path from 'node:path';
import * as url from 'node:url';
import * as fs from 'node:fs';
import { runFixpoint } from '../runner/run-fixpoint.js';
import { shouldIgnore } from '../watch/should-ignore.js';
import { Coalescer } from '../watch/coalescer.js';
import type { Diagnostic, RunOutcome, SourceGenConfig } from '../types.js';

const consoleLogger = {
  info(m: string) { console.log(m); },
  warn(m: string) { console.warn(m); },
};

async function loadConfig(configPath: string): Promise<SourceGenConfig> {
  const abs = path.resolve(process.cwd(), configPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`sourcegen: config not found at ${abs}`);
  }
  const fileUrl = url.pathToFileURL(abs).href;
  const mod = await import(fileUrl);
  const cfg = mod.default ?? mod;
  if (!cfg || typeof cfg !== 'object' || !Array.isArray(cfg.generators)) {
    throw new Error(`sourcegen: ${configPath} did not export a SourceGenConfig`);
  }
  return cfg as SourceGenConfig;
}

function reportDiagnostics(diags: readonly Diagnostic[]): void {
  for (const d of diags) {
    const tag = d.severity === 'error' ? 'ERROR' : d.severity === 'warning' ? 'WARN' : 'INFO';
    const where = d.file ? ` [${d.file}]` : '';
    console.log(`[${tag} ${d.code}]${where} (${d.producerId}) ${d.message}`);
  }
}

function summarize(outcome: RunOutcome): void {
  console.log(`Iterations: ${outcome.iterations}  ok=${outcome.ok}  diagnostics=${outcome.diagnostics.length}`);
}

const program = new Command();
program
  .name('sourcegen')
  .description('Roslyn-style multi-stage TypeScript source generator pipeline')
  .version('0.0.1');

program
  .command('run')
  .description('Execute the source-gen pipeline to fixpoint and commit to disk')
  .option('-c, --config <path>', 'Path to sourcegen.config.ts (or .js)', 'sourcegen.config.ts')
  .action(async (opts: { config: string }) => {
    try {
      const cfg = await loadConfig(opts.config);
      const outcome = await runFixpoint(cfg, { logger: consoleLogger });
      reportDiagnostics(outcome.diagnostics);
      summarize(outcome);
      process.exit(outcome.ok ? 0 : 1);
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  });

program
  .command('verify')
  .description('Execute pipeline in-memory only and compare to disk; never writes')
  .option('-c, --config <path>', 'Path to sourcegen.config.ts (or .js)', 'sourcegen.config.ts')
  .action(async (opts: { config: string }) => {
    try {
      const cfg = await loadConfig(opts.config);
      const outcome = await runFixpoint(cfg, { verifyOnly: true, logger: consoleLogger });
      reportDiagnostics(outcome.diagnostics);
      summarize(outcome);
      // Exit code semantics: 0 ok, 2 drift / hand-edit, 1 other errors.
      if (outcome.ok) process.exit(0);
      const hasDrift = outcome.diagnostics.some(d => d.code === 'SG0010' || d.code === 'SG0011');
      process.exit(hasDrift ? 2 : 1);
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  });

program
  .command('watch')
  .description('Watch consumer src/ + spec dirs and re-run on changes (debounced, chokidar)')
  .option('-c, --config <path>', 'Path to sourcegen.config.ts', 'sourcegen.config.ts')
  .option('-d, --debounce <ms>', 'Debounce in ms', '250')
  .option('-w, --watch <glob...>',
    'Globs to watch (relative to consumer root). Default: src/**/*.ts + requirements/**/*.ts')
  .action(async (opts: { config: string; debounce: string; watch?: string[] }) => {
    const debounceMs = Number(opts.debounce);
    const cfg = await loadConfig(opts.config);
    const root = cfg.consumerPackageRoot;
    const outDirAbs = path.resolve(root, cfg.outDir ?? 'generated');
    const outDirPosix = outDirAbs.replace(/\\/g, '/');

    const watchGlobs = (opts.watch && opts.watch.length > 0
      ? opts.watch
      : ['src/**/*.ts', 'requirements/**/*.ts']
    ).map(g => path.resolve(root, g).replace(/\\/g, '/'));

    const coalescer = new Coalescer({
      debounceMs,
      run: async (reason) => {
        try {
          console.log(`\n[watch] ${reason} — re-running`);
          const fresh = await loadConfig(opts.config);
          const outcome = await runFixpoint(fresh, { logger: consoleLogger });
          reportDiagnostics(outcome.diagnostics);
          summarize(outcome);
        } catch (err) {
          console.error(err instanceof Error ? err.message : String(err));
        }
      },
    });

    const onEvent = (event: string, filePath: string) => {
      const rel = path.relative(root, filePath).replace(/\\/g, '/');
      coalescer.notify(`${event} ${rel}`);
    };

    const watcher = chokidar.watch(watchGlobs, {
      ignoreInitial: true,
      ignored: (p: string): boolean => shouldIgnore(p, outDirPosix),
    });

    watcher.on('add', p => onEvent('add', p));
    watcher.on('change', p => onEvent('change', p));
    watcher.on('unlink', p => onEvent('unlink', p));

    console.log(`Watching ${watchGlobs.length} glob(s) (debounce ${debounceMs}ms, ignoring ${outDirPosix})`);
    for (const g of watchGlobs) console.log(`  - ${g}`);
    await coalescer.runNow('initial run');

    process.on('SIGINT', () => {
      console.log('\n[watch] shutting down');
      void watcher.close();
      process.exit(0);
    });
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
