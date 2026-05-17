// agent/provider.js
//
// Provider Agent — runs on the resource provider side.
//
// Reads the latest off-chain voucher (voucher.json) and redeems it on-chain by
// calling PaymentChannel.close(). This is the *single* settlement transaction:
// every metered tick before it was free. The script reports the tx hash, the
// settled amount, and the confirmation latency — Arc's deterministic finality
// means that latency is a hard bound, not a probabilistic estimate.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import 'dotenv/config';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { verifyVoucher } from './lib/voucher.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const VOUCHER_PATH = join(__dirname, '..', 'voucher.json');

const RPC_URL = process.env.RPC_URL ?? 'http://127.0.0.1:8545';
const PROVIDER_PRIVATE_KEY = process.env.PROVIDER_PRIVATE_KEY;
const CONSUMER_ADDRESS = process.env.CONSUMER_ADDRESS;

// Minimal ABI — only what the provider needs to settle and inspect the channel.
const CHANNEL_ABI = [
  {
    type: 'function',
    name: 'close',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'cumulativeAmount', type: 'uint256' },
      { name: 'sig', type: 'bytes' },
    ],
    outputs: [],
  },
  { type: 'function', name: 'closed', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'consumer', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'deposit', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
];

const USDC_DECIMALS = 6n;

function fmtUsdc(baseUnits) {
  return (Number(baseUnits) / Number(10n ** USDC_DECIMALS)).toFixed(6);
}

async function main() {
  if (!PROVIDER_PRIVATE_KEY) {
    console.error('[provider] missing PROVIDER_PRIVATE_KEY in .env');
    process.exit(1);
  }

  // Load the latest voucher produced by the metering agent.
  let voucher;
  try {
    voucher = JSON.parse(readFileSync(VOUCHER_PATH, 'utf8'));
  } catch {
    console.error('[provider] no voucher.json — run the metering agent first');
    process.exit(1);
  }

  const channelAddr = voucher.channelAddr;
  const cumulativeAmount = BigInt(voucher.cumulativeAmount);
  const { signature } = voucher;

  console.log('[provider] loaded voucher:');
  console.log(`  channel  ${channelAddr}`);
  console.log(`  amount   ${fmtUsdc(cumulativeAmount)} USDC`);

  // Local self-check before paying gas: confirm the signature is the consumer's.
  if (CONSUMER_ADDRESS) {
    const ok = await verifyVoucher(channelAddr, cumulativeAmount, signature, CONSUMER_ADDRESS);
    if (!ok) {
      console.error('[provider] voucher signature does not match consumer — aborting');
      process.exit(1);
    }
    console.log('  signature verified against consumer ✓');
  }

  const account = privateKeyToAccount(PROVIDER_PRIVATE_KEY);
  const transport = http(RPC_URL);
  const publicClient = createPublicClient({ transport });
  const walletClient = createWalletClient({ account, transport });

  const alreadyClosed = await publicClient.readContract({
    address: channelAddr,
    abi: CHANNEL_ABI,
    functionName: 'closed',
  });
  if (alreadyClosed) {
    console.error('[provider] channel already closed — nothing to settle');
    process.exit(1);
  }

  console.log(`\n[provider] submitting close() to ${RPC_URL} ...`);
  const submittedAt = Date.now();

  const txHash = await walletClient.writeContract({
    address: channelAddr,
    abi: CHANNEL_ABI,
    functionName: 'close',
    args: [cumulativeAmount, signature],
  });
  console.log(`[provider] tx hash    ${txHash}`);

  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  const elapsedMs = Date.now() - submittedAt;

  console.log('\n[provider] settled ✓');
  console.log(`  block        ${receipt.blockNumber}`);
  console.log(`  status       ${receipt.status}`);
  console.log(`  settled      ${fmtUsdc(cumulativeAmount)} USDC -> provider`);
  console.log(`  finality     ${elapsedMs} ms  (deterministic on Arc)`);
}

main().catch((err) => {
  console.error('[provider] error:', err.shortMessage ?? err.message);
  process.exit(1);
});
