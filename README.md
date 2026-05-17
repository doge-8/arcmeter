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

## Use Cases

ArcMeter models any setting where one machine consumes a metered resource from
another and should settle continuously, without a human or a monthly invoice:

- **Microgrid energy** — a factory robot or production cell drawing power from
  an on-site microgrid, paying per kWh as it works.
- **Edge compute & bandwidth** — a machine renting inference cycles or network
  capacity from an edge node, billed by the unit consumed.
- **Equipment-as-a-service** — a tool or vehicle paying its operator per minute
  of runtime or per cycle.

The common shape: continuous metered draw, tiny per-unit cost, two machines,
no human in the loop. The simulated device here stands in for the meter on any
of these.

## Trust Model — what ArcMeter does and does not protect

A payment system is only as honest as its boundaries are clear. ArcMeter
secures the **settlement layer**, not the **metering layer** — and that
distinction is deliberate.

**What the payment channel guarantees:**

- A voucher cannot be **forged** — `close()` recovers the signer via ECDSA and
  rejects anything not signed by the consumer.
- A voucher cannot be **replayed** on another channel — it commits to this
  exact contract address.
- The settlement amount cannot be **inflated** beyond the escrowed deposit, and
  the channel cannot be **drained twice**.
- The provider cannot **strand** the consumer's funds — after `expiry` the
  consumer calls `reclaim()` and recovers the full deposit.

**What it does _not_ verify — the metering boundary:**

ArcMeter trusts the telemetry the device reports. If the device under-reports
its usage, the consumer simply signs vouchers for less and underpays. This is
*garbage-in, garbage-out*: the channel faithfully settles whatever the meter
claims, but it does not attest that the meter told the truth.

