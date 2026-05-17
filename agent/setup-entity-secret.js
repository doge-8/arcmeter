// agent/setup-entity-secret.js
//
// One-time setup helper for Circle Developer-Controlled Wallets.
//
// The entity secret is a 32-byte key that authorizes every DCW operation.
// Circle never stores the secret itself — only a registered ciphertext.
//
// This script registers an entity secret with Circle and downloads the
// recovery file. Run it ONCE:  node agent/setup-entity-secret.js
//
// Prerequisites in .env:
//   CIRCLE_API_KEY       — the Circle API key
//   CIRCLE_ENTITY_SECRET — a 32-byte hex secret (generate with the SDK's
//                          generateEntitySecret(), then save it here)
//
// After a successful run:
//   - the entity secret is registered with Circle,
//   - a recovery file is written into the project root — keep it safe,
//   - provision-wallets.js can then create wallets.

import 'dotenv/config';
import { registerEntitySecretCiphertext } from '@circle-fin/developer-controlled-wallets';

const apiKey = process.env.CIRCLE_API_KEY;
const entitySecret = process.env.CIRCLE_ENTITY_SECRET;

if (!apiKey || !entitySecret) {
  console.error('[setup] missing CIRCLE_API_KEY or CIRCLE_ENTITY_SECRET in .env');
  process.exit(1);
}

console.log('[setup] registering entity secret with Circle…');

// recoveryFileDownloadPath expects a directory; Circle writes the recovery
// file into it. '.' = the project root (the gitignored recovery file lands here).
const response = await registerEntitySecretCiphertext({
  apiKey,
  entitySecret,
  recoveryFileDownloadPath: '.',
});

console.log('[setup] entity secret registered ✓');
console.log('[setup] recovery file written to the project root — keep it safe');
console.log('[setup] you can now run: node agent/provision-wallets.js');

if (!response?.data?.recoveryFile) {
  console.warn('[setup] note: no recovery file in response');
}
