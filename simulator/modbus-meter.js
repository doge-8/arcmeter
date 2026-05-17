// simulator/modbus-meter.js
//
// Simulated industrial power meter exposed over Modbus TCP — the Phase 3
// replacement for the MQTT device simulator. Real industrial meters publish
// their readings through Modbus holding registers; this models that.
//
// The meter keeps a monotonically increasing kWh counter. Because Modbus
// registers are 16-bit, the cumulative reading is stored as a fixed-point
// integer (kWh x 1000, i.e. watt-hours) split across two registers — the
// standard way real meters expose a 32-bit value:
//   register MODBUS_REGISTER     -> high 16 bits of (kWh * 1000)
//   register MODBUS_REGISTER + 1 -> low  16 bits of (kWh * 1000)

import ModbusRTU from 'modbus-serial';

const PORT = Number(process.env.MODBUS_PORT ?? 5020);
const HOST = process.env.MODBUS_HOST ?? '0.0.0.0';
// Base register holding the high word of the cumulative reading.
const REGISTER = Number(process.env.MODBUS_REGISTER ?? 0);
const TICK_MS = 1000;

/** Cumulative energy in watt-hours (kWh * 1000), as an integer. */
let cumulativeWh = 0;

// Advance the meter every second by a random 1–5 Wh increment
// (0.001–0.005 kWh), the same draw profile as the MQTT simulator.
setInterval(() => {
  cumulativeWh += 1 + Math.floor(Math.random() * 5);
  console.log(
    `[modbus-meter] cumulative = ${(cumulativeWh / 1000).toFixed(3)} kWh ` +
      `(${cumulativeWh} Wh)`,
  );
}, TICK_MS);

// Modbus data vector: serves the cumulative reading as two 16-bit registers.
const vector = {
  getHoldingRegister(addr) {
    if (addr === REGISTER) return (cumulativeWh >>> 16) & 0xffff; // high word
    if (addr === REGISTER + 1) return cumulativeWh & 0xffff; // low word
    return 0;
  },
  getInputRegister(addr) {
    return vector.getHoldingRegister(addr);
  },
};

const server = new ModbusRTU.ServerTCP(vector, {
  host: HOST,
  port: PORT,
  unitID: 1,
});

server.on('socketError', (err) => {
  console.error('[modbus-meter] socket error:', err.message);
});

server.on('serverError', (err) => {
  console.error('[modbus-meter] server error:', err.message);
});

console.log(`[modbus-meter] Modbus TCP server listening on ${HOST}:${PORT}`);
console.log(
  `[modbus-meter] cumulative kWh*1000 in registers ${REGISTER} (high) / ${REGISTER + 1} (low)\n`,
);

process.on('SIGINT', () => {
  console.log('\n[modbus-meter] shutting down');
  server.close(() => process.exit(0));
});
