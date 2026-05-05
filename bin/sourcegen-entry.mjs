#!/usr/bin/env node
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcPath = resolve(__dirname, '..', 'src', 'bin', 'sourcegen.ts');

try {
  execSync(`npx tsx "${srcPath}" ${process.argv.slice(2).join(' ')}`, {
    stdio: 'inherit',
    cwd: process.cwd(),
  });
} catch (e) {
  process.exit(e.status ?? 1);
}