Note the asymmetry: the **provider cannot cheat** (it cannot forge the
consumer's signature), and a consumer over-reporting only pays *more*. The one
real exposure is a consumer **under-reporting** its own usage — which is the
classic weakness of any metering system, on-chain or not (tampered utility
meters are a real-world example).

Closing that gap means making the data source itself trustworthy — a deliberate
boundary, and the direction for hardening the metering layer:

- **Trusted metering hardware** — a secure metering chip signs readings with a
  hardware key the device host cannot access.
- **Dual-signed vouchers** — require the provider to co-sign, so it must
  independently agree on the measured usage.
- **Real industrial protocols** — sourcing telemetry from a Modbus TCP / OPC-UA
  meter rather than a mock device (ArcMeter already supports Modbus TCP — see below).

Being explicit about this boundary is the point: ArcMeter solves on-chain
settlement honestly, rather than pretending one contract secures the whole
stack.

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

ArcMeter is live on Arc Testnet (chain ID `5042002`). The contract was funded
with a real 5 USDC escrow, metered off-chain, and settled with a real on-chain
`close()` — provider paid, consumer refunded, all verifiable on the explorer.

| | |
|---|---|
| PaymentChannel | [`0x3eB32beb08A1Ea6c17a883dcfA08F9A801984CA3`](https://testnet.arcscan.app/address/0x3eB32beb08A1Ea6c17a883dcfA08F9A801984CA3) |
| USDC (Arc Testnet) | [`0x3600…0000`](https://testnet.arcscan.app/address/0x3600000000000000000000000000000000000000) — Arc's native USDC ERC-20 interface, 6 decimals |
| Deploy tx | [`0x3d32fc…ff442`](https://testnet.arcscan.app/tx/0x3d32fcb943dac537ee3c675cfba43e758a0239676b3fd6033e243945e28ff442) |
| Settlement tx (`close()`) | [`0x88838d…99691`](https://testnet.arcscan.app/tx/0x88838d83037e537150d041f6ca0e6a8b71bf77d861fc408e25d866c49c999691) — settled in ~2.8 s |

On Arc, USDC is the native asset *and* the gas token. The contract uses the
optional ERC-20 interface at `0x3600…0000` for `approve` / `transferFrom`,
so no separate token deployment is needed.

### Deploying your own

```bash
cd contracts
# 1. consumer approves the escrow to the channel's predicted address
cast send $USDC_ADDRESS 'approve(address,uint256)' $PREDICTED_CHANNEL $DEPOSIT \
  --rpc-url $RPC_URL --private-key $CONSUMER_PK
# 2. deploy the channel
forge create src/PaymentChannel.sol:PaymentChannel \
  --rpc-url $RPC_URL --private-key $CONSUMER_PK --broadcast --gas-limit 3000000 \
  --constructor-args $USDC_ADDRESS $PROVIDER_ADDRESS $DEPOSIT $CHANNEL_DURATION
```

> **Note on Arc system contracts.** Arc's native USDC routes transfers through
> a blocklist precompile (`0x1800…0001`). `forge script`'s local simulation
> cannot emulate that precompile and will revert during the dry run, so deploy
> with `cast` / `forge create` (which submit directly to the node) and pass an
> explicit `--gas-limit` to skip local gas estimation. On the real network the
> transfer executes fine — as the deploy and settlement txs above confirm.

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

## Machine Wallets via Circle DCW

A truly autonomous machine should not have a human paste a private key into a
`.env` file. ArcMeter provisions its machine wallets **programmatically** with
[Circle Developer-Controlled Wallets](https://developers.circle.com/w3s/programmable-wallets)
(DCW) — Circle custodies the keys, and an *entity secret* authorizes
operations.

```bash
# one-time: register the entity secret with Circle
node agent/setup-entity-secret.js
# provision a consumer-machine and a provider-machine wallet on Arc Testnet
node agent/provision-wallets.js
```

`provision-wallets.js` creates a wallet set and two EOA wallets
(`consumer-machine`, `provider-machine`) on `ARC-TESTNET`, and prints their
addresses. This is the agentic-economy piece: a new machine coming online gets
its own wallet from an API call, with no key handling by a person.

> **Scope.** ArcMeter provisions the wallets via DCW. Signing vouchers and
> sending `close()` *from* DCW wallets goes through Circle's signing APIs (the
> keys live with Circle) — wiring the agents fully onto DCW is left for later;
> the channel today still signs with local keys. DCW is optional: skip the two
> scripts and ArcMeter runs unchanged.

## Industrial Telemetry over Modbus TCP

A mock device publishing JSON over MQTT is fine for a demo, but real industrial
equipment doesn't work that way — it exposes readings through fieldbus
protocols. ArcMeter supports **Modbus TCP**, the most common protocol for
industrial meters and PLCs, as a first-class telemetry source.

- `simulator/modbus-meter.js` runs a **Modbus TCP server** modelling an
  industrial power meter. It keeps a monotonically increasing kWh counter in
  holding registers — stored as a 32-bit fixed-point integer (watt-hours) split
  across two 16-bit registers, exactly how a real meter exposes a wide value.
- The metering agent gains a **Modbus client mode**: it polls that register
  once a second instead of subscribing to MQTT.

The data source is selectable:

```bash
USAGE_SOURCE=modbus  node agent/metering.js   # poll the Modbus TCP meter
USAGE_SOURCE=mqtt    node agent/metering.js   # subscribe to the MQTT device
```

Whichever source is used, the agent re-publishes readings to MQTT — so the
**dashboard is unchanged** and works identically against Modbus telemetry.

```
modbus-meter.js  ──Modbus TCP──▶  metering.js  ──MQTT──▶  dashboard
(industrial meter)  poll register  (Modbus client +        (unchanged)
                                    re-broadcast)
```

## Gas in USDC — no Paymaster needed

A common goal for an on-chain payments app is integrating a paymaster
(e.g. Circle Paymaster) so machines can pay gas in USDC instead of a separate
native token. **On Arc this is unnecessary by design**: per
[Arc's gas documentation](https://docs.arc.io/arc/references/gas-and-fees),
USDC *is* Arc's native gas-accounting token. Transactions are paid for in USDC
directly.

So the "machine holds only USDC" story is already closed at the protocol
level — a machine on Arc never needs a second token for gas, and an ERC-4337
paymaster would add complexity without adding capability. (Circle Paymaster's
documented networks are Arbitrum, Base, Ethereum, Optimism, Polygon and
others — chains where the native gas token is *not* USDC; Arc is not among
them, and does not need to be.)

## Alignment with ERC-8183

[ERC-8183 (Agentic Commerce)](https://eips.ethereum.org/EIPS/eip-8183),
proposed in early 2026, standardizes trustless commerce between autonomous
agents as a **Job** primitive: escrowed budget, a defined lifecycle, and
on-chain settlement. ArcMeter predates wiring to that interface, but its
settlement model maps onto it closely — and where it differs, the difference
is intentional.

**Role mapping**

| ERC-8183 role | ArcMeter equivalent |
|---|---|
| Client (funds the job) | **Consumer** machine — escrows USDC into the channel |
| Provider (does the work, gets paid) | **Provider** — the resource supplier redeeming vouchers |
| Evaluator (attests completion) | *No separate evaluator* — see gaps below |

**Lifecycle mapping**

| ERC-8183 state | ArcMeter equivalent |
|---|---|
| `Open` — created, not funded | Channel contract deployed |
| `Funded` — budget escrowed | `constructor` pulls USDC escrow; channel open |
| `Submitted` — provider submits work | Each signed voucher is an off-chain "submission" of cumulative work done |
| `Completed` — escrow released to provider | `close()` — pays the provider, refunds the remainder |
| `Rejected` / `Expired` — refund to client | `reclaim()` — after `expiry`, full deposit returns to the consumer |

**Honest gaps — where ArcMeter is *not* ERC-8183 compliant**

ArcMeter is not an ERC-8183 implementation, and does not claim to be:

1. **No evaluator role.** ERC-8183 separates the party that *does* the work
   from a third party that *attests* it. ArcMeter has only two parties: the
   consumer's signature on a voucher both authorizes and "attests" the amount.
   This fits a metered-utility relationship (the meter reading is the
   attestation) but does not satisfy ERC-8183's three-role model.
2. **Streaming vs. discrete jobs.** ERC-8183 models one job with one
   deliverable. ArcMeter models a *continuous* metered relationship — thousands
   of cumulative vouchers, one settlement. It is closer to a streaming payment
   channel than to a discrete job.
3. **No `IERC8183` interface.** ArcMeter does not implement `createJob`,
   `submit`, `complete`, etc. The mapping above is conceptual.

Adopting the ERC-8183 interface — and adding a real evaluator (e.g. the
trusted metering hardware from the Trust Model section) — is a natural future
direction, not a current claim.

## Roadmap

ArcMeter today is a complete, deployed system — payment-channel contract,
off-chain agents, real-time dashboard, Modbus TCP telemetry, and a live Arc
Testnet deployment. Natural directions from here:

- **Implement the `IERC8183` interface** with a real evaluator role, so metered
  settlement plugs into the agentic-commerce standard directly.
- **Trusted metering hardware** — close the metering-layer trust gap with
  hardware-signed readings (see Trust Model).
- **Full Circle DCW signing** — wire the agents to sign vouchers and submit
  `close()` directly from DCW-custodied wallets.

## Project Layout

```
arcmeter/
├── contracts/              # Foundry project
│   ├── src/PaymentChannel.sol
│   ├── test/PaymentChannel.t.sol   # 8 tests, all green
│   ├── test/MockERC20.sol          # test-only USDC stand-in
│   └── script/Deploy.s.sol
├── simulator/
│   ├── device.js          # MQTT industrial-device simulator
│   └── modbus-meter.js    # Modbus TCP industrial meter
├── agent/
│   ├── metering.js         # consumer: accumulate usage, sign vouchers
│   ├── provider.js         # provider: redeem voucher via close()
│   ├── setup-entity-secret.js  # one-time: register the Circle DCW entity secret
│   ├── provision-wallets.js    # create machine wallets via Circle DCW
│   └── lib/
│       ├── voucher.js     # voucher signing / verification
│       └── modbus.js      # Modbus TCP client (poll the meter)
├── dashboard/              # React + Vite real-time dashboard
│   └── src/
│       ├── components/     # UsageChart / ChannelStatus / SettlementFeed
│       └── lib/            # mqtt (ws) + chain (viem) clients
└── .env.example
```

## Author

Built as a portfolio piece bridging industrial automation and on-chain
machine payments. — [LinkedIn](https://www.linkedin.com/in/pin-yue-b34170244/)

_License: MIT_
