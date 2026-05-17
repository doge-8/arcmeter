// agent/provision-wallets.js
//
// Provisions the two machine wallets for ArcMeter using Circle
// Developer-Controlled Wallets (DCW).
//
// This is the agentic-economy upgrade: instead of a human pasting private
// keys into .env, each machine is given a wallet *programmatically*. Circle
// custodies the keys; the entity secret authorizes operations. The script:
//   1. creates a wallet set,
//   2. creates a `consumer-machine` and a `provider-machine` wallet on
//      Arc Testnet,
//   3. prints both addresses so they can be wired into .env.
//
// Prerequisites in .env (see .env.example):
//   CIRCLE_API_KEY        — Circle API key
//   CIRCLE_ENTITY_SECRET  — registered entity secret (see setup-entity-secret.js)
//
// Run:  node agent/provision-wallets.js

import 'dotenv/config';
import { initiateDeveloperControlledWalletsClient } from '@circle-fin/developer-controlled-wallets';

const apiKey = process.env.CIRCLE_API_KEY;
const entitySecret = process.env.CIRCLE_ENTITY_SECRET;

if (!apiKey || !entitySecret) {
  console.error(
    '[provision] missing CIRCLE_API_KEY or CIRCLE_ENTITY_SECRET in .env\n' +
      '            run agent/setup-entity-secret.js first',
  );
  process.exit(1);
}

// DCW wallets for ArcMeter live on the same chain as the PaymentChannel.
const BLOCKCHAIN = 'ARC-TESTNET';

const client = initiateDeveloperControlledWalletsClient({ apiKey, entitySecret });

async function main() {
  console.log('[provision] creating wallet set "arcmeter-machines"…');
  const walletSet = await client.createWalletSet({ name: 'arcmeter-machines' });
  const walletSetId = walletSet.data?.walletSet?.id;
  if (!walletSetId) throw new Error('wallet set creation returned no id');
  console.log(`[provision] wallet set id: ${walletSetId}`);

  // Two EOA wallets on Arc Testnet — one per machine in the channel.
  console.log('[provision] creating consumer-machine + provider-machine wallets…');
  const created = await client.createWallets({
    walletSetId,
    blockchains: [BLOCKCHAIN],
    accountType: 'EOA',
    count: 2,
    metadata: [{ name: 'consumer-machine' }, { name: 'provider-machine' }],
  });

  const wallets = created.data?.wallets ?? [];
  if (wallets.length < 2) {
    throw new Error(`expected 2 wallets, got ${wallets.length}`);
  }

  console.log('\n[provision] machine wallets provisioned ✓\n');
  for (const w of wallets) {
    console.log(`  ${(w.name ?? '(unnamed)').padEnd(18)} ${w.address}`);
    console.log(`  ${''.padEnd(18)} id=${w.id}  chain=${w.blockchain}\n`);
  }

  // Each machine now owns a Circle-custodied wallet — no hand-pasted keys.
  console.log('[provision] wire these addresses into .env:');
  const consumer = wallets.find((w) => w.name === 'consumer-machine') ?? wallets[0];
  const provider = wallets.find((w) => w.name === 'provider-machine') ?? wallets[1];
  console.log(`  CONSUMER_ADDRESS=${consumer.address}`);
  console.log(`  PROVIDER_ADDRESS=${provider.address}`);
  console.log(
    '\n[provision] note: these are DCW-custodied wallets. To sign vouchers or\n' +
      '  send close() from them, use the Circle SDK signing APIs (the keys are\n' +
      '  held by Circle, not in .env). See README "Circle DCW" for scope.',
  );
}

main().catch((err) => {
  console.error('[provision] error:', err?.response?.data ?? err.message ?? err);
  process.exit(1);
});
