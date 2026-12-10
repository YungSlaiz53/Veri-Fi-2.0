import { createWalletClient, custom, formatEther, parseEther } from 'viem';
import type {
  EvmWalletProviderName,
  PredictionCategoryId,
  PredictionMarket,
} from '../types/verifi';
import {
  CONFIGURED_CELO_MARKET_ADDRESS,
  detectEvmWalletProvider,
  getCeloExplorerAddressUrl,
  getCeloPublicClient,
  getChainDefinition,
  VERIFI_PREDICTION_MARKET_ABI,
} from './celo';
import { formatWalletExtensionError } from '../utils/walletErrors';

export interface CeloPmRuntimeConfig {
  contractAddress?: string | null;
  chainId?: number | null;
  rpcUrl?: string | null;
}

function requirePredictionMarketContract(contractAddress?: string | null): `0x${string}` {
  const addr = (contractAddress || CONFIGURED_CELO_MARKET_ADDRESS || '').trim();
  if (!addr || !addr.startsWith('0x') || addr.length !== 42) {
    throw new Error(
      'CELO_PREDICTION_MARKET_ADDRESS is not configured. Using DEMO / Simulated Gaussian pm-AMM mode.'
    );
  }
  return addr as `0x${string}`;
}

export function normalizeCategoryFromContract(raw: string): PredictionCategoryId {
  const s = raw.toLowerCase();
  if (s.includes('sport')) return 'sports';
  if (s.includes('crypto') || s.includes('celo') || s.includes('defi')) return 'crypto';
  if (s.includes('tech') || s.includes('ai')) return 'technology';
  if (s.includes('ent') || s.includes('movie')) return 'entertainment';
  if (s.includes('pol')) return 'politics';
  return 'community';
}

export async function fetchLiveCeloMarkets(
  limit = 12,
  runtimeCfg?: CeloPmRuntimeConfig
): Promise<{ marketCount: number; markets: PredictionMarket[] }> {
  const contractAddress = requirePredictionMarketContract(runtimeCfg?.contractAddress);
  const chainId = runtimeCfg?.chainId || 11142220;
  const client = getCeloPublicClient(chainId, runtimeCfg?.rpcUrl);

  const countBig = (await client.readContract({
    address: contractAddress,
    abi: VERIFI_PREDICTION_MARKET_ABI,
    functionName: 'marketCount',
  })) as bigint;
  const marketCount = Number(countBig);
  if (marketCount <= 0) return { marketCount: 0, markets: [] };

  const startId = Math.max(1, marketCount - limit + 1);
  const markets: PredictionMarket[] = [];
  const nowUnix = Math.floor(Date.now() / 1000);

  for (let id = marketCount; id >= startId; id--) {
    const raw = (await client.readContract({
      address: contractAddress,
      abi: VERIFI_PREDICTION_MARKET_ABI,
      functionName: 'getMarket',
      args: [BigInt(id)],
    })) as {
      marketId: bigint;
      creator: `0x${string}`;
      authority: `0x${string}`;
      title: string;
      category: string;
      createdAt: bigint;
      closingTime: bigint;
      feeBps: number;
      yesPoolWei: bigint;
      noPoolWei: bigint;
      totalCollateralWei: bigint;
      netClaimablePoolWei: bigint;
      resolved: boolean;
      winningOutcome: boolean;
      evidenceUri: string;
    };

    const yesPool = Number(formatEther(raw.yesPoolWei));
    const noPool = Number(formatEther(raw.noPoolWei));
    const totalPool = yesPool + noPool;
    const yesProb = raw.resolved
      ? raw.winningOutcome
        ? 1
        : 0
      : totalPool > 0
      ? yesPool / totalPool
      : 0.5;
    const closeUnix = Number(raw.closingTime);

    markets.push({
      id: `celo_pm_${id}`,
      onChainMarketId: id,
      contractAddress,
      chainId,
      collateralSymbol: 'CELO',
      collateralDecimals: 6,
      authorityAddress: raw.authority,
      title: raw.title,
      description: `Live on-chain VeriFiPredictionMarket #${id} indexed from Celo (CELO collateral).`,
      category: normalizeCategoryFromContract(raw.category),
      closingTime: new Date(closeUnix * 1000).toISOString(),
      resolutionTimeUnix: closeUnix,
      resolutionRules:
        'Resolves YES if verified condition occurs before closing time; settled by disclosed Celo market authority.',
      evidenceSource:
        raw.evidenceUri || getCeloExplorerAddressUrl(contractAddress, chainId),
      resolverRole: 'market_creator_authority',
      resolverDisclosure: `Disclosed authority ${raw.authority} may resolve after closingTime.`,
      disputeWindowHours: 24,
      status: raw.resolved ? 'Resolved' : nowUnix >= closeUnix ? 'Closed' : 'Open',
      resolved: raw.resolved,
      winningOutcome: raw.resolved ? raw.winningOutcome : null,
      hasPool: true,
      isDynamic: false,
      feeBps: raw.feeBps,
      yesReserveRaw: Math.round(yesPool * 1_000_000),
      noReserveRaw: Math.round(noPool * 1_000_000),
      totalCollateralRaw: Math.round(Number(formatEther(raw.totalCollateralWei)) * 1_000_000),
      liquidityParamRaw: String(Math.round(totalPool * 1_000_000)),
      initialLiquidityRaw: String(Math.round(totalPool * 1_000_000)),
      creationTimeUnix: Number(raw.createdAt),
      yesProbability: yesProb,
      noProbability: 1 - yesProb,
      createdAt: new Date(Number(raw.createdAt) * 1000).toISOString(),
      updatedAt: new Date().toISOString(),
      onChainSynced: true,
      isDemoData: false,
      executionMode: chainId === 42220 ? 'celo_mainnet' : 'celo_sepolia',
    });
  }

  return { marketCount, markets };
}

