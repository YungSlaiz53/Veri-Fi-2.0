import { ExternalLink, ShieldCheck } from 'lucide-react';
import { useVeriFi } from '../lib/store';

export function AboutView() {
  const { celoNetworkInfo } = useVeriFi();

  return (
    <div className="space-y-8 max-w-4xl">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold text-white">About Veri-Fi · Celo Edition</h1>
        <p className="text-sm text-sky-400 font-medium">
          Bet. Chat. Verify. Win. · Built on {celoNetworkInfo.networkName}
        </p>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <section className="rounded-2xl bg-[#0D101B] border border-white/10 p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-white">What Veri-Fi Does</h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Veri-Fi is a peer-to-peer social challenge, prediction, and verification platform where people create friendly challenges, trade CrowdCall &amp; pm-AMM outcomes, communicate in private chat, and settle eligible CELO winnings transparently.
          </p>
        </section>

        <section className="rounded-2xl bg-[#0D101B] border border-white/10 p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-white">How It Works</h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Creators publish a challenge with clear rules and lock their CELO stake. Opponents match the stake, compete, submit hashed evidence, and settle via mutual consensus or ERC-8004 / Self Protocol AI Agent proposals into their App Wallet or Celo EVM wallet.
          </p>
        </section>

        <section className="rounded-2xl bg-[#0D101B] border border-white/10 p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-white">Why Celo</h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Celo provides mobile-first EVM finality, low gas fees, and an open agent ecosystem. Veri-Fi uses modular Solidity smart contracts—VeriFiEscrow, VeriFiChallengeManager, VeriFiAgentRegistry (ERC-8004), and VeriFiPredictionMarket—on Celo Sepolia and Celo Mainnet.
          </p>
        </section>

        <section className="rounded-2xl bg-[#0D101B] border border-white/10 p-6 space-y-2.5">
          <h2 className="text-lg font-semibold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-violet-400" />
            Smart-Contract &amp; Agent Security
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Challenge stakes are isolated inside ReentrancyGuard-protected Solidity escrow contracts rather than being freely accessible to an administrator. Withdrawals carry a transparent 2% App Fee (separate from Celo gas fees), and VeriBot AI never holds private keys or moves funds.
          </p>
        </section>
      </div>

      <section className="rounded-2xl bg-[#0D101B] border border-white/10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-white">
            {celoNetworkInfo.adapterMode === 'simulated'
              ? `Simulated Celo Adapter (${celoNetworkInfo.networkName} Standby)`
              : `On-Chain Verification (${celoNetworkInfo.networkName} · Chain ${celoNetworkInfo.chainId})`}
          </h2>
          <p className="text-xs text-slate-400 font-mono-tabular">
            Escrow Contract:{' '}
            {celoNetworkInfo.escrowAddress || 'Unconfigured (Simulated Celo Adapter Active)'}
          </p>
          {celoNetworkInfo.agentRegistryAddress && (
            <p className="text-xs text-slate-400 font-mono-tabular">
              ERC-8004 Registry: {celoNetworkInfo.agentRegistryAddress}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <a
            href="https://celo.org"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-sky-400 hover:text-sky-300 font-medium"
          >
            Celo Network
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <a
            href={celoNetworkInfo.explorerBaseUrl || 'https://celo-sepolia.blockscout.com'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-sky-400 hover:text-sky-300 font-medium"
          >
            {celoNetworkInfo.chainId === 42220 ? 'CeloScan Explorer' : 'Celo Sepolia Blockscout'}
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </section>
    </div>
  );
}
