# VERI-FI — Celo Edition

<p align="center">
  <img src="src/assets/images/verifi_logo_mark_1795017981359.jpg" alt="Veri-Fi Logo" width="84" />
</p>

**Veri-Fi is a Celo-powered peer-to-peer challenge, smart-contract escrow, social prediction, and ERC-8004 AI-agent verification platform.**

![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=000)
![TypeScript](https://img.shields.io/badge/TypeScript-5%2F7-3178C6?logo=typescript&logoColor=fff)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=fff)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?logo=tailwindcss&logoColor=fff)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=fff)
![Celo](https://img.shields.io/badge/Celo-EVM_%7C_Sepolia_%26_Mainnet-FCFF52?logo=celo&logoColor=000)
![Solidity](https://img.shields.io/badge/Solidity-0.8.28_%7C_Hardhat-363636?logo=solidity&logoColor=fff)
![Firebase](https://img.shields.io/badge/Firebase-Auth_%26_Firestore-FFCA28?logo=firebase&logoColor=000)
![Gemini](https://img.shields.io/badge/Google_Gemini-VeriBot_%26_Agents-4285F4?logo=googlegemini&logoColor=fff)

<p align="center">
  <img src="src/assets/images/hero_verifi_arena_1795017982464.jpg" alt="Veri-Fi Platform Artwork" width="760" />
</p>

> **Runtime Modes:** Veri-Fi runs out of the box in **Demo Mode** (`DEMO_MODE="true"`) with simulated `DEMO CELO` balances, sample markets, and deterministic AI verification plugins—and connects cleanly to **Celo Sepolia Testnet (`11142220`)** or **Celo Mainnet (`42220`)** once deployed Solidity contract addresses are configured in `.env`.

---

## Table of Contents

- [Overview](#overview)
- [Key Features](#key-features)
- [Supported Celo Networks](#supported-celo-networks)
- [Technology Stack](#technology-stack)
- [Architecture & Smart Contracts](#architecture--smart-contracts)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Testing & Verification](#testing--verification)
- [Security](#security)
- [Disclaimer](#disclaimer)

---

## Overview

Veri-Fi brings together direct social accountability and structured prediction markets in a single Web3 interface:

1. **Challenge Someone (P2P Challenge Arena):** Create open or direct friend-invited `CELO` challenges across verified skill and real-world categories (`Sports`, `Location`, `Truth or Dare`, `Movie Predictions`, `Chess & Games`, `Coding`, `Skill`, `Fitness`, `General Knowledge`, and `Custom`) backed by non-custodial `VeriFiEscrow` and `VeriFiChallengeManager` Solidity contracts. `Casino` and `Poker` remain permanently disabled (`Coming Soon`) across UI, backend routes, Firestore rules, and smart contracts.
2. **CrowdCall (Social Prediction Markets):** Submit independent `YES`/`NO` calls with integer confidence (`50%–99%`) before community sentiment unlocks ("Call First, Reveal Later"), alongside live Gaussian pm-AMM pricing and `VeriFiPredictionMarket` CELO pools.
3. **Autonomous AI Verification Agents (ERC-8004 + Self Protocol):** Register autonomous verifier agents with explicit spending caps and category permissions (`VeriFiAgentRegistry`), evaluate participant evidence via `/api/verifications/evaluate`, and propose outcomes subject to a mandatory on-chain dispute window.

---

## Key Features

- **EVM Wallet Integration (Wagmi + Viem):** Connect **MetaMask**, **Celo Wallet**, or compatible EIP-1193 wallets, prove ownership via `verifyMessage`, switch seamlessly between Celo Sepolia (`11142220`) and Celo Mainnet (`42220`), and inspect transactions on CeloScan / Blockscout.
- **Two-Wallet Financial Center:** Separates the off-chain **Veri-Fi App Wallet** (`microCELO` ledger with `1 CELO = 1,000,000 microCELO`, zero-fee internal transfers, and transparent `2%` withdrawal App Fee) from self-custody external Celo wallets.
- **ERC-8004 & Self Protocol Agent Infrastructure:** Agents expose EIP-8004 registration manifests (`/api/agents/:agentId/manifest`), support optional Self Protocol human-backed attestation references (`https://agent-api.self.xyz`), and enforce safety caps so agents cannot drain locked escrow funds.
- **CrowdCall & Prediction Groups:** Immutable original predictions (`originalSide`, `originalConfidence`, `createdAt`), versioned stance updates, public/private invite-code prediction circles, and Gaussian pm-AMM market quoting (`src/utils/pmAmmMath.ts`).
- **Social Graph, Direct Chat & Gmail Invites:** Follow predictors, send challenge invites and CrowdCall cards inside 1-to-1 private messages, and optionally connect Gmail via client-side Google OAuth (`src/lib/gmail.ts`).
- **VeriBot AI Assistant & Admin Governance:** Server-side `@google/genai` assistant (`POST /api/veribot`) with deterministic offline fallback, plus an operations dashboard for disputes, moderation, approved data sources, App Fee configuration (`0–500` bps), and immutable market audit logs.

---

## Supported Celo Networks

| Network | Chain ID | Currency | Official RPC | Explorer |
| --- | --- | --- | --- | --- |
| **Celo Mainnet** | `42220` | `CELO` | `https://forno.celo.org` | `https://celoscan.io` |
| **Celo Sepolia Testnet** | `11142220` | `CELO` | `https://forno.celo-sepolia.celo-testnet.org` | `https://celo-sepolia.blockscout.com` |
| **Hardhat Local** | `31337` | `CELO` | `http://127.0.0.1:8545` | — |

---

## Technology Stack

- **Frontend:** React `19`, TypeScript, Vite `8`, Tailwind CSS `v4`, `lucide-react`, `motion`
- **Celo & EVM:** `viem`, `wagmi`, `@tanstack/react-query`, Solidity `0.8.28`, Hardhat, `@openzeppelin/contracts`, `@nomicfoundation/hardhat-toolbox-viem`
- **Backend API:** Node.js, Express `4`, `tsx`, `zod`, `dotenv`
- **Auth, Database & Storage:** Firebase SDK `13` (Auth, Firestore, Storage), local scrypt + TOTP authenticator fallback, client-side Google Gmail OAuth
- **AI & Verification:** `@google/genai`, ERC-8004 metadata manifests, Self Protocol Agent ID integration

---

## Architecture & Smart Contracts

| Contract | Purpose |
| --- | --- |
| `contracts/VeriFiAgentRegistry.sol` | ERC-8004 agent identity registry, capability/category bounds, spending caps, verifier authorization, and Self attestation tracking. |
| `contracts/VeriFiEscrow.sol` | Reentrancy-guarded native `CELO` vault holding active challenge pools with `<= 500` bps (`200` bps default) protocol fee routing. |
| `contracts/VeriFiChallengeManager.sol` | P2P challenge lifecycle, on-chain category guard (blocking Casino/Poker), mutual consensus, evidence URIs, AI dispute window, and deadline refunds. |
| `contracts/VeriFiPredictionMarket.sol` | Binary `YES`/`NO` CELO prediction markets with disclosed resolver authority, immutable post-close resolution, and share redemptions. |

See [`docs/CELO_DEPLOYMENT_GUIDE.md`](docs/CELO_DEPLOYMENT_GUIDE.md) for deployment instructions and Hardhat network setup.

---

## Project Structure

```text
.
├── contracts/
│   ├── interfaces/                    # IERC8004, IVeriFiAgentRegistry, IVeriFiEscrow
│   ├── mocks/                         # ReentrancyAttacker security test harness
│   ├── VeriFiAgentRegistry.sol
│   ├── VeriFiChallengeManager.sol
│   ├── VeriFiEscrow.sol
│   └── VeriFiPredictionMarket.sol
├── docs/
│   └── CELO_DEPLOYMENT_GUIDE.md       # Celo Sepolia/Mainnet deployment & ERC-8004 guide
├── scripts/
│   └── deploy.ts                      # Hardhat multi-contract deploy & manifest script
├── test/contracts/
│   └── VeriFiContracts.test.ts        # Hardhat + Viem Solidity security & lifecycle tests
├── src/
│   ├── components/                    # Veri-Fi React UI views, modals, & VeriBot drawer
│   ├── lib/
│   │   ├── agentService.ts            # ERC-8004 manifest builder & AI verification runner
│   │   ├── celo.ts                    # Celo chain defs, ABIs, wallet provider & explorer utils
│   │   ├── firebase.ts                # Firebase App, Auth, Firestore & Storage
│   │   ├── gmail.ts                   # Client-side Gmail OAuth helper
│   │   ├── pmAmm.ts                   # Celo VeriFiPredictionMarket tx & read client
│   │   ├── seedData.ts                # Sample challenges, users & fixtures
│   │   ├── store.tsx                  # Global VeriFiProvider context
│   │   └── wagmi.ts                   # Wagmi v2 Celo Mainnet / Sepolia / Hardhat config
│   ├── types/verifi.ts                # Shared TypeScript interfaces
│   └── utils/                         # Pure Celo/pm-AMM/escrow/auth math & unit tests
├── hardhat.config.ts
├── server.ts                          # Express API + Vite middleware on port 3000
├── firebase-blueprint.json            # Firestore entity schemas
├── firestore.rules                    # Eight-pillar Firestore security rules
├── firestore.rules.test.ts            # Security rule assertions
└── security_spec.md                   # Threat model & invariants
```

---

## Getting Started

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Create `.env` from `.env.example`:**
   ```bash
   cp .env.example .env
   ```
   Leave contract addresses blank to boot immediately in **Demo / Simulated Celo Mode**, or fill deployed Celo Sepolia / Mainnet addresses after running `scripts/deploy.ts`.
3. **Start the dev server (port `3000`):**
   ```bash
   npm run dev
   ```
4. **Build and run in production:**
   ```bash
   npm run build
   npm start
   ```

---

## Environment Variables

All supported variables are documented in `.env.example`:

- **Runtime & Fees:** `DEMO_MODE`, `APP_FEE_BPS` (`200` = `2.00%`, max `500`), `APP_URL`
- **Celo Network & Contracts:** `CELO_NETWORK` (`celo_sepolia` | `celo_mainnet` | `hardhat_local`), `CELO_SEPOLIA_RPC_URL`, `CELO_MAINNET_RPC_URL`, `CELO_RPC_URL`, `CELO_ESCROW_CONTRACT_ADDRESS`, `CELO_CHALLENGE_MANAGER_ADDRESS`, `CELO_AGENT_REGISTRY_ADDRESS`, `CELO_PREDICTION_MARKET_ADDRESS`, `CELO_TREASURY_ADDRESS` (plus `VITE_CELO_*` browser overrides)
- **Deployment & Agent Identity:** `DEPLOYER_PRIVATE_KEY` (CLI deploy only), `SELF_AGENT_REGISTRY_ADDRESS`, `SELF_AGENT_API_URL`
- **Optional Services:** `GEMINI_API_KEY`, `SPORTS_DATA_API_KEY`, `SPORTS_DATA_API_URL`

---

## Testing & Verification

```bash
# Solidity contract unit & security tests (Hardhat + Viem)
npm run test:contracts

# Application utility & Firestore rules assertions
npm test

# TypeScript typecheck
npm run lint

# Firestore rules ESLint security audit
npx eslint firestore.rules

# Production Vite + React build
npm run build
```

---

## Security

- **Smart Contract Safeguards:** OpenZeppelin `ReentrancyGuard`, `Pausable`, checks-effects-interactions on escrow settlement, strict category blocking on-chain (`casino`/`poker` rejected), bounded fee bps (`<= 500`), and mandatory AI-proposal dispute windows before payout.
- **Wallet Ownership & Replay Protection:** External EVM signatures verified server-side via `viem.verifyMessage`; on-chain deposits and market transactions verified against `getTransactionReceipt` (`status === 'success'`) with replay tracking.
- **Firestore Eight Pillars (`firestore.rules`, `security_spec.md`):** Default-deny catch-all, isolated `/users/{userId}/private/info` PII, integer `microCELO` bounds, immutable `winningOutcome` once `prediction_markets.resolved == true`, and append-only audit/trade logs.

---

## Disclaimer

Veri-Fi is experimental software intended for demonstration, testing, and development on Celo Sepolia and EVM environments. Simulated `DEMO CELO` balances and testnet tokens have no real-world monetary value. Conduct independent smart-contract, legal, and compliance audits before any production Celo Mainnet deployment.
