// Creates the untracked local dev environment from its example on first run.
import { copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const envDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'environments');
const target = join(envDir, 'environment.development.ts');
if (!existsSync(target)) {
  copyFileSync(join(envDir, 'environment.development.example.ts'), target);
  console.log(
    'Created src/environments/environment.development.ts — add your dev Bungie credentials there (never committed).',
  );
}
