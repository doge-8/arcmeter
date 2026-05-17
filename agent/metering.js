// agent/metering.js
//
// Metering Agent — runs on the consumer side.
//
// Subscribes to the device's usage telemetry, accumulates total kWh, converts
// it to a cumulative USDC amount, and signs a fresh off-chain voucher for every
// tick. Each voucher costs zero gas: it is just a signature. Only the latest
// voucher is persisted (to voucher.json) — the provider redeems that one once.

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import 'dotenv/config';
import mqtt from 'mqtt';
import { privateKeyToAccount } from 'viem/accounts';

import { signVoucher } from './lib/voucher.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const VOUCHER_PATH = join(__dirname, '..', 'voucher.json');

const BROKER = process.env.MQTT_BROKER ?? 'mqtt://broker.emqx.io:1883';
const TOPIC = process.env.MQTT_TOPIC ?? 'arcmeter/device-01/usage';
// Status topic the dashboard subscribes to. Derived from the usage topic so
// device, agent and dashboard stay on one topic prefix.
const TOPIC_METER = TOPIC.replace(/\/usage$/, '/meter');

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

/** Converts cumulative kWh to a cumulative USDC amount in base units (6 dp). */
function toUsdcBaseUnits(kWh) {
  const usdc = kWh * RATE_USDC_PER_KWH;
  // Round to whole base units so the on-chain integer matches the signed value.
  return BigInt(Math.round(usdc * Number(10n ** USDC_DECIMALS)));
}

const client = mqtt.connect(BROKER, {
  clientId: `arcmeter-metering-${Math.random().toString(16).slice(2, 8)}`,
});

client.on('connect', () => {
  console.log(`[metering] connected to ${BROKER}`);
  console.log(`[metering] channel  ${CHANNEL_ADDRESS}`);
  console.log(`[metering] consumer ${consumer.address}`);
  console.log(`[metering] tariff   ${RATE_USDC_PER_KWH} USDC/kWh`);
  console.log(`[metering] meter -> "${TOPIC_METER}" (dashboard)\n`);
  client.subscribe(TOPIC, (err) => {
    if (err) {
      console.error('[metering] subscribe failed:', err.message);
      process.exit(1);
    }
    console.log(`[metering] subscribed to "${TOPIC}"\n`);
  });
});

client.on('message', async (_topic, payload) => {
  let reading;
  try {
    reading = JSON.parse(payload.toString());
  } catch {
    console.warn('[metering] dropped malformed telemetry');
    return;
  }

  totalKwh += reading.kWh;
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

  // Broadcast accumulated meter state for the dashboard to render. This is a
  // pure status broadcast — it does not touch the signing or channel logic.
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
});

client.on('error', (err) => {
  console.error('[metering] MQTT error:', err.message);
  process.exit(1);
});

process.on('SIGINT', () => {
  console.log('\n[metering] shutting down — latest voucher left in voucher.json');
  client.end(() => process.exit(0));
});