export async function fetchUserPositionsForCeloMarkets(
  walletAddress: string,
  markets: PredictionMarket[],
  runtimeCfg?: CeloPmRuntimeConfig
): Promise<Record<string, { yesRaw: number; noRaw: number; lpRaw: number }>> {
  const liveMarkets = markets.filter((m) => m.onChainSynced && m.executionMode !== 'simulated');
  if (!walletAddress || liveMarkets.length === 0) return {};

  const out: Record<string, { yesRaw: number; noRaw: number; lpRaw: number }> = {};
  for (const m of liveMarkets) {
    const chainId = m.chainId || runtimeCfg?.chainId || 11142220;
    const client = getCeloPublicClient(chainId, runtimeCfg?.rpcUrl);
    const pos = (await client.readContract({
      address: m.contractAddress as `0x${string}`,
      abi: VERIFI_PREDICTION_MARKET_ABI,
      functionName: 'getPosition',
      args: [BigInt(m.onChainMarketId), walletAddress as `0x${string}`],
    })) as {
      yesStakeWei: bigint;
      noStakeWei: bigint;
      redeemed: boolean;
    };
    out[m.id] = {
      yesRaw: pos.redeemed ? 0 : Math.round(Number(formatEther(pos.yesStakeWei)) * 1_000_000),
      noRaw: pos.redeemed ? 0 : Math.round(Number(formatEther(pos.noStakeWei)) * 1_000_000),
      lpRaw: 0,
    };
  }
  return out;
}

export async function createCeloMarketTx(params: {
  providerName?: EvmWalletProviderName;
  fromAddress: `0x${string}`;
  title: string;
  category: string;
  closingTimeUnix: number;
  initialLiquidityCelo: number;
  feeBps: number;
  initialProbPct: number;
  runtimeCfg?: CeloPmRuntimeConfig;
}): Promise<{ txHash: `0x${string}`; contractAddress: `0x${string}`; onChainMarketId: number }> {
  const contractAddress = requirePredictionMarketContract(params.runtimeCfg?.contractAddress);
  const chainId = params.runtimeCfg?.chainId || 11142220;
  const provider = detectEvmWalletProvider(params.providerName);
  if (!provider) throw new Error('EVM wallet extension not detected.');
  const chain = getChainDefinition(chainId);
  const walletClient = createWalletClient({
    account: params.fromAddress,
    chain,
    transport: custom(provider),
  });
  const publicClient = getCeloPublicClient(chainId, params.runtimeCfg?.rpcUrl);

  try {
    const hash = await walletClient.writeContract({
      address: contractAddress,
      abi: VERIFI_PREDICTION_MARKET_ABI,
      functionName: 'createMarket',
      args: [
        params.title.trim(),
        params.category,
        BigInt(params.closingTimeUnix),
        params.feeBps,
        Math.min(90, Math.max(10, Math.round(params.initialProbPct))),
      ],
      value: parseEther(params.initialLiquidityCelo.toString()),
      account: params.fromAddress,
      chain,
    });
    await publicClient.waitForTransactionReceipt({ hash });
    const countBig = (await publicClient.readContract({
      address: contractAddress,
      abi: VERIFI_PREDICTION_MARKET_ABI,
      functionName: 'marketCount',
    })) as bigint;
    return { txHash: hash, contractAddress, onChainMarketId: Number(countBig) };
  } catch (err) {
    throw new Error(formatWalletExtensionError(err, params.providerName || 'EVM Wallet'));
  }
}

