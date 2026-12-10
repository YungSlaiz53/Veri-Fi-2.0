import type {
  MarketTradeRecord,
  PredictionCategoryId,
  PredictionMarket,
  WalletAccount,
  WalletLedgerEntry,
} from '../types/verifi';
import {
  computeEffectiveLiquidityFloat,
  computeImpliedYesProbability,
  gaussianInvCdf,
  gaussianPdf,
  PM_AMM_SCALE,
  quoteBuyOutcome,
  quoteSellOutcome,
  TOKEN_DECIMALS_FACTOR,
} from './pmAmmMath';
import { celoToMicroCelo } from './escrowLogic';

export interface SimulatedCeloWallet {
  label: 'DEMO_SIMULATED_CELO_WALLET';
  celoRaw: number; // microCELO (1e6 = 1.00 DEMO CELO)
  positionsByMarket: Record<string, { yesRaw: number; noRaw: number }>;
}

export const INITIAL_SIMULATED_CELO_WALLET: SimulatedCeloWallet = {
  label: 'DEMO_SIMULATED_CELO_WALLET',
  celoRaw: 1_000 * TOKEN_DECIMALS_FACTOR,
  positionsByMarket: {
    demo_pm_1: {
      yesRaw: 25 * TOKEN_DECIMALS_FACTOR,
      noRaw: 0,
    },
    demo_pm_resolved_1: {
      yesRaw: 40 * TOKEN_DECIMALS_FACTOR,
      noRaw: 0,
    },
  },
};

export function createSimulatedTxId(prefix = 'sim_celo'): string {
  const rand = Array.from({ length: 12 }, () =>
    Math.floor(Math.random() * 16).toString(16)
  ).join('');
  return `0xSIM_${prefix.toUpperCase()}_${Date.now().toString(16)}_${rand}`;
}

export function buildSimulatedContractAddress(label: string, uid: string): string {
  const seed = `${label}_${uid}`;
  let hex = '';
  for (let i = 0; i < 40; i++) {
    const code = (seed.charCodeAt(i % seed.length) * (i + 7)) % 16;
    hex += code.toString(16);
  }
  return `0x${hex}`;
}

