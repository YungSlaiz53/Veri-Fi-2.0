import React, { useState } from 'react';
import { Bot, CheckCircle2, Cpu, ExternalLink, Lock, Plus, Scale, ShieldCheck } from 'lucide-react';
import { useVeriFi } from '../lib/store';
import { formatResolverRoleLabel } from '../utils/pmAmmMath';
import {
  getCeloExplorerTxUrl,
  isSafeExplorerTarget,
  isSimulatedIdentifier,
  shortenEvmAddress,
} from '../lib/celo';
import type { ActiveCategoryId, AgentCapabilityId } from '../types/verifi';

const ALL_CAPABILITIES: Array<{ id: AgentCapabilityId; label: string }> = [
  { id: 'evidence_evaluation', label: 'Evaluate P2P Evidence' },
  { id: 'challenge_discovery', label: 'Challenge Discovery' },
  { id: 'sports_oracle', label: 'Verify Sports Feeds' },
  { id: 'code_verification', label: 'Verify Code Sprints' },
  { id: 'location_verification', label: 'Verify Location Evidence' },
  { id: 'chess_verification', label: 'Verify Chess Matches' },
  { id: 'market_analysis', label: 'Audit Prediction Markets' },
];

const ALL_CATEGORIES: Array<{ id: ActiveCategoryId; label: string }> = [
  { id: 'sports', label: 'Sports' },
  { id: 'coding', label: 'Coding' },
  { id: 'chess_games', label: 'Chess & Games' },
  { id: 'fitness', label: 'Fitness' },
  { id: 'skill', label: 'Skill' },
  { id: 'location', label: 'Location' },
  { id: 'movie_predictions', label: 'Movies' },
  { id: 'general_knowledge', label: 'Knowledge' },
  { id: 'truth_or_dare', label: 'Truth or Dare' },
  { id: 'other', label: 'Custom' },
];

