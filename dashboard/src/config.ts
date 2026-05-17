// dashboard/src/config.ts
//
// All environment-dependent values in one place. Defaults point at a local
// stack (anvil + the public emqx broker). Override via a dashboard/.env file
// using VITE_-prefixed keys to point at Arc Testnet instead.

/** JSON-RPC endpoint for reading the PaymentChannel contract. */
export const RPC_URL: string =
  import.meta.env.VITE_RPC_URL ?? 'http://127.0.0.1:8545';

/** Deployed PaymentChannel address. Must be set before the dashboard is useful. */
export const CHANNEL_ADDRESS = (import.meta.env.VITE_CHANNEL_ADDRESS ??
  '') as `0x${string}`;

/** USDC (or MockERC20) token address — shown for reference. */
export const USDC_ADDRESS = (import.meta.env.VITE_USDC_ADDRESS ??
  '') as `0x${string}`;

/**
 * MQTT-over-WebSocket broker URL. Browsers cannot speak MQTT over raw TCP,
 * so this must be a ws:// or wss:// endpoint. The public emqx broker exposes
 * one at ws://broker.emqx.io:8083/mqtt — and simulator/device.js must publish
 * to the *same* broker (it connects over TCP 1883, same broker, same topics).
 */
export const MQTT_WS_URL: string =
  import.meta.env.VITE_MQTT_WS_URL ?? 'ws://broker.emqx.io:8083/mqtt';

/** Topic prefix shared by the device, the metering agent and this dashboard. */
export const TOPIC_PREFIX: string =
  import.meta.env.VITE_TOPIC_PREFIX ?? 'arcmeter/device-01';

/**
 * Human-readable device label — the last segment of the topic prefix.
 * e.g. "arcmeter/device-01" -> "device-01". A readable nickname only; the
 * machine's real on-chain identity is its wallet address.
 */
export const DEVICE_ID: string = TOPIC_PREFIX.split('/').pop() || TOPIC_PREFIX;

/** Telemetry topic the simulated device publishes raw usage ticks to. */
export const TOPIC_USAGE = `${TOPIC_PREFIX}/usage`;

/** Status topic the metering agent publishes accumulated meter state to. */
export const TOPIC_METER = `${TOPIC_PREFIX}/meter`;

/** Block explorer base URL for linking settlement transactions. Empty = no link. */
export const EXPLORER_URL: string = import.meta.env.VITE_EXPLORER_URL ?? '';

/**
 * Block to start scanning for past ChannelClosed events from. Set this near the
 * channel's deploy block so the historical-event query stays in a small range
 * (some RPCs reject very large getLogs spans). Unset = scan from genesis.
 */
export const DEPLOY_BLOCK: bigint | undefined = import.meta.env.VITE_DEPLOY_BLOCK
  ? BigInt(import.meta.env.VITE_DEPLOY_BLOCK)
  : undefined;

/** USDC has 6 decimals — used to format on-chain integers as human amounts. */
export const USDC_DECIMALS = 6;

/** Builds an explorer link for a tx hash, or returns null if no explorer set. */
export function txExplorerLink(hash: string): string | null {
  if (!EXPLORER_URL) return null;
  return `${EXPLORER_URL.replace(/\/$/, '')}/tx/${hash}`;
}

/** Builds an explorer link for an address, or returns null if no explorer set. */
export function addressExplorerLink(address: string): string | null {
  if (!EXPLORER_URL) return null;
  return `${EXPLORER_URL.replace(/\/$/, '')}/address/${address}`;
}