export function createSimulatedSeedWalletAccount(uid: string): WalletAccount {
  return {
    uid,
    availableMicroCelo: celoToMicroCelo(12.5),
    lockedMicroCelo: 0,
    pendingMicroCelo: 0,
    totalWinningsMicroCelo: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function createSimulatedInitialLedger(uid: string): WalletLedgerEntry[] {
  return [
    {
      id: `led_sim_init_${uid}`,
      uid,
      type: 'deposit',
      grossMicroCelo: celoToMicroCelo(12.5),
      appFeeMicroCelo: 0,
      netMicroCelo: celoToMicroCelo(12.5),
      status: 'simulated',
      idempotencyKey: `sim_seed_${uid}`,
      txHash: createSimulatedTxId('seed'),
      chainId: 11142220,
      note: 'DEMO CELO starting balance (Simulated Celo Adapter — not real funds)',
      isSimulated: true,
      createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    },
  ];
}

export function deriveSimulatedEscrowContract(challengeId: string): {
  simulated: true;
  escrowAddress: string;
  challengeManagerAddress: string;
  challengeKey: string;
  explorerAddressUrl: null;
  notice: string;
} {
  const safeId = challengeId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  return {
    simulated: true,
    escrowAddress: buildSimulatedContractAddress('escrow', safeId),
    challengeManagerAddress: buildSimulatedContractAddress('manager', safeId),
    challengeKey: `0xSIM_KEY_${safeId}`,
    explorerAddressUrl: null,
    notice:
      'Simulated Celo escrow reference derived offline because CELO_ESCROW_CONTRACT_ADDRESS / CELO_CHALLENGE_MANAGER_ADDRESS is not configured.',
  };
}

function buildPoolParams(liquidityFloat: number, initialYesProb: number, feeBps = 100) {
  const z = gaussianInvCdf(initialYesProb);
  const phi = gaussianPdf(z);
  const yesTokens = liquidityFloat * (z * initialYesProb + phi - z);
  const noTokens = liquidityFloat * (z * initialYesProb + phi);
  const yesReserveRaw = Math.max(1_000_000, Math.round(yesTokens * TOKEN_DECIMALS_FACTOR));
  const noReserveRaw = Math.max(1_000_000, Math.round(noTokens * TOKEN_DECIMALS_FACTOR));
  const liquidityParamRaw = (
    BigInt(Math.round(liquidityFloat * TOKEN_DECIMALS_FACTOR)) * PM_AMM_SCALE
  ).toString();
  return {
    yesReserveRaw,
    noReserveRaw,
    totalCollateralRaw: Math.round(liquidityFloat * TOKEN_DECIMALS_FACTOR),
    liquidityParamRaw,
    initialLiquidityRaw: liquidityParamRaw,
    feeBps,
  };
}

export function createDemoPredictionMarkets(nowMs = Date.now()): PredictionMarket[] {
  const nowUnix = Math.floor(nowMs / 1000);
  const createdUnix = nowUnix - 86_400 * 3;
  const createdIso = new Date(createdUnix * 1000).toISOString();

  const specs: Array<{
    id: string;
    numId: number;
    category: PredictionCategoryId;
    title: string;
    description: string;
    closingOffsetSec: number;
    liquidity: number;
    prob: number;
    evidenceSource: string;
    resolutionRules: string;
    resolved?: boolean;
    winningOutcome?: boolean | null;
    featured?: boolean;
  }> = [
    {
      id: 'demo_pm_1',
      numId: 1001,
      category: 'crypto',
      title: 'DEMO: Will Celo L2 daily transactions surpass 2.5M before Q2 2027?',
      description:
        'Sample DEMO prediction market simulating Gaussian pm-AMM liquidity and CrowdCall consensus with DEMO CELO.',
      closingOffsetSec: 86_400 * 21,
      liquidity: 180,
      prob: 0.64,
      evidenceSource: 'https://celoscan.io/charts',
      resolutionRules:
        'Resolves YES if CeloScan / Blockscout 7-day rolling daily transactions exceed 2,500,000 before closing time.',
      featured: true,
    },
    {
      id: 'demo_pm_2',
      numId: 1002,
      category: 'sports',
      title: 'DEMO: Arsenal vs Inter Milan — Total Match Goals Over 2.5 (90m + Stoppage)?',
      description:
        'Sample DEMO sports prediction market paired with Veri-Fi sample fixtures using SIMULATED DEMO CELO.',
      closingOffsetSec: 86_400 * 7,
      liquidity: 140,
      prob: 0.56,
      evidenceSource: 'https://www.espn.com/soccer/',
      resolutionRules:
        'Resolves YES if combined official goals scored within 90 minutes plus stoppage time are 3 or more.',
      featured: true,
    },
    {
      id: 'demo_pm_3',
      numId: 1003,
      category: 'technology',
      title: 'DEMO: Will ERC-8004 agent challenges cross 10,000 verified runs on Celo?',
      description:
        'Sample DEMO technology market demonstrating Gaussian pm-AMM pricing and autonomous verification workflows.',
      closingOffsetSec: 86_400 * 45,
      liquidity: 120,
      prob: 0.52,
      evidenceSource: 'https://celo-sepolia.blockscout.com',
      resolutionRules:
        'Resolves YES if on-chain VeriFiAgentRegistry task counters exceed 10,000 verified challenges.',
    },
    {
      id: 'demo_pm_4',
      numId: 1004,
      category: 'entertainment',
      title: 'DEMO: Will Obsidian Horizon exceed $120M global opening weekend box office?',
      description:
        'Sample DEMO entertainment market illustrating YES/NO share trading and community CrowdCall forecasts.',
      closingOffsetSec: 86_400 * 14,
      liquidity: 95,
      prob: 0.41,
      evidenceSource: 'https://www.boxofficemojo.com/',
      resolutionRules:
        'Resolves YES if studio-reported 3-day global opening weekend gross reaches or exceeds $120,000,000 USD.',
    },
    {
      id: 'demo_pm_resolved_1',
      numId: 1000,
      category: 'crypto',
      title: 'DEMO (Resolved): Did Celo publish official Celo Sepolia developer RPC docs?',
      description:
        'Pre-resolved sample DEMO market so you can test simulated winning YES share redemption in DEMO CELO.',
      closingOffsetSec: -3600,
      liquidity: 100,
      prob: 0.99,
      evidenceSource: 'https://docs.celo.org/',
      resolutionRules:
        'Resolves YES once official Celo developer documentation publishes Celo Sepolia RPC & Blockscout endpoints.',
      resolved: true,
      winningOutcome: true,
    },
  ];

  return specs.map((spec) => {
    const resUnix = nowUnix + spec.closingOffsetSec;
    const pool = buildPoolParams(spec.liquidity, spec.prob, 100);
    const effL = computeEffectiveLiquidityFloat({
      liquidityParamRaw: pool.liquidityParamRaw,
      isDynamic: !spec.resolved,
      creationTimeUnix: createdUnix,
      maturityTimeUnix: spec.resolved ? createdUnix + 86_400 * 5 : resUnix,
      nowUnix,
    });
    const computedProb = spec.resolved
      ? spec.winningOutcome
        ? 1
        : 0
      : computeImpliedYesProbability(pool.yesReserveRaw, pool.noReserveRaw, effL);

    return {
      id: spec.id,
      onChainMarketId: spec.numId,
      contractAddress: buildSimulatedContractAddress('market', spec.id),
      chainId: 11142220,
      collateralSymbol: 'CELO',
      collateralDecimals: 6,
      authorityAddress: buildSimulatedContractAddress('authority', 'verifi_demo'),
      creatorUid: 'demo_user_alex',
      creatorUsername: 'alex_celo',
      title: spec.title,
      description: spec.description,
      category: spec.category,
      closingTime: new Date(resUnix * 1000).toISOString(),
      resolutionTimeUnix: resUnix,
      resolutionRules: spec.resolutionRules,
      evidenceSource: spec.evidenceSource,
      resolverRole: 'market_creator_authority',
      resolverDisclosure:
        'SIMULATED DEMO AUTHORITY — simulated markets never move real Celo funds.',
      disputeWindowHours: 24,
      status: spec.resolved ? 'Resolved' : 'Open',
      resolved: Boolean(spec.resolved),
      winningOutcome: spec.resolved ? (spec.winningOutcome ?? null) : null,
      hasPool: true,
      isDynamic: !spec.resolved,
      feeBps: pool.feeBps,
      yesReserveRaw: pool.yesReserveRaw,
      noReserveRaw: pool.noReserveRaw,
      totalCollateralRaw: pool.totalCollateralRaw,
      liquidityParamRaw: pool.liquidityParamRaw,
      initialLiquidityRaw: pool.initialLiquidityRaw,
      creationTimeUnix: createdUnix,
      yesProbability: computedProb,
      noProbability: 1 - computedProb,
      featured: spec.featured,
      resolvedEvidenceUrl: spec.resolved ? spec.evidenceSource : undefined,
      resolvedNotes: spec.resolved
        ? 'SIMULATED DEMO RESOLUTION: Outcome verified YES for redemption testing.'
        : undefined,
      createdAt: createdIso,
      updatedAt: new Date(nowMs).toISOString(),
      onChainSynced: false,
      isDemoData: true,
      executionMode: 'simulated',
    };
  });
}

export function executeSimulatedBuy(params: {
  market: PredictionMarket;
  wallet: SimulatedCeloWallet;
  side: 'yes' | 'no';
  collateralUi: number;
  traderUid: string;
  traderUsername: string;
  nowUnix?: number;
}):
  | {
      ok: true;
      updatedMarket: PredictionMarket;
      updatedWallet: SimulatedCeloWallet;
      trade: MarketTradeRecord;
    }
  | { ok: false; error: string } {
  if (params.market.resolved || params.market.status !== 'Open') {
    return { ok: false, error: 'Simulated market is not open for trading.' };
  }
  const collateralInRaw = Math.floor(params.collateralUi * TOKEN_DECIMALS_FACTOR);
  if (!Number.isFinite(collateralInRaw) || collateralInRaw <= 0) {
    return { ok: false, error: 'Enter a positive DEMO CELO amount.' };
  }
  if (collateralInRaw > params.wallet.celoRaw) {
    return {
      ok: false,
      error: `Insufficient DEMO CELO balance (available ${(
        params.wallet.celoRaw / TOKEN_DECIMALS_FACTOR
      ).toFixed(2)} DEMO CELO).`,
    };
  }

  const nowUnix = params.nowUnix ?? Math.floor(Date.now() / 1000);
  const effL = computeEffectiveLiquidityFloat({
    liquidityParamRaw: params.market.liquidityParamRaw,
    isDynamic: params.market.isDynamic,
    creationTimeUnix: params.market.creationTimeUnix,
    maturityTimeUnix: params.market.resolutionTimeUnix,
    nowUnix,
  });

  const quote = quoteBuyOutcome({
    side: params.side,
    collateralInUi: params.collateralUi,
    feeBps: params.market.feeBps,
    yesReserveRaw: params.market.yesReserveRaw,
    noReserveRaw: params.market.noReserveRaw,
    effectiveLiquidityFloat: effL,
  });
  if (!quote) {
    return { ok: false, error: 'Unable to compute simulated pm-AMM quote for this trade size.' };
  }

  const swapOutRaw = Math.max(0, quote.expectedSharesRaw - quote.netCollateralRaw);
  const isYesToNo = params.side === 'no';
  const nextYesReserve = isYesToNo
    ? params.market.yesReserveRaw + quote.netCollateralRaw
    : Math.max(1000, params.market.yesReserveRaw - swapOutRaw);
  const nextNoReserve = isYesToNo
    ? Math.max(1000, params.market.noReserveRaw - swapOutRaw)
    : params.market.noReserveRaw + quote.netCollateralRaw;

  const nextYesProb = computeImpliedYesProbability(nextYesReserve, nextNoReserve, effL);

  const prevPos = params.wallet.positionsByMarket[params.market.id] || { yesRaw: 0, noRaw: 0 };
  const nextPos = {
    yesRaw: prevPos.yesRaw + (params.side === 'yes' ? quote.expectedSharesRaw : 0),
    noRaw: prevPos.noRaw + (params.side === 'no' ? quote.expectedSharesRaw : 0),
  };

  const simTx = createSimulatedTxId('pm_buy');
  const nowIso = new Date().toISOString();

  const updatedMarket: PredictionMarket = {
    ...params.market,
    yesReserveRaw: nextYesReserve,
    noReserveRaw: nextNoReserve,
    totalCollateralRaw: params.market.totalCollateralRaw + quote.netCollateralRaw,
    yesProbability: nextYesProb,
    noProbability: 1 - nextYesProb,
    updatedAt: nowIso,
    executionMode: 'simulated',
  };

  const updatedWallet: SimulatedCeloWallet = {
    ...params.wallet,
    celoRaw: params.wallet.celoRaw - quote.collateralInRaw,
    positionsByMarket: {
      ...params.wallet.positionsByMarket,
      [params.market.id]: nextPos,
    },
  };

  const trade: MarketTradeRecord = {
    id: `tr_sim_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    marketId: params.market.id,
    onChainMarketId: params.market.onChainMarketId,
    marketTitle: params.market.title,
    traderUid: params.traderUid,
    traderUsername: params.traderUsername,
    walletAddress: '0xSIMULATED_DEMO_WALLET',
    action: params.side === 'yes' ? 'buy_yes' : 'buy_no',
    collateralAmountRaw: quote.collateralInRaw,
    sharesAmountRaw: quote.expectedSharesRaw,
    feeAmountRaw: quote.feeRaw,
    impliedProbabilityAfter: nextYesProb,
    txHash: simTx,
    chainId: 11142220,
    explorerUrl: undefined,
    status: 'simulated',
    isSimulated: true,
    createdAt: nowIso,
  };

  return { ok: true, updatedMarket, updatedWallet, trade };
}

export function executeSimulatedSell(params: {
  market: PredictionMarket;
  wallet: SimulatedCeloWallet;
  side: 'yes' | 'no';
  sharesUi: number;
  traderUid: string;
  traderUsername: string;
  nowUnix?: number;
}):
  | {
      ok: true;
      updatedMarket: PredictionMarket;
      updatedWallet: SimulatedCeloWallet;
      trade: MarketTradeRecord;
    }
  | { ok: false; error: string } {
  if (params.market.resolved || params.market.status !== 'Open') {
    return { ok: false, error: 'Simulated market is not open for selling.' };
  }
  const sharesInRaw = Math.floor(params.sharesUi * TOKEN_DECIMALS_FACTOR);
  if (!Number.isFinite(sharesInRaw) || sharesInRaw <= 0) {
    return { ok: false, error: 'Enter a positive share amount to sell.' };
  }
  const prevPos = params.wallet.positionsByMarket[params.market.id] || { yesRaw: 0, noRaw: 0 };
  const heldRaw = params.side === 'yes' ? prevPos.yesRaw : prevPos.noRaw;
  if (sharesInRaw > heldRaw) {
    return {
      ok: false,
      error: `Insufficient SIMULATED ${params.side.toUpperCase()} shares (held ${(
        heldRaw / TOKEN_DECIMALS_FACTOR
      ).toFixed(2)}).`,
    };
  }

  const nowUnix = params.nowUnix ?? Math.floor(Date.now() / 1000);
  const effL = computeEffectiveLiquidityFloat({
    liquidityParamRaw: params.market.liquidityParamRaw,
    isDynamic: params.market.isDynamic,
    creationTimeUnix: params.market.creationTimeUnix,
    maturityTimeUnix: params.market.resolutionTimeUnix,
    nowUnix,
  });

  const quote = quoteSellOutcome({
    side: params.side,
    sharesInUi: params.sharesUi,
    feeBps: params.market.feeBps,
    yesReserveRaw: params.market.yesReserveRaw,
    noReserveRaw: params.market.noReserveRaw,
    effectiveLiquidityFloat: effL,
  });
  if (!quote) {
    return { ok: false, error: 'Unable to compute simulated sell quote.' };
  }

  const sellingYes = params.side === 'yes';
  const swapOutApprox = Math.max(0, quote.mergedPairsRaw);
  const nextYesReserve = sellingYes
    ? params.market.yesReserveRaw + quote.optimalSwapKRaw
    : Math.max(1000, params.market.yesReserveRaw - swapOutApprox);
  const nextNoReserve = sellingYes
    ? Math.max(1000, params.market.noReserveRaw - swapOutApprox)
    : params.market.noReserveRaw + quote.optimalSwapKRaw;

  const nextYesProb = computeImpliedYesProbability(nextYesReserve, nextNoReserve, effL);

  const nextPos = {
    yesRaw: sellingYes ? prevPos.yesRaw - sharesInRaw : prevPos.yesRaw,
    noRaw: sellingYes ? prevPos.noRaw : prevPos.noRaw - sharesInRaw,
  };

  const simTx = createSimulatedTxId('pm_sell');
  const nowIso = new Date().toISOString();

  const updatedMarket: PredictionMarket = {
    ...params.market,
    yesReserveRaw: nextYesReserve,
    noReserveRaw: nextNoReserve,
    totalCollateralRaw: Math.max(0, params.market.totalCollateralRaw - quote.expectedCollateralOutRaw),
    yesProbability: nextYesProb,
    noProbability: 1 - nextYesProb,
    updatedAt: nowIso,
    executionMode: 'simulated',
  };

  const updatedWallet: SimulatedCeloWallet = {
    ...params.wallet,
    celoRaw: params.wallet.celoRaw + quote.expectedCollateralOutRaw,
    positionsByMarket: {
      ...params.wallet.positionsByMarket,
      [params.market.id]: nextPos,
    },
  };

  const trade: MarketTradeRecord = {
    id: `tr_sim_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    marketId: params.market.id,
    onChainMarketId: params.market.onChainMarketId,
    marketTitle: params.market.title,
    traderUid: params.traderUid,
    traderUsername: params.traderUsername,
    walletAddress: '0xSIMULATED_DEMO_WALLET',
    action: sellingYes ? 'sell_yes' : 'sell_no',
    collateralAmountRaw: quote.expectedCollateralOutRaw,
    sharesAmountRaw: sharesInRaw,
    feeAmountRaw: quote.feeRaw,
    impliedProbabilityAfter: nextYesProb,
    txHash: simTx,
    chainId: 11142220,
    explorerUrl: undefined,
    status: 'simulated',
    isSimulated: true,
    createdAt: nowIso,
  };

  return { ok: true, updatedMarket, updatedWallet, trade };
}

export function executeSimulatedRedeem(params: {
  market: PredictionMarket;
  wallet: SimulatedCeloWallet;
  traderUid: string;
  traderUsername: string;
}):
  | {
      ok: true;
      updatedWallet: SimulatedCeloWallet;
      trade: MarketTradeRecord;
      redeemedRaw: number;
    }
  | { ok: false; error: string } {
  if (!params.market.resolved || params.market.winningOutcome === null) {
    return { ok: false, error: 'Market must be resolved before redeeming simulated shares.' };
  }
  const prevPos = params.wallet.positionsByMarket[params.market.id] || { yesRaw: 0, noRaw: 0 };
  const winningRaw = params.market.winningOutcome ? prevPos.yesRaw : prevPos.noRaw;
  if (winningRaw <= 0) {
    return { ok: false, error: 'You hold zero winning SIMULATED shares in this market.' };
  }

  const nextPos = {
    yesRaw: params.market.winningOutcome ? 0 : prevPos.yesRaw,
    noRaw: params.market.winningOutcome ? prevPos.noRaw : 0,
  };

  const simTx = createSimulatedTxId('pm_redeem');
  const nowIso = new Date().toISOString();

  const updatedWallet: SimulatedCeloWallet = {
    ...params.wallet,
    celoRaw: params.wallet.celoRaw + winningRaw,
    positionsByMarket: {
      ...params.wallet.positionsByMarket,
      [params.market.id]: nextPos,
    },
  };

  const trade: MarketTradeRecord = {
    id: `tr_sim_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    marketId: params.market.id,
    onChainMarketId: params.market.onChainMarketId,
    marketTitle: params.market.title,
    traderUid: params.traderUid,
    traderUsername: params.traderUsername,
    walletAddress: '0xSIMULATED_DEMO_WALLET',
    action: 'redeem',
    collateralAmountRaw: winningRaw,
    sharesAmountRaw: winningRaw,
    feeAmountRaw: 0,
    impliedProbabilityAfter: params.market.winningOutcome ? 1 : 0,
    txHash: simTx,
    chainId: 11142220,
    explorerUrl: undefined,
    status: 'simulated',
    isSimulated: true,
    createdAt: nowIso,
  };

  return { ok: true, updatedWallet, trade, redeemedRaw: winningRaw };
}

export function executeSimulatedCreateMarket(params: {
  nextNumId: number;
  wallet: SimulatedCeloWallet;
  creatorUid: string;
  creatorUsername: string;
  title: string;
  description: string;
  category: PredictionCategoryId;
  closingTimeIso: string;
  resolutionRules: string;
  evidenceSource: string;
  initialLiquidityCelo: number;
  initialProbPct: number;
  feeBps: number;
  isDynamic: boolean;
  imageUrl?: string;
}):
  | {
      ok: true;
      market: PredictionMarket;
      updatedWallet: SimulatedCeloWallet;
      trade: MarketTradeRecord;
    }
  | { ok: false; error: string } {
  const liquidityRaw = Math.floor(params.initialLiquidityCelo * TOKEN_DECIMALS_FACTOR);
  if (liquidityRaw > params.wallet.celoRaw) {
    return {
      ok: false,
      error: `Insufficient DEMO CELO collateral (need ${params.initialLiquidityCelo.toFixed(
        2
      )} DEMO CELO).`,
    };
  }

  const nowIso = new Date().toISOString();
  const nowUnix = Math.floor(Date.now() / 1000);
  const resUnix = Math.floor(Date.parse(params.closingTimeIso) / 1000);
  const prob = Math.min(0.95, Math.max(0.05, params.initialProbPct / 100));
  const pool = buildPoolParams(params.initialLiquidityCelo, prob, params.feeBps);
  const marketId = `demo_pm_${params.nextNumId}`;
  const simTx = createSimulatedTxId('pm_create');

  const market: PredictionMarket = {
    id: marketId,
    onChainMarketId: params.nextNumId,
    contractAddress: buildSimulatedContractAddress('market', marketId),
    chainId: 11142220,
    collateralSymbol: 'CELO',
    collateralDecimals: 6,
    authorityAddress: buildSimulatedContractAddress('authority', 'verifi_demo'),
    creatorUid: params.creatorUid,
    creatorUsername: params.creatorUsername,
    title: params.title.trim(),
    description: params.description.trim(),
    category: params.category,
    closingTime: params.closingTimeIso,
    resolutionTimeUnix: resUnix,
    resolutionRules: params.resolutionRules.trim(),
    evidenceSource: params.evidenceSource.trim(),
    resolverRole: 'market_creator_authority',
    resolverDisclosure:
      'SIMULATED DEMO MARKET AUTHORITY — this market runs in DEMO MODE with simulated DEMO CELO only.',
    disputeWindowHours: 24,
    status: 'Open',
    resolved: false,
    winningOutcome: null,
    hasPool: true,
    isDynamic: params.isDynamic,
    feeBps: params.feeBps,
    yesReserveRaw: pool.yesReserveRaw,
    noReserveRaw: pool.noReserveRaw,
    totalCollateralRaw: pool.totalCollateralRaw,
    liquidityParamRaw: pool.liquidityParamRaw,
    initialLiquidityRaw: pool.initialLiquidityRaw,
    creationTimeUnix: nowUnix,
    yesProbability: prob,
    noProbability: 1 - prob,
    imageUrl: params.imageUrl?.trim() || undefined,
    createdAt: nowIso,
    updatedAt: nowIso,
    onChainSynced: false,
    isDemoData: true,
    executionMode: 'simulated',
  };

  const updatedWallet: SimulatedCeloWallet = {
    ...params.wallet,
    celoRaw: params.wallet.celoRaw - liquidityRaw,
  };

  const trade: MarketTradeRecord = {
    id: `tr_sim_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    marketId,
    onChainMarketId: params.nextNumId,
    marketTitle: market.title,
    traderUid: params.creatorUid,
    traderUsername: params.creatorUsername,
    walletAddress: '0xSIMULATED_DEMO_WALLET',
    action: 'create_market',
    collateralAmountRaw: liquidityRaw,
    sharesAmountRaw: liquidityRaw,
    feeAmountRaw: 0,
    impliedProbabilityAfter: prob,
    txHash: simTx,
    chainId: 11142220,
    explorerUrl: undefined,
    status: 'simulated',
    isSimulated: true,
    createdAt: nowIso,
  };

  return { ok: true, market, updatedWallet, trade };
}

export function generateDemoVeriBotReply(params: {
  message: string;
  context?: {
    activeTab?: string;
    challengeTitle?: string;
    marketTitle?: string;
    pmAmmYesPct?: number;
    userAccuracyPct?: number | null;
    userResolvedCount?: number;
  };
}): string {
  const lower = params.message.toLowerCase();

  if (/(private key|seed phrase|secret key|mnemonic)/.test(lower)) {
    return '[DEMO / Offline VeriBot] Security reminder: NEVER share private keys or seed phrases with anyone, including VeriBot. Veri-Fi only interacts via MetaMask / Celo EVM wallet signing on Celo Sepolia or Celo Mainnet, or the Simulated Celo Adapter in Demo Mode.';
  }

  const contextNote = params.context?.marketTitle
    ? `Active Market: "${params.context.marketTitle}" (${params.context.pmAmmYesPct ?? 50}% YES).`
    : params.context?.challengeTitle
    ? `Active Challenge: "${params.context.challengeTitle}".`
    : `Current section: ${params.context?.activeTab || 'home'}.`;

  if (/(crowdcall|call first|consensus|accuracy)/.test(lower)) {
    return `[DEMO / Offline VeriBot — GEMINI_API_KEY unconfigured]\n${contextNote}\n\n• CrowdCall ("Call First, Reveal Later") hides community YES/NO consensus until you lock your own timestamped YES/NO forecast + confidence (50%–99%) or the market resolves.\n• Accuracy % is graded strictly on your immutable original call.`;
  }

  if (/(agent|erc-8004|erc8004|self|oracle|verif)/.test(lower)) {
    return `[DEMO / Offline VeriBot — GEMINI_API_KEY unconfigured]\n${contextNote}\n\n• Autonomous AI agents register via ERC-8004 identity/reputation metadata (VeriFiAgentRegistry) and optional Self Protocol Agent ID.\n• Authorized verifier agents can evaluate evidence and propose winners, subject to a mandatory dispute window—AI agents never bypass escrow or move user funds directly.`;
  }

  if (/(pm-amm|amm|celo|probability|liquidity|slippage|redeem)/.test(lower)) {
    return `[DEMO / Offline VeriBot — GEMINI_API_KEY unconfigured]\n${contextNote}\n\n• Markets price YES/NO shares in CELO using Gaussian pm-AMM curves. When live contract addresses are unset, trades execute in DEMO CELO and are clearly labeled SIMULATED.\n• Once a market resolves, winning shares redeem against the collateral pool.`;
  }

  if (/(challenge|escrow|rule|fee|wallet|withdraw)/.test(lower)) {
    return `[DEMO / Offline VeriBot — GEMINI_API_KEY unconfigured]\n${contextNote}\n\n• Challenge Someone locks matching CELO stakes inside VeriFiEscrow / VeriFiChallengeManager across Sports, Location, Truth or Dare, Movie Predictions, Chess, Coding, Skill, Fitness, General Knowledge, and Custom rules (Casino & Poker remain disabled).\n• Disclosed 2% App Fee applies to settled pools/withdrawals separately from Celo EVM gas fees.`;
  }

  return `[DEMO / Offline VeriBot — GEMINI_API_KEY unconfigured]\n${contextNote}\n\nI can help with CrowdCall forecasts, Gaussian pm-AMM Celo markets, ERC-8004 AI agent verification rules, or Celo Escrow wallet flows while GEMINI_API_KEY is unset. Demo Mode trades use SIMULATED DEMO CELO only.`;
}
