// simulator/device.js
//
// Simulated industrial device. Publishes a power-usage telemetry tick to an
// MQTT topic every second — stands in for a real machine reporting its draw.
//
// Telemetry shape:  { ts: <epoch ms>, kWh: <consumed this tick> }
// Topic:            arcmeter/device-01/usage

import 'dotenv/config';
import mqtt from 'mqtt';

// Broker and topic are read from .env so the device, metering agent and
// dashboard can all be pointed at the same broker/topic prefix.
const BROKER = process.env.MQTT_BROKER ?? 'mqtt://broker.emqx.io:1883';
const TOPIC = process.env.MQTT_TOPIC ?? 'arcmeter/device-01/usage';
const TICK_MS = 1000;

// Per-tick consumption: 0.001–0.005 kWh of random draw.
function sampleKwh() {
  return 0.001 + Math.random() * 0.004;
}

const client = mqtt.connect(BROKER, {
  clientId: `arcmeter-device-${Math.random().toString(16).slice(2, 8)}`,
});

client.on('connect', () => {
  console.log(`[device] connected to ${BROKER}`);
  console.log(`[device] publishing telemetry to "${TOPIC}" every ${TICK_MS}ms\n`);

  setInterval(() => {
    const reading = {
      ts: Date.now(),
      kWh: Number(sampleKwh().toFixed(6)),
    };
    client.publish(TOPIC, JSON.stringify(reading));
    console.log(`[device] tick  kWh=${reading.kWh.toFixed(6)}  ts=${reading.ts}`);
  }, TICK_MS);
});

client.on('error', (err) => {
  console.error('[device] MQTT error:', err.message);
  process.exit(1);
});

process.on('SIGINT', () => {
  console.log('\n[device] shutting down');
  client.end(() => process.exit(0));
});
