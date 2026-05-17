// dashboard/src/App.tsx
//
// ArcMeter dashboard — assembles the three panels and owns all live state:
//   · MQTT usage ticks   -> UsageChart
//   · MQTT meter state   -> ChannelStatus
//   · on-chain reads     -> ChannelStatus (escrow)
//   · ChannelClosed evts -> SettlementFeed + settlement count

import { useEffect, useRef, useState } from 'react';

import { UsageChart, type UsagePoint } from './components/UsageChart';
import { ChannelStatus } from './components/ChannelStatus';
import { SettlementFeed } from './components/SettlementFeed';
import { connectMqtt, type MeterState, type UsageTick } from './lib/mqtt';
import {
  fetchPastSettlements,
  readChannelState,
  watchSettlements,
  type ChannelState,
  type SettlementEvent,
} from './lib/chain';
import { CHANNEL_ADDRESS, DEPLOY_BLOCK, DEVICE_ID } from './config';
import './App.css';

/** Sliding-window size for the usage chart. */
const MAX_POINTS = 60;

function timeLabel(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour12: false });
}

export default function App() {
  const [usage, setUsage] = useState<UsagePoint[]>([]);
  const [meter, setMeter] = useState<MeterState | null>(null);
  const [channel, setChannel] = useState<ChannelState | null>(null);
  const [channelError, setChannelError] = useState<string | null>(null);
  const [settlements, setSettlements] = useState<SettlementEvent[]>([]);
  const [mqttUp, setMqttUp] = useState(false);

  // Running cumulative kWh, accumulated from raw usage ticks.
  const cumulativeKwh = useRef(0);

  // --- MQTT: usage ticks + meter state ---
  useEffect(() => {
    const disconnect = connectMqtt({
      onStatus: setMqttUp,
      onUsage: (tick: UsageTick) => {
        cumulativeKwh.current += tick.kWh;
        setUsage((prev) => {
          const next = [
            ...prev,
            { time: timeLabel(tick.ts), cumulativeKwh: cumulativeKwh.current },
          ];
          return next.slice(-MAX_POINTS);
        });
      },
      onMeter: (state: MeterState) => setMeter(state),
    });
    return disconnect;
  }, []);

  // --- on-chain: poll channel state + watch settlement events ---
  useEffect(() => {
    if (!CHANNEL_ADDRESS) {
      setChannelError('VITE_CHANNEL_ADDRESS not set — see dashboard/.env');
      return;
    }
    let cancelled = false;

    const refresh = async () => {
      try {
        const state = await readChannelState();
        if (!cancelled) {
          setChannel(state);
          setChannelError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setChannelError(err instanceof Error ? err.message : String(err));
        }
      }
    };
    refresh();
    const poll = setInterval(refresh, 5000);

    // Merge a settlement into state, newest first, de-duplicated by tx hash.
    const addSettlement = (event: SettlementEvent) => {
      setSettlements((prev) =>
        prev.some((e) => e.txHash === event.txHash)
          ? prev
          : [event, ...prev].sort((a, b) =>
              Number(b.blockNumber - a.blockNumber),
            ),
      );
    };

    // Backfill past ChannelClosed events so an already-settled channel still
    // shows its history on load — watchContractEvent only sees new events.
    fetchPastSettlements(DEPLOY_BLOCK)
      .then((past) => past.forEach(addSettlement))
      .catch((err) => console.warn('[settlements] backfill failed:', err));

    const unwatch = watchSettlements((event) => {
      addSettlement(event);
      // A settlement closes the channel — refresh state promptly.
      refresh();
    });

    return () => {
      cancelled = true;
      clearInterval(poll);
      unwatch();
    };
  }, []);

  const settledUsdc = meter?.cumulativeUSDC ?? 0;
  const voucherCount = meter?.voucherCount ?? 0;

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1>ArcMeter</h1>
          <p className="tagline">
            M2M USDC nanopayments — metered usage settled on Arc
          </p>
        </div>
        <div className="header-badges">
          <div className="device-badge" title="Metered device (telemetry topic)">
            <span className="device-dot" />
            {DEVICE_ID}
          </div>
          <div className={`conn ${mqttUp ? 'conn-up' : 'conn-down'}`}>
            <span className="dot" />
            {mqttUp ? 'telemetry live' : 'telemetry offline'}
          </div>
        </div>
      </header>

      <main className="grid">
        <UsageChart data={usage} />
        <ChannelStatus
          channel={channel}
          settledUsdc={settledUsdc}
          voucherCount={voucherCount}
          settlementCount={settlements.length}
          error={channelError}
        />
        <SettlementFeed events={settlements} />
      </main>

      <footer className="app-footer">
        ArcMeter Phase 2 dashboard · usage over MQTT, channel state &amp; events over viem
      </footer>
    </div>
  );
}
