// agent/metering.js
//
// Metering Agent — runs on the consumer side.
//
// Accumulates metered energy, converts it to a cumulative USDC amount, and
// signs a fresh off-chain voucher for every reading. Each voucher costs zero
// gas — it is just a signature. Only the latest voucher is persisted (to
// voucher.json); the provider redeems that one once.
//
// The usage data source is selectable via USAGE_SOURCE:
//   mqtt   — subscribe to the MQTT device simulator (Phase 1/2 path)
//   modbus — poll a Modbus TCP industrial meter (Phase 3 path, default)
//
// In both modes the agent re-publishes usage + meter state to MQTT, so the
// Phase 2 dashboard works unchanged regardless of the source.

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import 'dotenv/config';
import mqtt from 'mqtt';
import { privateKeyToAccount } from 'viem/accounts';

import { signVoucher } from './lib/voucher.js';
import { connectMeter, pollMeter } from './lib/modbus.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const VOUCHER_PATH = join(__dirname, '..', 'voucher.json');

const BROKER = process.env.MQTT_BROKER ?? 'mqtt://broker.emqx.io:1883';
const TOPIC = process.env.MQTT_TOPIC ?? 'arcmeter/device-01/usage';
// Status topic the dashboard subscribes to. Derived from the usage topic so
// device, agent and dashboard stay on one topic prefix.
const TOPIC_METER = TOPIC.replace(/\/usage$/, '/meter');

// Usage data source: 'modbus' (Phase 3 default) or 'mqtt' (Phase 1/2 path).
const USAGE_SOURCE = (process.env.USAGE_SOURCE ?? 'modbus').toLowerCase();
const MODBUS_HOST = process.env.MODBUS_HOST ?? '127.0.0.1';
const MODBUS_PORT = Number(process.env.MODBUS_PORT ?? 5020);
const MODBUS_REGISTER = Number(process.env.MODBUS_REGISTER ?? 0);

const CHANNEL_ADDRESS = process.env.CHANNEL_ADDRESS;
const CONSUMER_PRIVATE_KEY = process.env.CONSUMER_PRIVATE_KEY;

// USDC has 6 decimals. Tariff: how much USDC one kWh costs.
const USDC_DECIMALS = 6n;
const RATE_USDC_PER_KWH = 0.001;

if (!CHANNEL_ADDRESS || !CONSUMER_PRIVATE_KEY) {
  console.error('[metering] missing CHANNEL_ADDRESS or CONSUMER_PRIVATE_KEY in .env');
  process.exit(1);
}

const consumer = privateKeyToAccount(CONSUMER_PRIVATE_KEY);
let totalKwh = 0;
let voucherCount = 0;
// Previous cumulative reading, used to derive the per-tick delta for the
// dashboard's usage topic.
let lastKwh = 0;

/** Converts cumulative kWh to a cumulative USDC amount in base units (6 dp). */
function toUsdcBaseUnits(kWh) {
  const usdc = kWh * RATE_USDC_PER_KWH;
  // Round to whole base units so the on-chain integer matches the signed value.
  return BigInt(Math.round(usdc * Number(10n ** USDC_DECIMALS)));
}

const client = mqtt.connect(BROKER, {
  clientId: `arcmeter-metering-${Math.random().toString(16).slice(2, 8)}`,
});

/**
 * Core metering step, shared by every data source. Given the latest cumulative
 * kWh: signs a voucher, persists it, and broadcasts meter state to MQTT for the
 * dashboard.
 * @param {number} cumulativeKwh total metered energy so far
 * @param {boolean} republishUsage whether to also publish to the usage topic.
 *        Only the Modbus source does this — in MQTT mode the device simulator
 *        already publishes usage, and re-publishing would feed our own
 *        subscription back into itself.
 */
