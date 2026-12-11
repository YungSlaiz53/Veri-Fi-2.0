# VERI-FI — Celo Edition: Smart Contract Deployment & Operations Guide

This guide covers deploying Veri-Fi's EVM smart contracts (`VeriFiAgentRegistry`, `VeriFiEscrow`, `VeriFiChallengeManager`, and `VeriFiPredictionMarket`) to **Celo Sepolia Testnet** and **Celo Mainnet**, connecting EVM wallets (`MetaMask` / `Celo Wallet`), and configuring **ERC-8004** & **Self Protocol** autonomous verification agents.

---

## 1. Celo Network Configuration

| Network | Chain ID | Currency | Official RPC | Explorer |
| --- | --- | --- | --- | --- |
| **Celo Sepolia Testnet** | `11142220` | `CELO` | `https://forno.celo-sepolia.celo-testnet.org` | `https://celo-sepolia.blockscout.com` |
| **Celo Mainnet** | `42220` | `CELO` | `https://forno.celo.org` | `https://celoscan.io` |
| **Hardhat Local** | `31337` | `CELO` | `http://127.0.0.1:8545` | — |

> **Demo Mode First:** Leaving `CELO_ESCROW_CONTRACT_ADDRESS` / `CELO_CHALLENGE_MANAGER_ADDRESS` empty or keeping `DEMO_MODE="true"` boots Veri-Fi automatically in **Simulated Celo Mode** (`DEMO CELO`), so the UI, CrowdCall, Challenge Arena, and VeriBot can be explored without deploying contracts or funding a wallet.

---

## 2. Smart Contract Architecture (`contracts/`)

1. **`VeriFiAgentRegistry.sol` (`ERC-8004` Identity & Verification Registry):**
   - Mints ERC-721-compatible `AgentID` registrations (`register`, `setAgentURI`, `setAgentWallet` with EIP-712 / EIP-1271 checks).
   - Stores per-agent metadata, allowed challenge categories (blocking `casino` and `poker`), per-tx & daily CELO spending caps, verifier authorization, and Self Protocol human-backed attestation references.
2. **`VeriFiEscrow.sol` (Non-Custodial Native `CELO` Vault):**
   - Holds challenge stakes in native `CELO` (`18` decimals) using OpenZeppelin `ReentrancyGuard`, `Pausable`, and `Ownable`.
   - Enforces a hard `500` bps (`5.00%`) ceiling on protocol fees (default `200` bps / `2.00%`) routed to the configured treasury address.
   - Only the bound `VeriFiChallengeManager` contract may release or refund locked funds.
3. **`VeriFiChallengeManager.sol` (Challenge Lifecycle, Mutual Consensus & AI Dispute Window):**
   - Enforces category validation on-chain (`sports`, `location`, `truth_or_dare`, `movie_predictions`, `chess_games`, `coding`, `skill`, `fitness`, `general_knowledge`, `other`; permanently rejects blocked categories).
   - Supports direct friend invites, open lobbies, mutual participant winner confirmation, evidence URI submission, AI/verifier outcome proposals with a mandatory dispute window (`raiseDispute` blocks settlement until admin/dispute resolution), creator cancellation before acceptance, and deadline expiration refunds.
4. **`VeriFiPredictionMarket.sol` (Binary `YES` / `NO` Collateral Markets):**
   - Allows creators to open binary CELO-denominated prediction markets with disclosed resolver authorities and closing timestamps.
   - Supports buying/selling `YES` & `NO` positions, one-time immutable outcome resolution after close (`resolveMarket`), and proportional winning redemptions (`redeemShares`).

---

## 3. Deploying with Hardhat

### Prerequisites
- Node.js `v20+`
- Testnet `CELO` on Celo Sepolia (from a Celo Sepolia faucet) in your deployer wallet

### Compile & Run Local Contract Tests
```bash
npx hardhat compile
npm run test:contracts
```

### Deploy to Celo Sepolia Testnet
1. Copy `.env.example` to `.env`.
2. Set `DEPLOYER_PRIVATE_KEY` (only used by Hardhat CLI—never exposed to Vite or browser clients) and optionally `CELO_TREASURY_ADDRESS` (defaults to deployer address) and `APP_FEE_BPS="200"`.
3. Run the deployment script:
```bash
npx hardhat run scripts/deploy.ts --network celoSepolia
```
4. Copy the contract addresses printed in the console (and saved to `deployments/chain-11142220.json`) into `.env`:
```env
DEMO_MODE="false"
CELO_NETWORK="celo_sepolia"
CELO_RPC_URL="https://forno.celo-sepolia.celo-testnet.org"
CELO_AGENT_REGISTRY_ADDRESS="0x..."
CELO_ESCROW_CONTRACT_ADDRESS="0x..."
CELO_CHALLENGE_MANAGER_ADDRESS="0x..."
CELO_PREDICTION_MARKET_ADDRESS="0x..."
CELO_TREASURY_ADDRESS="0x..."
```
*(Set matching `VITE_CELO_*` overrides if your deployment exposes client-specific values, and remove `DEPLOYER_PRIVATE_KEY` from `.env` once deployment finishes.)*

### Deploy to Celo Mainnet
Only deploy to `celoMainnet` (`42220`) after full Celo Sepolia verification and independent smart-contract auditing:
```bash
npx hardhat run scripts/deploy.ts --network celoMainnet
```
Update `CELO_NETWORK="celo_mainnet"` and `CELO_RPC_URL="https://forno.celo.org"` alongside the Mainnet addresses in `deployments/chain-42220.json`.

---

## 4. Two-Wallet & ERC-8004 / Self Protocol Setup

1. **Veri-Fi App Wallet:** Tracks off-chain internal ledger balances (`Available`, `Locked`, `Pending`) in integer `microCELO` (`1 CELO = 1,000,000 microCELO`), internal zero-fee peer transfers, and a transparent `2%` (`APP_FEE_BPS=200`, max `500` bps) App Fee on external withdrawals.
2. **External Self-Custody EVM Wallet:** Users connect **MetaMask**, **Celo Wallet**, or any EIP-1193 browser wallet, switch to Celo Sepolia (`11142220`) or Celo Mainnet (`42220`), and verify wallet ownership via signed challenge messages (`viem.verifyMessage`). No private keys or seed phrases are ever requested or stored.
3. **ERC-8004 & Self Agent ID Registration:**
   - Agents expose ERC-8004 registration manifests at `GET /api/agents/:agentId/manifest`.
   - Operators can attach a Self Protocol `selfAgentId` (`https://agent-api.self.xyz` / `https://app.ai.self.xyz/`) for human-backed agent attestation.
   - AI verifiers evaluate submitted challenge evidence via `POST /api/verifications/evaluate` and can only propose outcomes subject to the on-chain dispute window—never unilaterally draining escrow funds.