export async function executeCeloMarketBuyTx(params: {
  providerName?: EvmWalletProviderName;
  fromAddress: `0x${string}`;
  market: PredictionMarket;
  side: 'yes' | 'no';
  amountCelo: number;
  runtimeCfg?: CeloPmRuntimeConfig;
}): Promise<`0x${string}`> {
  const contractAddress =
    (params.market.contractAddress as `0x${string}`) ||
    requirePredictionMarketContract(params.runtimeCfg?.contractAddress);
  const chainId = params.market.chainId || params.runtimeCfg?.chainId || 11142220;
  const provider = detectEvmWalletProvider(params.providerName);
  if (!provider) throw new Error('EVM wallet extension not detected.');
  const chain = getChainDefinition(chainId);
  const walletClient = createWalletClient({
    account: params.fromAddress,
    chain,
    transport: custom(provider),
  });
  const publicClient = getCeloPublicClient(chainId, params.runtimeCfg?.rpcUrl);

  try {
    const hash = await walletClient.writeContract({
      address: contractAddress,
      abi: VERIFI_PREDICTION_MARKET_ABI,
      functionName: 'buySide',
      args: [BigInt(params.market.onChainMarketId), params.side === 'yes'],
      value: parseEther(params.amountCelo.toString()),
      account: params.fromAddress,
      chain,
    });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  } catch (err) {
    throw new Error(formatWalletExtensionError(err, params.providerName || 'EVM Wallet'));
  }
}

export async function executeCeloMarketResolveTx(params: {
  providerName?: EvmWalletProviderName;
  fromAddress: `0x${string}`;
  market: PredictionMarket;
  winningOutcome: boolean;
  evidenceUri: string;
  runtimeCfg?: CeloPmRuntimeConfig;
}): Promise<`0x${string}`> {
  const contractAddress =
    (params.market.contractAddress as `0x${string}`) ||
    requirePredictionMarketContract(params.runtimeCfg?.contractAddress);
  const chainId = params.market.chainId || params.runtimeCfg?.chainId || 11142220;
  const provider = detectEvmWalletProvider(params.providerName);
  if (!provider) throw new Error('EVM wallet extension not detected.');
  const chain = getChainDefinition(chainId);
  const walletClient = createWalletClient({
    account: params.fromAddress,
    chain,
    transport: custom(provider),
  });
  const publicClient = getCeloPublicClient(chainId, params.runtimeCfg?.rpcUrl);

  try {
    const hash = await walletClient.writeContract({
      address: contractAddress,
      abi: VERIFI_PREDICTION_MARKET_ABI,
      functionName: 'resolveMarket',
      args: [BigInt(params.market.onChainMarketId), params.winningOutcome, params.evidenceUri],
      account: params.fromAddress,
      chain,
    });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  } catch (err) {
    throw new Error(formatWalletExtensionError(err, params.providerName || 'EVM Wallet'));
  }
}

export async function executeCeloMarketRedeemTx(params: {
  providerName?: EvmWalletProviderName;
  fromAddress: `0x${string}`;
  market: PredictionMarket;
  runtimeCfg?: CeloPmRuntimeConfig;
}): Promise<`0x${string}`> {
  const contractAddress =
    (params.market.contractAddress as `0x${string}`) ||
    requirePredictionMarketContract(params.runtimeCfg?.contractAddress);
  const chainId = params.market.chainId || params.runtimeCfg?.chainId || 11142220;
  const provider = detectEvmWalletProvider(params.providerName);
  if (!provider) throw new Error('EVM wallet extension not detected.');
  const chain = getChainDefinition(chainId);
  const walletClient = createWalletClient({
    account: params.fromAddress,
    chain,
    transport: custom(provider),
  });
  const publicClient = getCeloPublicClient(chainId, params.runtimeCfg?.rpcUrl);

  try {
    const hash = await walletClient.writeContract({
      address: contractAddress,
      abi: VERIFI_PREDICTION_MARKET_ABI,
      functionName: 'redeem',
      args: [BigInt(params.market.onChainMarketId)],
      account: params.fromAddress,
      chain,
    });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  } catch (err) {
    throw new Error(formatWalletExtensionError(err, params.providerName || 'EVM Wallet'));
  }
}
