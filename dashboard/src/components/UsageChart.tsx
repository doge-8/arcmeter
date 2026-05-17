// dashboard/src/components/UsageChart.tsx
//
// Live power-usage chart. Plots cumulative kWh against time, appending a point
// per incoming usage tick and keeping a sliding window of the most recent ones.

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DEVICE_ID } from '../config';

export interface UsagePoint {
  /** wall-clock label, e.g. "14:32:05" */
  time: string;
  /** cumulative kWh metered so far */
  cumulativeKwh: number;
}

interface Props {
  data: UsagePoint[];
}

export function UsageChart({ data }: Props) {
  return (
    <section className="panel">
      <h2 className="panel-title">Live Power Usage</h2>
      <p className="panel-sub">Cumulative kWh metered from {DEVICE_ID} telemetry</p>
      <div className="chart-wrap">
        {data.length === 0 ? (
          <div className="empty">waiting for telemetry…</div>
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -8 }}>
              <defs>
                <linearGradient id="usageFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.5} />
                  <stop offset="100%" stopColor="#38bdf8" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#1e293b" vertical={false} />
              <XAxis dataKey="time" stroke="#475569" fontSize={11} tickLine={false} />
              <YAxis
                stroke="#475569"
                fontSize={11}
                tickLine={false}
                width={56}
                tickFormatter={(v) => Number(v).toFixed(3)}
              />
              <Tooltip
                contentStyle={{
                  background: '#0f172a',
                  border: '1px solid #1e293b',
                  borderRadius: 8,
                  fontSize: 12,
                }}
                labelStyle={{ color: '#94a3b8' }}
                formatter={(v) => [`${Number(v).toFixed(4)} kWh`, 'cumulative']}
              />
              <Area
                type="monotone"
                dataKey="cumulativeKwh"
                stroke="#38bdf8"
                strokeWidth={2}
                fill="url(#usageFill)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
