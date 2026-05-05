import { defineConfig, TestStubGenerator } from '@frenchexdev/ts-codegen-pipeline';

/**
 * Self-host: ts-codegen-pipeline uses its own TestStubGenerator to
 * scaffold tests for any AC that has no existing `@Verifies<F>('ac')`
 * binding. After implementation, expected output is **zero scaffolds**
 * (every AC has a test). To validate, add a temporary AC to a Feature
 * — a scaffold appears under test/unit/scaffolds/ until you implement
 * (or remove) the AC.
 */
export default defineConfig({
  tsconfigPath: './tsconfig.json',
  consumerPackageRoot: import.meta.dirname,
  outDir: 'test/unit',
  generators: [
    new TestStubGenerator({ scaffoldSubdir: 'scaffolds', testDirs: ['test'] }),
  ],
});