export function MarketVerificationView() {
  const {
    markets,
    marketDisputes,
    marketAuditLogs,
    celoNetworkInfo,
    agents,
    verificationLogs,
    selfProtocolStatus,
    registerAiAgent,
    toggleAiAgent,
    submitMarketDispute,
    openMarketDetail,
  } = useVeriFi();

  const [disputeMarketId, setDisputeMarketId] = useState(markets[0]?.id || '');
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeEvidenceUrl, setDisputeEvidenceUrl] = useState('');

  const [showAgentForm, setShowAgentForm] = useState(false);
  const [agentName, setAgentName] = useState('');
  const [agentHandle, setAgentHandle] = useState('');
  const [agentDesc, setAgentDesc] = useState('');
  const [agentWallet, setAgentWallet] = useState('');
  const [agentSelfId, setAgentSelfId] = useState('');
  const [maxPerTxCelo, setMaxPerTxCelo] = useState('5');
  const [dailyCapCelo, setDailyCapCelo] = useState('25');
  const [capabilities, setCapabilities] = useState<AgentCapabilityId[]>([
    'evidence_evaluation',
    'market_analysis',
  ]);
  const [allowedCategories, setAllowedCategories] = useState<ActiveCategoryId[]>([
    'sports',
    'coding',
    'chess_games',
    'fitness',
  ]);
  const [registeringAgent, setRegisteringAgent] = useState(false);
  const [manifestPreview, setManifestPreview] = useState<{
    agentName: string;
    json: string;
  } | null>(null);

  const effectiveMarketId = disputeMarketId || markets[0]?.id || '';
  const awaitingResolution = markets.filter((m) => !m.resolved);

  const handleSubmitDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveMarketId) return;
    const ok = await submitMarketDispute({
      marketId: effectiveMarketId,
      reason: disputeReason,
      evidenceUrl: disputeEvidenceUrl,
    });
    if (ok) {
      setDisputeReason('');
      setDisputeEvidenceUrl('');
    }
  };

  const handleRegisterAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegisteringAgent(true);
    const created = await registerAiAgent({
      name: agentName,
      handle: agentHandle,
      description: agentDesc,
      operationalWallet: agentWallet,
      capabilities,
      allowedCategories,
      maxPerTxCelo: Number(maxPerTxCelo) || 5,
      dailySpendingCapCelo: Number(dailyCapCelo) || 25,
      selfAgentId: agentSelfId.trim() || undefined,
    });
    setRegisteringAgent(false);
    if (created) {
      setAgentName('');
      setAgentHandle('');
      setAgentDesc('');
      setAgentWallet('');
      setAgentSelfId('');
      setShowAgentForm(false);
    }
  };

  const inspectManifest = async (agentId: string, name: string) => {
    try {
      const resp = await fetch(`/api/agents/${encodeURIComponent(agentId)}/manifest`);
      const data = await resp.json();
      setManifestPreview({ agentName: name, json: JSON.stringify(data, null, 2) });
    } catch {
      setManifestPreview(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <ShieldCheck className="w-6 h-6 text-emerald-400" />
            AI Agents &amp; Verification Hub
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            ERC-8004 autonomous verification agents, Self Protocol agent identity, Celo resolution authorities, dispute filings, and immutable audit trails.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={selfProtocolStatus.docsUrl}
            target="_blank"
            rel="noreferrer"
            className="px-3 py-2 rounded-xl bg-[#0D101B] border border-white/15 text-xs text-sky-300 hover:text-sky-200 inline-flex items-center gap-1.5"
          >
            Self Agent ID Docs
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            onClick={() => setShowAgentForm((v) => !v)}
            className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            {showAgentForm ? 'Close Agent Registration' : 'Register ERC-8004 Agent'}
          </button>
        </div>
      </div>

      {/* Security & Anti-Tampering Guarantees */}
      <div className="grid md:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-[#0D101B] border border-white/10 p-5 space-y-2">
          <p className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
            <Lock className="w-4 h-4" />
            No Silent Outcome Edits
          </p>
          <p className="text-xs text-slate-300 leading-relaxed">
            Once a market is finalized via <span className="font-mono-tabular">VeriFiPredictionMarket.resolveMarket</span> on Celo, both the EVM contract and Firestore security rules permanently lock <span className="font-mono-tabular">winningOutcome</span>.
          </p>
        </div>

        <div className="rounded-2xl bg-[#0D101B] border border-white/10 p-5 space-y-2">
          <p className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
            <Cpu className="w-4 h-4" />
            ERC-8004 &amp; Self Agent Identity
          </p>
          <p className="text-xs text-slate-300 leading-relaxed">
            Verification agents register on <span className="font-mono-tabular">VeriFiAgentRegistry</span> with Self Agent ID proofs, category masks, per-tx/daily CELO spending caps, and mandatory dispute windows.
          </p>
        </div>

        <div className="rounded-2xl bg-[#0D101B] border border-white/10 p-5 space-y-2">
          <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
            <Scale className="w-4 h-4" />
            Evidence-Backed Disputes
          </p>
          <p className="text-xs text-slate-300 leading-relaxed">
            Participants can contest any market outcome or AI agent verification proposal during the dispute window before Celo escrow funds are released.
          </p>
        </div>
      </div>

      {/* Register ERC-8004 Agent Form */}
      {showAgentForm && (
        <form
          onSubmit={handleRegisterAgent}
          className="rounded-2xl bg-[#0D101B] border border-violet-500/35 p-6 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Bot className="w-4 h-4 text-violet-400" />
              Register Autonomous Verification Agent (ERC-8004)
            </h2>
            <span className="text-[11px] font-mono-tabular text-slate-400">
              {selfProtocolStatus.registryAddress
                ? `Registry: ${shortenEvmAddress(selfProtocolStatus.registryAddress)}`
                : 'Off-chain ERC-8004 Sandbox'}
            </span>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label htmlFor="ag-name" className="block text-xs text-slate-400 mb-1">
                Agent Name
              </label>
              <input
                id="ag-name"
                type="text"
                required
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="Celo Sports Oracle v1"
                className="w-full px-3 py-2 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white"
              />
            </div>
            <div>
              <label htmlFor="ag-handle" className="block text-xs text-slate-400 mb-1">
                Handle
              </label>
              <input
                id="ag-handle"
                type="text"
                required
                value={agentHandle}
                onChange={(e) => setAgentHandle(e.target.value)}
                placeholder="celo_sports_oracle"
                className="w-full px-3 py-2 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="ag-wallet" className="block text-xs text-slate-400 mb-1">
                Operational Wallet (0x...)
              </label>
              <input
                id="ag-wallet"
                type="text"
                required
                value={agentWallet}
                onChange={(e) => setAgentWallet(e.target.value)}
                placeholder="0x..."
                className="w-full px-3 py-2 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="ag-self-id" className="block text-xs text-slate-400 mb-1">
                Self Agent ID (optional)
              </label>
              <input
                id="ag-self-id"
                type="text"
                value={agentSelfId}
                onChange={(e) => setAgentSelfId(e.target.value)}
                placeholder="self-agent-celo-..."
                className="w-full px-3 py-2 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="ag-per-tx" className="block text-xs text-slate-400 mb-1">
                Max Per-Tx Cap (CELO)
              </label>
              <input
                id="ag-per-tx"
                type="number"
                step="0.5"
                min="0.1"
                value={maxPerTxCelo}
                onChange={(e) => setMaxPerTxCelo(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="ag-daily" className="block text-xs text-slate-400 mb-1">
                Daily Spending Cap (CELO)
              </label>
              <input
                id="ag-daily"
                type="number"
                step="1"
                min="1"
                value={dailyCapCelo}
                onChange={(e) => setDailyCapCelo(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label htmlFor="ag-desc" className="block text-xs text-slate-400 mb-1">
              Agent Role &amp; Verification Policy
            </label>
            <textarea
              id="ag-desc"
              rows={2}
              required
              value={agentDesc}
              onChange={(e) => setAgentDesc(e.target.value)}
              placeholder="Evaluates submitted challenge proof hashes and triggers proposal settlement within dispute bounds..."
              className="w-full px-3 py-2 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-4 text-xs">
            <div>
              <p className="text-slate-400 mb-2">Capabilities</p>
              <div className="flex flex-wrap gap-2">
                {ALL_CAPABILITIES.map((cap) => {
                  const selected = capabilities.includes(cap.id);
                  return (
                    <button
                      key={cap.id}
                      type="button"
                      onClick={() =>
                        setCapabilities((prev) =>
                          selected ? prev.filter((c) => c !== cap.id) : [...prev, cap.id]
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg border ${
                        selected
                          ? 'bg-violet-600/25 border-violet-500 text-white'
                          : 'bg-[#07080D] border-white/15 text-slate-400'
                      }`}
                    >
                      {cap.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <p className="text-slate-400 mb-2">Allowed Challenge Categories</p>
              <div className="flex flex-wrap gap-1.5">
                {ALL_CATEGORIES.map((cat) => {
                  const selected = allowedCategories.includes(cat.id);
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        setAllowedCategories((prev) =>
                          selected ? prev.filter((c) => c !== cat.id) : [...prev, cat.id]
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg border ${
                        selected
                          ? 'bg-sky-600/25 border-sky-500 text-white'
                          : 'bg-[#07080D] border-white/15 text-slate-400'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={() => setShowAgentForm(false)}
              className="px-4 py-2 rounded-xl text-xs text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={registeringAgent}
              className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-semibold text-white"
            >
              {registeringAgent ? 'Registering...' : 'Publish Agent Identity'}
            </button>
          </div>
        </form>
      )}

      {/* Registered ERC-8004 Agents Directory */}
      <section className="rounded-2xl bg-[#0D101B] border border-white/10 p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <Cpu className="w-4 h-4 text-sky-400" />
            Registered Autonomous Agents ({agents.length})
          </h2>
          <span className="text-xs text-slate-400 font-mono-tabular">
            {verificationLogs.length} verification evaluations
          </span>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {agents.map((ag) => (
            <div
              key={ag.id}
              className="rounded-xl bg-[#07080D] border border-white/10 p-4 flex flex-col justify-between space-y-3 text-xs"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white text-sm">{ag.name}</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                      ag.active
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                        : 'bg-slate-500/15 border-white/10 text-slate-400'
                    }`}
                  >
                    {ag.active ? 'ACTIVE' : 'PAUSED'}
                  </span>
                </div>
                <p className="text-sky-300 font-mono-tabular">
                  @{ag.handle} · {ag.selfProtocol.selfAgentId || 'ERC-8004'}
                </p>
                <p className="text-slate-300 leading-relaxed line-clamp-2">{ag.description}</p>
                <div className="pt-1 text-[11px] text-slate-400 font-mono-tabular space-y-0.5">
                  <p>Wallet: {shortenEvmAddress(ag.operationalWallet)}</p>
                  <p>
                    Caps: {ag.maxPerTxCelo} CELO/tx · {ag.dailySpendingCapCelo} CELO/day
                  </p>
                  <p>
                    Reputation: {ag.reputationScore}/100 ({ag.verificationsSubmitted} runs)
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => void inspectManifest(ag.id, ag.name)}
                  className="text-sky-400 hover:text-sky-300 font-medium"
                >
                  ERC-8004 JSON
                </button>
                <button
                  type="button"
                  onClick={() => void toggleAiAgent(ag.id, { active: !ag.active })}
                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-slate-200"
                >
                  {ag.active ? 'Pause' : 'Activate'}
                </button>
              </div>
            </div>
          ))}
        </div>

        {manifestPreview && (
          <div className="rounded-xl bg-[#07080D] border border-sky-500/30 p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-sky-300">
                ERC-8004 Manifest · {manifestPreview.agentName}
              </span>
              <button
                type="button"
                onClick={() => setManifestPreview(null)}
                className="text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>
            <pre className="text-[11px] font-mono-tabular text-slate-200 overflow-x-auto max-h-48">
              {manifestPreview.json}
            </pre>
          </div>
        )}

        {verificationLogs.length > 0 && (
          <div className="pt-3 border-t border-white/10 space-y-2">
            <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
              Recent AI Verification Decisions
            </h3>
            <div className="space-y-2">
              {verificationLogs.slice(0, 5).map((v) => (
                <div
                  key={v.id}
                  className="p-3 rounded-xl bg-[#07080D] border border-white/10 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="space-y-0.5">
                    <p className="font-semibold text-white flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      {v.agentName} · {v.targetTitle || v.targetId}
                    </p>
                    <p className="text-slate-300">{v.reasoning}</p>
                  </div>
                  <div className="sm:text-right shrink-0 text-[11px] text-slate-400 font-mono-tabular">
                    <p className="text-emerald-300">{v.confidencePct}% confidence</p>
                    <p>{new Date(v.createdAt).toLocaleString()}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <div className="grid lg:grid-cols-12 gap-6">
        {/* Left: Submit Dispute + Active Disputes Queue */}
        <div className="lg:col-span-5 space-y-6">
          <form
            onSubmit={handleSubmitDispute}
            className="rounded-2xl bg-[#0D101B] border border-white/10 p-6 space-y-4"
          >
            <h2 className="text-base font-semibold text-white">File Resolution Dispute</h2>
            <div>
              <label htmlFor="ver-disp-mkt" className="block text-xs text-slate-400 mb-1">
                Market
              </label>
              <select
                id="ver-disp-mkt"
                value={effectiveMarketId}
                onChange={(e) => setDisputeMarketId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white"
              >
                {markets.length === 0 ? (
                  <option value="">No markets available</option>
                ) : (
                  markets.map((m) => (
                    <option key={m.id} value={m.id}>
                      #{m.onChainMarketId} · {m.title}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label htmlFor="ver-disp-reason" className="block text-xs text-slate-400 mb-1">
                Dispute Explanation
              </label>
              <textarea
                id="ver-disp-reason"
                rows={3}
                required
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                placeholder="Describe rule ambiguity or contradicting official evidence..."
                className="w-full px-3 py-2 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white"
              />
            </div>
            <div>
              <label htmlFor="ver-disp-url" className="block text-xs text-slate-400 mb-1">
                Public Evidence URL
              </label>
              <input
                id="ver-disp-url"
                type="text"
                required
                value={disputeEvidenceUrl}
                onChange={(e) => setDisputeEvidenceUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2.5 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white"
              />
            </div>
            <button
              type="submit"
              disabled={!effectiveMarketId}
              className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-xs font-semibold text-white"
            >
              Submit Dispute to Audit Trail
            </button>
          </form>

          <div className="rounded-2xl bg-[#0D101B] border border-white/10 p-6 space-y-3">
            <h2 className="text-base font-semibold text-white">
              Dispute Queue ({marketDisputes.length})
            </h2>
            {marketDisputes.length === 0 ? (
              <p className="text-xs text-slate-400">No disputes filed in this session.</p>
            ) : (
              <div className="space-y-3">
                {marketDisputes.map((d) => (
                  <div
                    key={d.id}
                    className="p-3.5 rounded-xl bg-[#07080D] border border-amber-500/25 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-amber-300">
                        #{d.onChainMarketId} · {d.status}
                      </span>
                      <span className="text-slate-400">@{d.challengerUsername}</span>
                    </div>
                    <p className="text-white font-medium">{d.marketTitle}</p>
                    <p className="text-slate-300">{d.reason}</p>
                    <p className="text-sky-400 break-all">{d.evidenceUrl}</p>
                    {d.resolutionNote && (
                      <p className="text-emerald-300 pt-1 border-t border-white/10">
                        Review Note: {d.resolutionNote} ({d.reviewedBy})
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Disclosed Resolution Schedule + Public Audit Log */}
        <div className="lg:col-span-7 space-y-6">
          <section className="rounded-2xl bg-[#0D101B] border border-white/10 p-6 space-y-4">
            <h2 className="text-base font-semibold text-white">
              Disclosed Resolver Schedule ({awaitingResolution.length} Active / Pending)
            </h2>
            <div className="divide-y divide-white/10 text-xs">
              {awaitingResolution.slice(0, 8).map((m) => (
                <div
                  key={m.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="font-semibold text-white truncate flex items-center gap-1.5">
                      {(m.isDemoData || m.executionMode === 'simulated') && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-300 shrink-0">
                          DEMO
                        </span>
                      )}
                      <span>#{m.onChainMarketId} · {m.title}</span>
                    </p>
                    <p className="text-slate-400">
                      Closes {new Date(m.closingTime).toLocaleString()} · Authority:{' '}
                      <span className="font-mono-tabular text-slate-200">
                        {isSimulatedIdentifier(m.authorityAddress)
                          ? `${m.authorityAddress} (SIMULATED)`
                          : shortenEvmAddress(m.authorityAddress)}
                      </span>
                    </p>
                    <p className="text-slate-400 truncate">
                      Role: {formatResolverRoleLabel(m.resolverRole)} · Source: {m.evidenceSource}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openMarketDetail(m.id)}
                    className="px-3 py-1.5 rounded-lg bg-[#07080D] border border-white/15 text-slate-200 hover:text-white shrink-0 self-start sm:self-auto"
                  >
                    Inspect Rules
                  </button>
                </div>
              ))}
              {awaitingResolution.length === 0 && (
                <p className="text-slate-400 py-2">All synced markets are currently resolved.</p>
              )}
            </div>
          </section>

          <section className="rounded-2xl bg-[#0D101B] border border-white/10 p-6 space-y-3">
            <h2 className="text-base font-semibold text-white">
              Immutable Market Audit Log ({marketAuditLogs.length})
            </h2>
            {marketAuditLogs.length === 0 ? (
              <p className="text-xs text-slate-400">
                Market creations, Celo resolutions, dispute filings, and governance reviews are appended here automatically.
              </p>
            ) : (
              <div className="divide-y divide-white/10 text-xs">
                {marketAuditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5">
                      <p className="font-semibold text-violet-300">
                        {log.action} · Market #{log.onChainMarketId}
                      </p>
                      <p className="text-slate-300">{log.details}</p>
                    </div>
                    <div className="sm:text-right shrink-0 space-y-0.5">
                      <p className="text-slate-400">
                        {log.actorLabel} ({log.actorRole})
                      </p>
                      {log.txHash && isSafeExplorerTarget(log.txHash) ? (
                        <a
                          href={getCeloExplorerTxUrl(log.txHash, celoNetworkInfo.chainId)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300"
                        >
                          Celo Tx
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : log.txHash && isSimulatedIdentifier(log.txHash) ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-300">
                          SIMULATED
                        </span>
                      ) : (
                        <p className="text-slate-500">{new Date(log.createdAt).toLocaleString()}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
