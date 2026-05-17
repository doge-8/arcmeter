// dashboard/src/lib/mqtt.ts
//
// MQTT-over-WebSocket subscriber for the dashboard. Connects to the same broker
// the device simulator and metering agent use, and surfaces two streams:
//   - raw usage ticks  (arcmeter/device-01/usage)
//   - metering state   (arcmeter/device-01/meter)

import mqtt, { type MqttClient } from 'mqtt';
import { MQTT_WS_URL, TOPIC_USAGE, TOPIC_METER } from '../config';

/** A raw usage telemetry tick from the device. */
export interface UsageTick {
  ts: number;
  kWh: number;
}

/** Accumulated meter state published by the metering agent per signed voucher. */
export interface MeterState {
  totalKwh: number;
  cumulativeUSDC: number;
  voucherCount: number;
  ts: number;
}

export interface MqttHandlers {
  onUsage?: (tick: UsageTick) => void;
  onMeter?: (state: MeterState) => void;
  onStatus?: (connected: boolean) => void;
}

/**
 * Opens an MQTT-over-WebSocket connection and routes messages to handlers.
 * @returns a disconnect function
 */
export function connectMqtt(handlers: MqttHandlers): () => void {
  const client: MqttClient = mqtt.connect(MQTT_WS_URL, {
    clientId: `arcmeter-dashboard-${Math.random().toString(16).slice(2, 8)}`,
    reconnectPeriod: 3000,
  });

  client.on('connect', () => {
    handlers.onStatus?.(true);
    client.subscribe([TOPIC_USAGE, TOPIC_METER]);
  });

  client.on('reconnect', () => handlers.onStatus?.(false));
  client.on('close', () => handlers.onStatus?.(false));
  client.on('error', (err) => console.error('[mqtt] error:', err.message));

  client.on('message', (topic, payload) => {
    let data: unknown;
    try {
      data = JSON.parse(payload.toString());
    } catch {
      return; // ignore malformed payloads
    }
    if (topic === TOPIC_USAGE) {
      handlers.onUsage?.(data as UsageTick);
    } else if (topic === TOPIC_METER) {
      handlers.onMeter?.(data as MeterState);
    }
  });

  return () => {
    client.end(true);
  };
}
