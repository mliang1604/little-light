// Writes src/environments/environment.ts from CI secrets at deploy time,
// keeping Bungie credentials out of source control per Bungie's API terms.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiKey = process.env.BUNGIE_API_KEY;
const clientId = process.env.BUNGIE_CLIENT_ID;
// Optional: Drive sync stays hidden when the secret is absent.
const googleClientId = process.env.GOOGLE_CLIENT_ID ?? '';
if (!apiKey || !clientId) {
  console.error('BUNGIE_API_KEY and BUNGIE_CLIENT_ID must be set (repository secrets).');
  process.exit(1);
}

const target = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'environments',
  'environment.ts',
);
writeFileSync(
  target,
  `// Generated during deployment from repository secrets — do not commit real values.
export const environment = {
  bungieApiKey: '${apiKey}',
  bungieClientId: '${clientId}',
  googleClientId: '${googleClientId}',
};
`,
);
console.log('wrote production environment from secrets');
