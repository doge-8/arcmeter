// dashboard/src/components/ChannelStatus.tsx
//
// Channel balance cards plus the nanopayments headline metric: how many
// zero-gas off-chain vouchers were signed versus how many on-chain settlement
// transactions actually happened.

import { formatUsdc, type ChannelState } from '../lib/chain';
import { addressExplorerLink } from '../config';

/** Shortens an address for display: 0x1234…abcd. */
function shortAddr(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

/** One labelled wallet-address row, linking to the explorer when available. */
function PartyRow({ label, address }: { label: string; address?: string }) {
  if (!address) return null;
  const link = addressExplorerLink(address);
  return (
    <div className="party">
      <span className="party-label">{label}</span>
      {link ? (
        <a className="party-addr" href={link} target="_blank" rel="noreferrer">
          {shortAddr(address)}
        </a>
      ) : (
        <span className="party-addr">{shortAddr(address)}</span>
      )}
    </div>
  );
}

interface Props {
  /** On-chain channel state, or null while still loading. */
  channel: ChannelState | null;
  /** Latest cumulative USDC owed, from the metering agent's meter topic. */
  settledUsdc: number;
  /** Count of off-chain vouchers signed so far (from meter topic). */
  voucherCount: number;
  /** Count of on-chain settlement transactions observed (ChannelClosed events). */
  settlementCount: number;
  /** Error string if the channel could not be read. */
  error?: string | null;
}

export function ChannelStatus({
  channel,
  settledUsdc,
  voucherCount,
  settlementCount,
  error,
}: Props) {
  const depositUsdc = channel ? Number(formatUsdc(channel.deposit)) : null;
  // Once the channel is closed, deposit() reads 0; before that, remaining is
  // the escrow minus what the latest voucher would settle.
  const remaining =
    depositUsdc === null
      ? null
      : channel?.closed
        ? 0
        : Math.max(depositUsdc - settledUsdc, 0);

  return (
    <section className="panel">
      <h2 className="panel-title">Payment Channel</h2>
      <p className="panel-sub">
        {error
          ? `⚠ ${error}`
          : channel
            ? channel.closed
              ? 'channel closed — settled'
              : 'channel open — escrow live'
            : 'reading channel…'}
      </p>

      {/* The two machines this channel binds — their real on-chain identity. */}
      <div className="parties">
        <PartyRow label="Consumer" address={channel?.consumer} />
        <PartyRow label="Provider" address={channel?.provider} />
      </div>

      <div className="cards">
        <div className="card">
          <span className="card-label">Escrowed</span>
          <span className="card-value">
            {depositUsdc !== null ? depositUsdc.toFixed(6) : '—'}
          </span>
          <span className="card-unit">USDC</span>
        </div>
        <div className="card">
          <span className="card-label">Settled (latest voucher)</span>
          <span className="card-value">{settledUsdc.toFixed(6)}</span>
          <span className="card-unit">USDC</span>
        </div>
        <div className="card">
          <span className="card-label">Remaining</span>
          <span className="card-value">
            {remaining !== null ? remaining.toFixed(6) : '—'}
          </span>
          <span className="card-unit">USDC</span>
        </div>
      </div>

      {/* The nanopayments headline: many free signatures, one on-chain tx. */}
      <div className="nano">
        <div className="nano-side">
          <span className="nano-num">{voucherCount}</span>
          <span className="nano-label">off-chain vouchers signed</span>
          <span className="nano-tag nano-tag-free">0 gas</span>
        </div>
        <div className="nano-vs">vs</div>
        <div className="nano-side">
          <span className="nano-num">{settlementCount}</span>
          <span className="nano-label">on-chain settlements</span>
          <span className="nano-tag nano-tag-chain">on-chain tx</span>
        </div>
      </div>
    </section>
  );
}