async function processReading(cumulativeKwh, republishUsage) {
  // Per-tick delta, for the dashboard's usage topic which expects increments.
  const deltaKwh = Math.max(cumulativeKwh - lastKwh, 0);
  lastKwh = cumulativeKwh;
  totalKwh = cumulativeKwh;
  const cumulativeAmount = toUsdcBaseUnits(totalKwh);

  const signature = await signVoucher(
    CONSUMER_PRIVATE_KEY,
    CHANNEL_ADDRESS,
    cumulativeAmount,
  );

  const voucher = {
    channelAddr: CHANNEL_ADDRESS,
    cumulativeAmount: cumulativeAmount.toString(),
    signature,
    signedAt: Date.now(),
    meta: { totalKwh: Number(totalKwh.toFixed(6)) },
  };
  writeFileSync(VOUCHER_PATH, JSON.stringify(voucher, null, 2));
  voucherCount += 1;

  const usdcHuman = Number(cumulativeAmount) / Number(10n ** USDC_DECIMALS);

  // Publish meter state to MQTT so the Phase 2 dashboard renders, independent
  // of the data source. In Modbus mode also publish the per-tick { ts, kWh }
  // increment to the usage topic (no MQTT device simulator is running there).
  if (republishUsage) {
    client.publish(TOPIC, JSON.stringify({ ts: Date.now(), kWh: Number(deltaKwh.toFixed(6)) }));
  }
  client.publish(
    TOPIC_METER,
    JSON.stringify({
      totalKwh: Number(totalKwh.toFixed(6)),
      cumulativeUSDC: usdcHuman,
      voucherCount,
      ts: Date.now(),
    }),
  );

  console.log(
    `[metering] kWh=${totalKwh.toFixed(6)}  ` +
      `due=${usdcHuman.toFixed(6)} USDC  ` +
      `voucher #${voucherCount} signed (0 gas)`,
  );
}

/** MQTT source: telemetry ticks carry an incremental kWh; accumulate them. */
function startMqttSource() {
  let accumulated = 0;
  client.subscribe(TOPIC, (err) => {
    if (err) {
      console.error('[metering] subscribe failed:', err.message);
      process.exit(1);
    }
    console.log(`[metering] source=mqtt, subscribed to "${TOPIC}"\n`);
  });
  client.on('message', async (topic, payload) => {
    if (topic !== TOPIC) return;
    let reading;
    try {
      reading = JSON.parse(payload.toString());
    } catch {
      console.warn('[metering] dropped malformed telemetry');
      return;
    }
    if (typeof reading.kWh !== 'number') return;
    accumulated += reading.kWh;
    // MQTT mode: the device simulator already owns the usage topic.
    await processReading(accumulated, false);
  });
}

/** Modbus source: the meter exposes a cumulative kWh; poll and use it directly. */
async function startModbusSource() {
  console.log(`[metering] source=modbus, connecting to ${MODBUS_HOST}:${MODBUS_PORT}…`);
  const meter = await connectMeter({ host: MODBUS_HOST, port: MODBUS_PORT });
  console.log(`[metering] polling register ${MODBUS_REGISTER} every 1s\n`);
  pollMeter({
    client: meter,
    register: MODBUS_REGISTER,
    intervalMs: 1000,
    onReading: (kWh) => {
      // The meter's reading is already cumulative — pass it straight through.
      // Modbus mode owns the usage topic, so re-publish for the dashboard.
      processReading(kWh, true).catch((err) =>
        console.error('[metering] processing error:', err.message),
      );
    },
  });
}

client.on('connect', async () => {
  console.log(`[metering] connected to ${BROKER}`);
  console.log(`[metering] channel  ${CHANNEL_ADDRESS}`);
  console.log(`[metering] consumer ${consumer.address}`);
  console.log(`[metering] tariff   ${RATE_USDC_PER_KWH} USDC/kWh`);
  console.log(`[metering] meter -> "${TOPIC_METER}" (dashboard)`);

  if (USAGE_SOURCE === 'mqtt') {
    startMqttSource();
  } else if (USAGE_SOURCE === 'modbus') {
    try {
      await startModbusSource();
    } catch (err) {
      console.error('[metering] could not connect to Modbus meter:', err.message);
      process.exit(1);
    }
  } else {
    console.error(`[metering] unknown USAGE_SOURCE "${USAGE_SOURCE}" (use mqtt|modbus)`);
    process.exit(1);
  }
});

client.on('error', (err) => {
  console.error('[metering] MQTT error:', err.message);
  process.exit(1);
});

process.on('SIGINT', () => {
  console.log('\n[metering] shutting down — latest voucher left in voucher.json');
  client.end(() => process.exit(0));
});
