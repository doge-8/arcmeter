# ArcMeter

**Machine-to-machine USDC nanopayments for industrial equipment — metered usage, settled per-tick off-chain, redeemed once on Arc.**

![Solidity](https://img.shields.io/badge/Solidity-0.8.24-363636?logo=solidity)
![Foundry](https://img.shields.io/badge/Built%20with-Foundry-orange)
![Arc Testnet](https://img.shields.io/badge/Network-Arc%20Testnet-blue)

---

## The Problem

The machine economy needs machines that can pay each other — autonomously, by
the unit of consumption, and predictably.

A factory robot drawing power from a microgrid, a CNC cell renting compute from
an edge node, a sensor array buying bandwidth: each consumes a metered resource
continuously, and each should settle continuously. But putting every usage tick
on-chain is economically absurd — the gas to record a $0.00003 charge dwarfs the
charge itself. And a human approving each payment defeats the entire point of an
autonomous machine.

So machine settlement needs three properties at once: **per-tick granularity**,
**zero per-tick cost**, and **no human in the loop**. ArcMeter delivers all
three with a one-way payment channel.

## How It Works

```
┌──────────────────┐  MQTT topic   ┌────────────────────┐
│ Simulated device  │ ──telemetry──▶│ Metering Agent      │
│ simulator/        │  kWh tick/sec  │ agent/metering.js   │
│ publishes usage   │               │ accumulates → signs │
└──────────────────┘               └─────────┬──────────┘
                                              │ off-chain voucher
                                              │ {channelAddr, cumulativeAmount, signature}
                                              ▼
┌──────────────────┐  redeem        ┌────────────────────┐
│ Provider Agent    │ ──close()────▶ │ PaymentChannel.sol  │
│ agent/provider.js │  on-chain      │ deployed on Arc     │
│ holds latest      │  (once)        │ escrows USDC        │
│ voucher, redeems  │               └────────────────────┘
└──────────────────┘
```

ArcMeter's settlement model is a **one-way payment channel** — the standard
engineering pattern behind nanopayments:

1. **Open.** The consumer machine escrows a pool of USDC into a `PaymentChannel`
   contract (one on-chain transaction).
2. **Meter.** A simulated industrial device publishes power-usage telemetry over
   MQTT every second. The Metering Agent accumulates total kWh, converts it to a
   *cumulative* USDC amount due, and signs a fresh off-chain voucher for the new
   total. **Every tick is just a signature — zero gas, instant.**
3. **Settle.** The Provider Agent holds the latest voucher and redeems it once
   via `close()`. The contract pays the provider the cumulative amount and
   refunds the unused remainder to the consumer — atomically, in one
   transaction.

Because each voucher commits to the *cumulative* total, the latest voucher
supersedes every earlier one. Thousands of metered ticks collapse into a single
settlement transaction. That is why a payment channel — not "one tx per tick" —
is the correct implementation of nanopayments.

If the provider never redeems, the consumer is not stranded: after the channel's
`expiry` the consumer calls `reclaim()` and recovers the full deposit.

## Why Arc

Machine settlement is a real-time control problem, and real-time control needs
**deterministic finality** — a hard, known upper bound on when a payment is
final, not a probabilistic "wait N confirmations."

A robot cell deciding whether to start the next job needs to know its last
settlement *cleared*, with the same certainty a PLC scan cycle completes. Arc,
Circle's stablecoin Layer-1, gives settlement that determinism, and prices it in
USDC — a unit a machine can reason about without an oracle.

This project comes out of an industrial-automation background: deterministic
real-time systems, where "it'll probably finish in time" is never an acceptable
guarantee. ArcMeter applies that same engineering standard to on-chain
settlement — the Provider Agent even reports per-settlement finality latency, so
the determinism is visible, not assumed.

## Run Locally

Prerequisites: [Foundry](https://book.getfoundry.sh/getting-started/installation)
and Node.js ≥ 20.

```bash
# 1. Install dependencies
npm install
cd contracts && forge install && cd ..

# 2. Run the contract test suite (8 tests)
cd contracts && forge test -vv && cd ..

# 3. Start a local chain (leave running in its own terminal)
anvil

# --- in another terminal: deploy ---

# 4. Deploy MockERC20 as a stand-in USDC, mint to the consumer
cd contracts
CONSUMER=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
CONSUMER_PK=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
USDC=$(forge create test/MockERC20.sol:MockERC20 \
  --rpc-url http://127.0.0.1:8545 --private-key $CONSUMER_PK --broadcast --json \
  | python3 -c 'import sys,json;print(json.load(sys.stdin)["deployedTo"])')
cast send $USDC "mint(address,uint256)" $CONSUMER 1000000000 \
  --rpc-url http://127.0.0.1:8545 --private-key $CONSUMER_PK

# 5. Deploy the PaymentChannel (consumer escrows 1000 USDC)
PRIVATE_KEY=$CONSUMER_PK \
USDC_ADDRESS=$USDC \
PROVIDER_ADDRESS=0x70997970C51812dc3A010C7d01b50e0d17dc79C8 \
DEPOSIT_AMOUNT=1000000000 \
CHANNEL_DURATION=3600 \
forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
cd ..

# 6. Configure the off-chain agents
cp .env.example .env
# edit .env: set USDC_ADDRESS and CHANNEL_ADDRESS from the steps above,
# the anvil CONSUMER_* / PROVIDER_* keys, and RPC_URL=http://127.0.0.1:8545

# --- run the full pipeline (each in its own terminal) ---

npm run device     # simulated machine: publishes usage telemetry
npm run metering   # consumer agent: accumulates usage, signs vouchers (0 gas)
# let it run a few seconds, then:
npm run provider   # provider agent: redeems the latest voucher via close()
```

The provider prints the settlement tx hash, the settled USDC amount, and the
confirmation latency. On-chain, the provider's USDC balance equals the metered
amount and the consumer is refunded the rest.

The anvil addresses above are anvil's deterministic dev accounts — local
testing only, never funded keys.

## Deployed on Arc Testnet

> _Phase 1 deliverable — to be filled in after deployment._

| | |
|---|---|
| PaymentChannel | `0x…` |
| USDC (Arc Testnet) | `0x…` _(see docs.arc.network)_ |
| Explorer | `https://…` |

Deploy with the consumer's funded testnet key:

```bash
cd contracts
PRIVATE_KEY=… USDC_ADDRESS=… PROVIDER_ADDRESS=… \
DEPOSIT_AMOUNT=… CHANNEL_DURATION=… \
forge script script/Deploy.s.sol --rpc-url $RPC_URL --broadcast
```

## Dashboard

The command-line pipeline above is the engine; the dashboard makes it
*visible*. It is a single-page React app that renders the whole payment flow
in real time — built so the nanopayments story can be seen at a glance.

![ArcMeter dashboard](dashboard/screenshot.png)

Three panels:

- **Live Power Usage** — cumulative kWh, plotted from the device's MQTT
  telemetry as it arrives.
- **Payment Channel** — escrowed / settled / remaining USDC read straight from
  the contract, plus the headline metric: **N off-chain vouchers signed (0 gas)
  vs the on-chain settlement count**. That contrast *is* nanopayments.
- **Settlement Feed** — every `ChannelClosed` event, with settled amount,
  refund and tx hash, surfaced live via `watchContractEvent`.

Data flows in over two channels: usage and meter state arrive over
MQTT-over-WebSocket; channel balance and settlement events are read from the
chain with viem.

### Run the Dashboard

The dashboard subscribes to the **same MQTT broker** the device simulator
publishes to. Browsers cannot speak MQTT over raw TCP — it connects over
WebSocket (`ws://broker.emqx.io:8083/mqtt`), the same emqx broker the simulator
reaches on TCP 1883. (Alternatively, run a local Mosquitto with a
`listener 9001` / `protocol websockets` block.)

```bash
cd dashboard
npm install
cp .env.example .env
# edit dashboard/.env: set VITE_CHANNEL_ADDRESS / VITE_USDC_ADDRESS from the
# deploy step, and keep VITE_TOPIC_PREFIX matching the root .env's MQTT_TOPIC.
npm run dev          # opens http://localhost:5173
```

With `anvil`, the device simulator and the metering agent running (see
**Run Locally**), the usage curve animates live; run the provider agent and a
row appears in the Settlement Feed.

## Roadmap

- **Phase 2 — ✅ done.** React real-time dashboard: live usage curve, channel
  balance, settlement event stream. _Circle Developer-Controlled Wallets
  integration is scaffolded but pending a Circle sandbox API key — see below._
- **Phase 3** — Replace simulated MQTT telemetry with a real Modbus TCP / OPC-UA
  source. Integrate Circle Paymaster so machines pay gas in USDC. Map the
  settlement flow onto Arc's ERC-8183 agentic-economic-flow standard.

## Project Layout

```
arcmeter/
├── contracts/              # Foundry project
│   ├── src/PaymentChannel.sol
│   ├── test/PaymentChannel.t.sol   # 8 tests, all green
│   ├── test/MockERC20.sol          # test-only USDC stand-in
│   └── script/Deploy.s.sol
├── simulator/device.js     # MQTT industrial-device simulator
├── agent/
│   ├── metering.js         # consumer: accumulate usage, sign vouchers
│   ├── provider.js         # provider: redeem voucher via close()
│   └── lib/voucher.js      # voucher signing / verification
├── dashboard/              # Phase 2: React + Vite real-time dashboard
│   └── src/
│       ├── components/     # UsageChart / ChannelStatus / SettlementFeed
│       └── lib/            # mqtt (ws) + chain (viem) clients
└── .env.example
```

## Author

Built as a portfolio piece bridging industrial automation and on-chain
machine payments. — [LinkedIn](https://www.linkedin.com/in/pin-yue-b34170244/)

_License: MIT_
