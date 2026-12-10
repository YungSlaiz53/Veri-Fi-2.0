import React, { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Copy,
  ExternalLink,
  RefreshCw,
  Send,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useVeriFi } from '../lib/store';
import {
  getCeloExplorerAddressUrl,
  getCeloExplorerTxUrl,
  getInjectedEvmProviders,
  isSafeExplorerTarget,
  sendNativeCeloTransfer,
  shortenEvmAddress,
} from '../lib/celo';
import { calculateWithdrawalBreakdown, formatCelo, formatSnakeLabel } from '../utils/escrowLogic';
import { formatMicroUnits } from '../utils/pmAmmMath';
import type { EvmWalletProviderName } from '../types/verifi';

export function WalletView() {
  const {
    currentUser,
    wallet,
    celoWalletBalances,
    simulatedWallet,
    ledger,
    users,
    celoNetworkInfo,
    runtimeConfig,
    isSimulatedMode,
    appFeeBps,
    connectPrivateWallet,
    disconnectPrivateWallet,
    switchCeloChain,
    verifyPrivateWalletOwnership,
    refreshWalletBalances,
    verifyCeloDeposit,
    requestWithdrawal,
    sendInternalTransfer,
    pushToast,
  } = useVeriFi();

  const [actionTab, setActionTab] = useState<'deposit' | 'withdraw' | 'send' | 'receive'>('deposit');
  const [depositCelo, setDepositCelo] = useState('0.5');
  const [depositTxHash, setDepositTxHash] = useState('');
  const [withdrawCelo, setWithdrawCelo] = useState('1.0');
  const [withdrawDest, setWithdrawDest] = useState(currentUser.connectedEvmAddress || '');
  const [transferRecipient, setTransferRecipient] = useState('');
  const [transferCelo, setTransferCelo] = useState('0.25');
  const [transferNote, setTransferNote] = useState('');
  const [busy, setBusy] = useState(false);

  const injectedProviders = getInjectedEvmProviders();
  const hasMetaMask = injectedProviders.some((p) => p.name === 'MetaMask');
  const hasCeloWallet = injectedProviders.some((p) => p.name === 'CeloWallet');
  const hasAnyInjected = injectedProviders.length > 0;

  const totalMicroCelo =
    wallet.availableMicroCelo + wallet.lockedMicroCelo + wallet.pendingMicroCelo;

  let withdrawPreview: ReturnType<typeof calculateWithdrawalBreakdown> | null = null;
  try {
    const val = Number(withdrawCelo);
    if (Number.isFinite(val) && val > 0) {
      withdrawPreview = calculateWithdrawalBreakdown(val, appFeeBps);
    }
  } catch {
    withdrawPreview = null;
  }

  const celoDepositsEnabled = Boolean(
    celoNetworkInfo.rpcConfigured && celoNetworkInfo.treasuryAddress && !isSimulatedMode
  );

  const handleWalletDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!celoDepositsEnabled || !celoNetworkInfo.treasuryAddress) {
      pushToast(
        'info',
        'Celo Deposits Unavailable in Demo Mode',
        'Configure CELO_ESCROW_CONTRACT_ADDRESS and VERIFI_CELO_TREASURY_ADDRESS to accept live Celo deposits.'
      );
      return;
    }
    if (!currentUser.connectedEvmAddress || !currentUser.walletProvider) {
      pushToast('error', 'Connect MetaMask or a Celo EVM wallet first');
      return;
    }
    const amt = Number(depositCelo);
    if (!Number.isFinite(amt) || amt <= 0) {
      pushToast('error', 'Enter a positive CELO amount');
      return;
    }
    setBusy(true);
    try {
      const txHash = await sendNativeCeloTransfer({
        fromAddress: currentUser.connectedEvmAddress as `0x${string}`,
        toAddress: celoNetworkInfo.treasuryAddress as `0x${string}`,
        amountCelo: amt,
        chainId: currentUser.connectedChainId || celoNetworkInfo.chainId,
        providerName: currentUser.walletProvider,
        rpcOverride: celoNetworkInfo.rpcUrl,
      });
      setDepositTxHash(txHash);
      await verifyCeloDeposit(txHash, amt);
    } catch (err) {
      pushToast('error', 'Deposit transaction not sent', err instanceof Error ? err.message : 'Cancelled');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyExistingTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await verifyCeloDeposit(depositTxHash, Number(depositCelo));
    setBusy(false);
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const ok = await requestWithdrawal(
      Number(withdrawCelo),
      withdrawDest || currentUser.connectedEvmAddress || ''
    );
    setBusy(false);
    if (ok) setWithdrawCelo('1.0');
  };

  const handleSendTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const ok = await sendInternalTransfer(transferRecipient, Number(transferCelo), transferNote);
    setBusy(false);
    if (ok) {
      setTransferNote('');
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-white">Two-Wallet Financial Center</h1>
        <p className="text-xs text-slate-400 mt-1">
          Veri-Fi strictly separates your in-app App Wallet ledger from your self-custody Private Celo EVM Wallet.
        </p>
      </div>

      {/* Side-by-Side System A & System B */}
      <div className="grid lg:grid-cols-12 gap-6">
        {/* SYSTEM A: VERI-FI APP WALLET */}
        <section
          aria-label="Veri-Fi App Wallet"
          className="lg:col-span-7 rounded-2xl bg-[#0D101B] border border-white/10 p-6 space-y-6"
        >
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs text-violet-300 font-semibold">
                System A · In-App Ledger Account {isSimulatedMode ? '(DEMO MODE)' : ''}
              </p>
              <h2 className="text-xl font-bold text-white mt-0.5">Veri-Fi App Wallet</h2>
            </div>
            <span className="text-xs text-slate-400 font-mono-tabular">
              {isSimulatedMode ? 'SIMULATED CELO ADAPTER' : celoNetworkInfo.networkLabel.toUpperCase()}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 border-t border-white/10">
            <div>
              <p className="text-xs text-slate-400">Total {isSimulatedMode ? 'DEMO CELO' : 'CELO'}</p>
              <p className="text-lg font-bold text-white font-mono-tabular mt-0.5">
                {formatCelo(totalMicroCelo, 4)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Available</p>
              <p className="text-lg font-bold text-emerald-300 font-mono-tabular mt-0.5">
                {formatCelo(wallet.availableMicroCelo, 4)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Locked Escrow</p>
              <p className="text-lg font-bold text-violet-300 font-mono-tabular mt-0.5">
                {formatCelo(wallet.lockedMicroCelo, 4)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Pending</p>
              <p className="text-lg font-bold text-amber-300 font-mono-tabular mt-0.5">
                {formatCelo(wallet.pendingMicroCelo, 4)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">DEMO Pool CELO</p>
              <p className="text-lg font-bold text-amber-200 font-mono-tabular mt-0.5">
                {formatMicroUnits(simulatedWallet.celoRaw, 2)}
              </p>
            </div>
          </div>

          {/* Action Tabs */}
          <div className="flex flex-wrap gap-2 border-b border-white/10 pb-3">
            {[
              { id: 'deposit', label: 'Deposit', icon: ArrowDownLeft },
              { id: 'withdraw', label: 'Withdraw', icon: ArrowUpRight },
              { id: 'send', label: 'Send', icon: Send },
              { id: 'receive', label: 'Receive', icon: Copy },
            ].map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActionTab(tab.id as typeof actionTab)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    actionTab === tab.id
                      ? 'bg-violet-600 text-white'
                      : 'bg-[#07080D] border border-white/10 text-slate-300 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {actionTab === 'deposit' && (
            <div className="space-y-4">
              {!celoDepositsEnabled && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-200">
                  Celo Deposit Verification Notice: <span className="font-mono-tabular">VERIFI_CELO_TREASURY_ADDRESS</span> or{' '}
                  <span className="font-mono-tabular">CELO_ESCROW_CONTRACT_ADDRESS</span> is not deployed in this sandbox, so live on-chain deposit verification is paused. Use your pre-funded <strong className="text-amber-300">DEMO CELO</strong> balances to explore all features.
                </div>
              )}
              <p className="text-xs text-slate-300 leading-relaxed">
                Deposit native CELO from your connected MetaMask or Celo EVM wallet on {celoNetworkInfo.networkLabel}, or verify an existing Celo transaction hash directly via JSON-RPC. Unconfirmed or simulated deposits are never credited as on-chain funds.
              </p>

              <form onSubmit={handleWalletDeposit} className="space-y-3">
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="dep-amount" className="block text-xs text-slate-400 mb-1">
                      Deposit Amount (CELO)
                    </label>
                    <input
                      id="dep-amount"
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={depositCelo}
                      onChange={(e) => setDepositCelo(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#07080D] border border-white/15 text-sm text-white font-mono-tabular"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={busy || !currentUser.connectedEvmAddress || !celoDepositsEnabled}
                      className="w-full py-2.5 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
                    >
                      Approve in Connected Wallet
                    </button>
                  </div>
                </div>
              </form>

              <form onSubmit={handleVerifyExistingTx} className="pt-3 border-t border-white/10 space-y-2.5">
                <label htmlFor="dep-sig" className="block text-xs text-slate-400">
                  Verify On-Chain Celo Transaction Hash (0x...)
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="dep-sig"
                    type="text"
                    value={depositTxHash}
                    onChange={(e) => setDepositTxHash(e.target.value)}
                    placeholder="Paste 0x Celo Sepolia / Mainnet transaction hash..."
                    className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white font-mono-tabular"
                  />
                  <button
                    type="submit"
                    disabled={busy || !depositTxHash.trim() || !celoNetworkInfo.rpcConfigured}
                    className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
                  >
                    Verify on Celo
                  </button>
                </div>
              </form>
            </div>
          )}

          {actionTab === 'withdraw' && (
            <form onSubmit={handleWithdraw} className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="wd-amount" className="block text-xs text-slate-400 mb-1">
                    Gross Withdrawal Amount (CELO)
                  </label>
                  <input
                    id="wd-amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={withdrawCelo}
                    onChange={(e) => setWithdrawCelo(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#07080D] border border-white/15 text-sm text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="wd-dest" className="block text-xs text-slate-400 mb-1">
                    Destination Private Celo Wallet (0x...)
                  </label>
                  <input
                    id="wd-dest"
                    type="text"
                    required
                    value={withdrawDest}
                    onChange={(e) => setWithdrawDest(e.target.value)}
                    placeholder={currentUser.connectedEvmAddress || 'Enter 0x EVM Celo address...'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#07080D] border border-white/15 text-xs text-white font-mono-tabular"
                  />
                </div>
              </div>

              {withdrawPreview && (
                <div className="rounded-xl bg-[#07080D] border border-white/10 p-4 space-y-2 text-xs">
                  <div className="flex justify-between text-slate-300">
                    <span>Withdrawal Request</span>
                    <span className="font-mono-tabular">{withdrawPreview.grossCelo.toFixed(4)} CELO</span>
                  </div>
                  <div className="flex justify-between text-amber-300">
                    <span>App Fee ({withdrawPreview.appFeePercent}%) → Admin Treasury</span>
                    <span className="font-mono-tabular">-{withdrawPreview.appFeeCelo.toFixed(4)} CELO</span>
                  </div>
                  <div className="flex justify-between text-white font-semibold pt-2 border-t border-white/10">
                    <span>Net Amount Received</span>
                    <span className="font-mono-tabular text-emerald-300">
                      {withdrawPreview.netCelo.toFixed(4)} CELO
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 pt-1">
                    App Fee: {withdrawPreview.appFeePercent}% is a platform application fee and is separate from Celo EVM gas fees.
                  </p>
                </div>
              )}

              <button
                type="submit"
                disabled={busy || !withdrawPreview}
                className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-semibold text-white"
              >
                Confirm Withdrawal
              </button>
            </form>
          )}

          {actionTab === 'send' && (
            <form onSubmit={handleSendTransfer} className="space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="txf-user" className="block text-xs text-slate-400 mb-1">
                    Recipient Veri-Fi Account
                  </label>
                  <select
                    id="txf-user"
                    required
                    value={transferRecipient}
                    onChange={(e) => setTransferRecipient(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#07080D] border border-white/15 text-sm text-white"
                  >
                    <option value="">Select Veri-Fi user...</option>
                    {users
                      .filter((u) => u.uid !== currentUser.uid)
                      .map((u) => (
                        <option key={u.uid} value={u.uid}>
                          @{u.username} ({u.displayName})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="txf-amount" className="block text-xs text-slate-400 mb-1">
                    Amount (CELO)
                  </label>
                  <input
                    id="txf-amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={transferCelo}
                    onChange={(e) => setTransferCelo(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#07080D] border border-white/15 text-sm text-white font-mono-tabular"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="txf-note" className="block text-xs text-slate-400 mb-1">
                  Note (optional)
                </label>
                <input
                  id="txf-note"
                  type="text"
                  value={transferNote}
                  onChange={(e) => setTransferNote(e.target.value)}
                  placeholder="Friendly split or challenge reimbursement"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#07080D] border border-white/15 text-sm text-white"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white"
              >
                Send Internal Transfer (Atomic Ledger)
              </button>
            </form>
          )}

          {actionTab === 'receive' && (
            <div className="rounded-xl bg-[#07080D] border border-white/10 p-4 space-y-2">
              <p className="text-xs text-slate-400">Your Veri-Fi App Wallet Handle</p>
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono-tabular text-sm text-white">@{currentUser.username}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(currentUser.username);
                    pushToast('success', 'App Wallet username copied');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#121728] border border-white/15 text-xs text-sky-300"
                >
                  Copy Handle
                </button>
              </div>
              <p className="text-xs text-slate-400">
                Other Veri-Fi members can send internal App Wallet CELO directly to @{currentUser.username} with zero App Fee.
              </p>
            </div>
          )}
        </section>

        {/* SYSTEM B: PRIVATE USER WALLET */}
        <section
          aria-label="Private External Wallet"
          className="lg:col-span-5 rounded-2xl bg-[#0D101B] border border-white/10 p-6 space-y-5 flex flex-col justify-between"
        >
          <div className="space-y-4">
            <div>
              <p className="text-xs text-sky-300 font-semibold">System B · Self-Custody EVM Wallet</p>
              <h2 className="text-xl font-bold text-white mt-0.5 flex items-center gap-2">
                <Wallet className="w-5 h-5 text-sky-400" />
                Private Celo Wallet
              </h2>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                Connect MetaMask, Celo Wallet, or any EVM browser wallet on Celo Sepolia (11142220) or Celo Mainnet (42220). Veri-Fi never requests or stores seed phrases or private keys.
              </p>
            </div>

            {currentUser.connectedEvmAddress ? (
              <div className="rounded-xl bg-[#07080D] border border-sky-500/30 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">
                    {currentUser.walletProvider || 'EVM Wallet'} Connected
                  </span>
                  <span className="text-xs text-emerald-300">
                    {currentUser.walletVerified ? 'Ownership Verified' : 'Unverified Signature'}
                  </span>
                </div>
                <p className="text-xs font-mono-tabular text-slate-300 break-all">
                  {currentUser.connectedEvmAddress}
                </p>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/10 text-xs">
                  <div>
                    <p className="text-slate-400">Native CELO</p>
                    <p className="font-mono-tabular text-white font-semibold">
                      {celoWalletBalances ? `${celoWalletBalances.celoFormatted.toFixed(4)} CELO` : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">Active Chain</p>
                    <p className="font-mono-tabular text-sky-300 font-semibold">
                      {celoWalletBalances?.networkLabel ||
                        (currentUser.connectedChainId === 42220 ? 'Celo Mainnet' : 'Celo Sepolia')}
                    </p>
                  </div>
                </div>

                {/* Celo Chain Switcher */}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void switchCeloChain(11142220)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                      (currentUser.connectedChainId || celoNetworkInfo.chainId) === 11142220
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                        : 'bg-white/5 border-white/10 text-slate-300 hover:text-white'
                    }`}
                  >
                    Celo Sepolia (11142220)
                  </button>
                  <button
                    type="button"
                    onClick={() => void switchCeloChain(42220)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                      currentUser.connectedChainId === 42220
                        ? 'bg-violet-500/20 border-violet-500/40 text-violet-300'
                        : 'bg-white/5 border-white/10 text-slate-300 hover:text-white'
                    }`}
                  >
                    Celo Mainnet (42220)
                  </button>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void refreshWalletBalances()}
                    className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-slate-200 inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Refresh
                  </button>
                  {!currentUser.walletVerified && (
                    <button
                      type="button"
                      onClick={verifyPrivateWalletOwnership}
                      className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Sign EIP-191 Verify
                    </button>
                  )}
                  <a
                    href={getCeloExplorerAddressUrl(
                      currentUser.connectedEvmAddress,
                      currentUser.connectedChainId || celoNetworkInfo.chainId
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-sky-300 inline-flex items-center gap-1"
                  >
                    Explorer
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <button
                    type="button"
                    onClick={disconnectPrivateWallet}
                    className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-slate-300"
                  >
                    Disconnect
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {(
                  [
                    { id: 'MetaMask', label: 'Connect MetaMask', detected: hasMetaMask },
                    { id: 'CeloWallet', label: 'Connect Celo Wallet / Valora', detected: hasCeloWallet },
                    { id: 'Injected', label: 'Connect Injected EVM Wallet', detected: hasAnyInjected },
                  ] as Array<{ id: EvmWalletProviderName; label: string; detected: boolean }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => connectPrivateWallet(item.id)}
                    className="w-full py-3 px-4 rounded-xl bg-[#07080D] hover:bg-white/5 border border-white/15 flex items-center justify-between text-sm font-medium text-white"
                  >
                    <span>{item.label}</span>
                    <span className="text-xs text-slate-400">
                      {item.detected ? 'Detected' : 'Extension Required'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-white/10 text-xs text-slate-400 space-y-1.5">
            <p>
              Adapter Mode:{' '}
              <span className="font-mono-tabular text-amber-300 font-semibold">
                {celoNetworkInfo.adapterMode === 'simulated' ? 'SIMULATED (Demo Safe)' : `LIVE ${celoNetworkInfo.networkLabel.toUpperCase()}`}
              </span>
            </p>
            <p>
              Celo RPC:{' '}
              <span className="font-mono-tabular text-slate-200">
                {celoNetworkInfo.online
                  ? `Live · Block #${celoNetworkInfo.blockNumber} (Chain ${celoNetworkInfo.chainId})`
                  : `${celoNetworkInfo.networkLabel} (Standby)`}
              </span>
            </p>
            <p className="truncate">
              Escrow Contract:{' '}
              <span className="font-mono-tabular text-slate-300">
                {celoNetworkInfo.escrowContractAddress
                  ? shortenEvmAddress(celoNetworkInfo.escrowContractAddress)
                  : 'Pending Deployment (Simulated Adapter)'}
              </span>
            </p>
            <p className="truncate">
              Challenge Manager:{' '}
              <span className="font-mono-tabular text-slate-300">
                {celoNetworkInfo.challengeManagerAddress
                  ? shortenEvmAddress(celoNetworkInfo.challengeManagerAddress)
                  : 'Pending Deployment'}
              </span>
            </p>
            <p className="truncate">
              ERC-8004 Registry:{' '}
              <span className="font-mono-tabular text-slate-300">
                {celoNetworkInfo.agentRegistryAddress
                  ? shortenEvmAddress(celoNetworkInfo.agentRegistryAddress)
                  : 'Pending Deployment (Local Registry)'}
              </span>
            </p>
            {runtimeConfig && (
              <p className="text-[11px] text-slate-400">
                Services: Sports API{' '}
                {runtimeConfig.services.sportsData.configured ? 'Live' : 'Sample Data'} · VeriBot{' '}
                {runtimeConfig.services.geminiAi.configured ? 'Live AI' : 'Demo Offline'}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-4 pt-1">
              <a
                href="https://faucet.celo.org/celo-sepolia"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300"
              >
                Celo Sepolia Faucet
                <ExternalLink className="w-3 h-3" />
              </a>
              <a
                href={
                  celoNetworkInfo.chainId === 42220
                    ? 'https://celoscan.io'
                    : 'https://celo-sepolia.blockscout.com'
                }
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300"
              >
                {celoNetworkInfo.chainId === 42220 ? 'CeloScan Explorer' : 'Sepolia Blockscout'}
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        </section>
      </div>

      {/* Auditable Transaction Ledger */}
      <section className="rounded-2xl bg-[#0D101B] border border-white/10 overflow-hidden">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Auditable App Wallet Ledger</h2>
          <span className="text-xs text-slate-400 font-mono-tabular">{ledger.length} entries</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 text-slate-400">
              <tr>
                <th className="py-3 px-6 font-medium">Type</th>
                <th className="py-3 px-4 font-medium">Details</th>
                <th className="py-3 px-4 font-medium text-right">Gross</th>
                <th className="py-3 px-4 font-medium text-right">App Fee</th>
                <th className="py-3 px-4 font-medium text-right">Net</th>
                <th className="py-3 px-6 font-medium text-right">Explorer / Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {ledger.map((item) => {
                const isSim = Boolean(
                  item.isSimulated ||
                    item.status === 'simulated' ||
                    (item.txHash && !isSafeExplorerTarget(item.txHash))
                );
                return (
                  <tr key={item.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-6 font-medium text-white capitalize">
                      {formatSnakeLabel(item.type)}
                    </td>
                    <td className="py-3 px-4 text-slate-300 max-w-xs truncate">
                      {item.note || item.counterparty || item.idempotencyKey}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-slate-300">
                      {formatCelo(item.grossMicroCelo, 4)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-amber-300">
                      {formatCelo(item.appFeeMicroCelo, 4)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-white font-semibold">
                      {formatCelo(item.netMicroCelo, 4)} {isSim ? 'DEMO CELO' : 'CELO'}
                    </td>
                    <td className="py-3 px-6 text-right">
                      {!isSim && item.txHash && isSafeExplorerTarget(item.txHash) ? (
                        <a
                          href={getCeloExplorerTxUrl(item.txHash, item.chainId || celoNetworkInfo.chainId)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300"
                        >
                          Celo Tx
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : isSim ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-300">
                          SIMULATED
                        </span>
                      ) : (
                        <span className="text-emerald-300 capitalize">{item.status}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
