// agent/lib/modbus.js
//
// Modbus TCP client wrapper for the metering agent. Connects to the simulated
// industrial meter (simulator/modbus-meter.js) and polls its cumulative kWh.
//
// The meter stores cumulative watt-hours (kWh * 1000) as a 32-bit value split
// across two 16-bit holding registers; this module reassembles it and returns
// a kWh number.

import ModbusRTU from 'modbus-serial';

/**
 * Opens a Modbus TCP connection to the meter.
 * @param {object} opts
 * @param {string} opts.host  meter host
 * @param {number} opts.port  meter TCP port
 * @param {number} [opts.unitId=1] Modbus unit id
 * @returns {Promise<ModbusRTU>} a connected client
 */
export async function connectMeter({ host, port, unitId = 1 }) {
  const client = new ModbusRTU();
  await client.connectTCP(host, { port });
  client.setID(unitId);
  return client;
}

/**
 * Reads the meter's cumulative energy.
 * @param {ModbusRTU} client a connected Modbus client
 * @param {number} register base register (high word; low word is register+1)
 * @returns {Promise<number>} cumulative energy in kWh
 */
export async function readCumulativeKwh(client, register) {
  // Read the two registers holding the 32-bit watt-hour counter.
  const { data } = await client.readHoldingRegisters(register, 2);
  const high = data[0] ?? 0;
  const low = data[1] ?? 0;
  const wattHours = (high << 16) | low;
  return wattHours / 1000;
}

/**
 * Polls the meter at a fixed interval, invoking `onReading` with each kWh value.
 * @param {object} opts
 * @param {ModbusRTU} opts.client
 * @param {number} opts.register
 * @param {number} opts.intervalMs
 * @param {(kWh: number) => void} opts.onReading
 * @returns {() => void} a stop function
 */
export function pollMeter({ client, register, intervalMs, onReading }) {
  const timer = setInterval(async () => {
    try {
      const kWh = await readCumulativeKwh(client, register);
      onReading(kWh);
    } catch (err) {
      console.error('[modbus] poll error:', err.message);
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
