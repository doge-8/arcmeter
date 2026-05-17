// dashboard/src/lib/chain.ts
//
// Read-only on-chain access for the dashboard: a viem public client that reads
// PaymentChannel state and watches its ChannelClosed settlement events.

import { createPublicClient, http, formatUnits } from 'viem';
import { CHANNEL_ADDRESS, RPC_URL, USDC_DECIMALS } from '../config';

/** Minimal ABI — only the views and event the dashboard needs. */
export const CHANNEL_ABI = [
  { type: 'function', name: 'deposit', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'closed', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'consumer', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'provider', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'expiry', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  {
    type: 'event',
    name: 'ChannelClosed',
    inputs: [
      { name: 'cumulativeAmount', type: 'uint256', indexed: false },
      { name: 'refund', type: 'uint256', indexed: false },
    ],
  },
] as const;

export const publicClient = createPublicClient({
  transport: http(RPC_URL),
});

/** On-chain snapshot of the channel. */
export interface ChannelState {
  deposit: bigint;
  closed: boolean;
  consumer: `0x${string}`;
  provider: `0x${string}`;
}

/** A settlement event surfaced in the dashboard feed. */
export interface SettlementEvent {
  cumulativeAmount: bigint;
  refund: bigint;
  txHash: string;
  blockNumber: bigint;
  /** ms latency from when the dashboard subscribed/saw it — best-effort. */
  observedAt: number;
}

/** Formats a USDC base-unit integer as a human-readable decimal string. */
export function formatUsdc(baseUnits: bigint): string {
  return formatUnits(baseUnits, USDC_DECIMALS);
}

/** Reads the current channel state. Throws if CHANNEL_ADDRESS is unset/invalid. */
export async function readChannelState(): Promise<ChannelState> {
  if (!CHANNEL_ADDRESS) {
    throw new Error('VITE_CHANNEL_ADDRESS is not set — see dashboard/.env');
  }
  const [deposit, closed, consumer, provider] = await Promise.all([
    publicClient.readContract({ address: CHANNEL_ADDRESS, abi: CHANNEL_ABI, functionName: 'deposit' }),
    publicClient.readContract({ address: CHANNEL_ADDRESS, abi: CHANNEL_ABI, functionName: 'closed' }),
    publicClient.readContract({ address: CHANNEL_ADDRESS, abi: CHANNEL_ABI, functionName: 'consumer' }),
    publicClient.readContract({ address: CHANNEL_ADDRESS, abi: CHANNEL_ABI, functionName: 'provider' }),
  ]);
  return { deposit, closed, consumer, provider };
}

// Arc Testnet's RPC caps eth_getLogs at a 10,000-block range per call, so the
// scan is done in windows below that limit.
const LOG_WINDOW = 9000n;

// A channel closes exactly once, within minutes of deployment. So the
// historical scan only needs to cover the channel's lifetime — NOT the whole
// chain. Scanning `deployBlock -> head` on a long-lived testnet would be
// hundreds of getLogs calls and the RPC rate-limits long before it finishes,
// leaving the settlement feed empty. Cap the scan to a fixed window past
// `fromBlock` instead — a constant, small number of calls regardless of how
// far the chain head has advanced.
const MAX_SCAN_BLOCKS = 120000n;

/**
 * Fetches past ChannelClosed events so an already-settled channel still shows
 * its settlement history on load. `watchContractEvent` only sees *new* events,
 * so without this a channel closed before the dashboard opened looks empty.
 *
 * Scans in <=9000-block windows from `fromBlock`, but only across a bounded
 * `MAX_SCAN_BLOCKS` span (capped at the chain head) — the channel's whole life
 * fits well within that, and it keeps the scan to a fixed handful of calls.
 *
 * @param fromBlock starting block; pass the channel's deploy block.
 */
export async function fetchPastSettlements(
  fromBlock = 0n,
): Promise<SettlementEvent[]> {
  if (!CHANNEL_ADDRESS) return [];

  const head = await publicClient.getBlockNumber();
  const scanEnd = fromBlock + MAX_SCAN_BLOCKS < head ? fromBlock + MAX_SCAN_BLOCKS : head;
  const settlements: SettlementEvent[] = [];

  for (let start = fromBlock; start <= scanEnd; start += LOG_WINDOW + 1n) {
    const end = start + LOG_WINDOW < scanEnd ? start + LOG_WINDOW : scanEnd;
    let logs;
    try {
      logs = await publicClient.getContractEvents({
        address: CHANNEL_ADDRESS,
        abi: CHANNEL_ABI,
        eventName: 'ChannelClosed',
        fromBlock: start,
        toBlock: end,
      });
    } catch {
      // Skip a window the RPC rejects rather than failing the whole feed.
      continue;
    }
    for (const log of logs) {
      settlements.push({
        cumulativeAmount: log.args.cumulativeAmount ?? 0n,
        refund: log.args.refund ?? 0n,
        txHash: log.transactionHash ?? '',
        blockNumber: log.blockNumber ?? 0n,
        observedAt: Date.now(),
      });
    }
  }
  return settlements;
}

/**
 * Subscribes to ChannelClosed events. Returns an unwatch function.
 * @param onSettlement called once per ChannelClosed log
 */
export function watchSettlements(
  onSettlement: (event: SettlementEvent) => void,
): () => void {
  if (!CHANNEL_ADDRESS) return () => {};
  return publicClient.watchContractEvent({
    address: CHANNEL_ADDRESS,
    abi: CHANNEL_ABI,
    eventName: 'ChannelClosed',
    onLogs: (logs) => {
      for (const log of logs) {
        onSettlement({
          cumulativeAmount: log.args.cumulativeAmount ?? 0n,
          refund: log.args.refund ?? 0n,
          txHash: log.transactionHash ?? '',
          blockNumber: log.blockNumber ?? 0n,
          observedAt: Date.now(),
        });
      }
    },
  });
}
