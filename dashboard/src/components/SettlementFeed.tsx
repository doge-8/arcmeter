// dashboard/src/components/SettlementFeed.tsx
//
// Settlement event stream. Each ChannelClosed event redeemed on-chain shows up
// here as a row with the settled amount, refund, tx hash and block.

import { formatUsdc, type SettlementEvent } from '../lib/chain';
import { txExplorerLink } from '../config';

interface Props {
  events: SettlementEvent[];
}

function shortHash(hash: string): string {
  if (hash.length <= 14) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

export function SettlementFeed({ events }: Props) {
  return (
    <section className="panel">
      <h2 className="panel-title">Settlement Feed</h2>
      <p className="panel-sub">On-chain ChannelClosed events — the one tx that clears it all</p>

      {events.length === 0 ? (
        <div className="empty">no settlements yet — run the provider agent</div>
      ) : (
        <ul className="feed">
          {events.map((e) => {
            const link = txExplorerLink(e.txHash);
            return (
              <li key={e.txHash} className="feed-row">
                <div className="feed-main">
                  <span className="feed-amount">
                    {formatUsdc(e.cumulativeAmount)} USDC
                  </span>
                  <span className="feed-meta">
                    settled · {formatUsdc(e.refund)} USDC refunded
                  </span>
                </div>
                <div className="feed-side">
                  <span className="feed-block">block #{e.blockNumber.toString()}</span>
                  {link ? (
                    <a className="feed-hash" href={link} target="_blank" rel="noreferrer">
                      {shortHash(e.txHash)}
                    </a>
                  ) : (
                    <span className="feed-hash">{shortHash(e.txHash)}</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
