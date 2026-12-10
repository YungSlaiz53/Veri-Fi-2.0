import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  formatEther,
  http,
  keccak256,
  parseAbi,
  parseEther,
  stringToBytes,
} from 'viem';
import type { CeloWalletBalances, EvmWalletProviderName } from '../types/verifi';
import { formatWalletExtensionError } from '../utils/walletErrors';

export const celoSepoliaChain = defineChain({
  id: 11142220,
  name: 'Celo Sepolia',
  nativeCurrency: {
    name: 'CELO',
    symbol: 'CELO',
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: ['https://forno.celo-sepolia.celo-testnet.org'],
    },
  },
  blockExplorers: {
    default: {
      name: 'Blockscout Celo Sepolia',
      url: 'https://celo-sepolia.blockscout.com',
    },
  },
  testnet: true,
});

export const celoMainnetChain = defineChain({
  id: 42220,
  name: 'Celo Mainnet',
  nativeCurrency: {
    name: 'CELO',
    symbol: 'CELO',
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: ['https://forno.celo.org'],
    },
  },
  blockExplorers: {
    default: {
      name: 'CeloScan',
      url: 'https://celoscan.io',
    },
  },
  testnet: false,
});

export const hardhatLocalChain = defineChain({
  id: 31337,
  name: 'Hardhat Local',
  nativeCurrency: {
    name: 'CELO',
    symbol: 'CELO',
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: ['http://127.0.0.1:8545'],
    },
  },
  testnet: true,
});

export interface Eip1193Provider {
  isMetaMask?: boolean;
  isValora?: boolean;
  isCelo?: boolean;
  providers?: Eip1193Provider[];
  request: (args: { method: string; params?: unknown[] | Record<string, unknown> }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

function readCeloClientEnv(viteKey: string, serverKey: string): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    if (metaEnv?.[viteKey]) return metaEnv[viteKey]!.trim();
  } catch {
    // Ignore in Node server context
  }
  if (typeof process !== 'undefined' && process.env?.[serverKey]) {
    return (process.env[serverKey] || '').trim();
  }
  return '';
}

export const CONFIGURED_CELO_NETWORK = readCeloClientEnv('VITE_CELO_NETWORK', 'CELO_NETWORK') || 'celo_sepolia';
export const CONFIGURED_CELO_ESCROW_ADDRESS = readCeloClientEnv(
  'VITE_CELO_ESCROW_CONTRACT_ADDRESS',
  'CELO_ESCROW_CONTRACT_ADDRESS'
);
export const CONFIGURED_CELO_MANAGER_ADDRESS = readCeloClientEnv(
  'VITE_CELO_CHALLENGE_MANAGER_ADDRESS',
  'CELO_CHALLENGE_MANAGER_ADDRESS'
);
export const CONFIGURED_CELO_AGENT_REGISTRY_ADDRESS = readCeloClientEnv(
  'VITE_CELO_AGENT_REGISTRY_ADDRESS',
  'CELO_AGENT_REGISTRY_ADDRESS'
);
export const CONFIGURED_CELO_MARKET_ADDRESS = readCeloClientEnv(
  'VITE_CELO_PREDICTION_MARKET_ADDRESS',
  'CELO_PREDICTION_MARKET_ADDRESS'
);

export const VERIFI_CHALLENGE_MANAGER_ABI = parseAbi([
  'function createChallenge(bytes32 challengeKey, address invitedOpponent, uint8 categoryId, string categoryLabel, string title, bytes32 rulesHash, uint64 deadline, uint8 verificationMode) external payable',
  'function acceptChallenge(bytes32 challengeKey) external payable',
  'function submitEvidence(bytes32 challengeKey, string evidenceUri, bytes32 evidenceHash) external',
  'function confirmMutualWinner(bytes32 challengeKey, address selectedWinner) external',
  'function proposeAiVerification(bytes32 challengeKey, address proposedWinner, string evidenceUri) external',
  'function finalizeAiProposal(bytes32 challengeKey) external',
  'function raiseDispute(bytes32 challengeKey, string reasonUri) external',
  'function resolveByVerifier(bytes32 challengeKey, address winner, string evidenceUri) external',
  'function cancelOpenChallenge(bytes32 challengeKey) external',
  'function claimExpiredRefund(bytes32 challengeKey) external',
  'function feeBps() external view returns (uint16)',
  'function challengeCount() external view returns (uint256)',
]);

export const VERIFI_ESCROW_ABI = parseAbi([
  'function totalLockedEscrowWei() external view returns (uint256)',
  'function accruedTreasuryFeesWei() external view returns (uint256)',
  'function treasury() external view returns (address)',
  'function getChallengeEscrow(bytes32 challengeKey) external view returns (address creator, address opponent, uint256 creatorStakeWei, uint256 opponentStakeWei, bool settled)',
]);

export const VERIFI_AGENT_REGISTRY_ABI = parseAbi([
  'function registerAgent(string agentURI_, address operationalWallet, string selfAgentId, bytes32 selfAttestationHash, uint32 categoryMask, uint256 maxPerTxWei, uint256 dailySpendingCapWei) external returns (uint256 agentId)',
  'function setAgentURI(uint256 agentId, string newURI) external',
  'function setAgentWallet(uint256 agentId, address newWallet) external',
  'function updateAgentCapabilities(uint256 agentId, uint32 categoryMask, uint256 maxPerTxWei, uint256 dailySpendingCapWei, bool active) external',
  'function giveFeedback(uint256 agentId, int128 value, uint8 valueDecimals, string tag1, string tag2, string feedbackURI, bytes32 feedbackHash) external',
  'function getSummary(uint256 agentId, string tag1, string tag2) external view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)',
  'function totalAgents() external view returns (uint256)',
  'function isAuthorizedVerifier(address wallet, uint8 categoryId) external view returns (bool)',
]);

export const VERIFI_PREDICTION_MARKET_ABI = parseAbi([
  'function createMarket(string title, string category, uint64 closingTime, uint16 feeBps, uint8 initialYesPct) external payable returns (uint256 marketId)',
  'function buySide(uint256 marketId, bool isYes) external payable',
  'function resolveMarket(uint256 marketId, bool winningOutcome, string evidenceUri) external',
  'function redeem(uint256 marketId) external',
  'function claimUnresolvedRefund(uint256 marketId) external',
  'function marketCount() external view returns (uint256)',
  'function getMarket(uint256 marketId) external view returns ((uint256 marketId, address creator, address authority, string title, string category, uint64 createdAt, uint64 closingTime, uint16 feeBps, uint256 yesPoolWei, uint256 noPoolWei, uint256 totalCollateralWei, uint256 netClaimablePoolWei, bool resolved, bool winningOutcome, string evidenceUri))',
  'function getPosition(uint256 marketId, address trader) external view returns ((uint256 yesStakeWei, uint256 noStakeWei, bool redeemed))',
]);

export function getChainDefinition(chainId?: number | null) {
  if (chainId === 42220) return celoMainnetChain;
  if (chainId === 31337) return hardhatLocalChain;
  return celoSepoliaChain;
}

export function resolveCeloRpcUrl(chainId?: number | null, rpcOverride?: string | null): string {
  const candidate = (rpcOverride || '').trim();
  if (candidate && (candidate.startsWith('https://') || candidate.startsWith('http://'))) {
    return candidate;
  }
  return getChainDefinition(chainId).rpcUrls.default.http[0];
}

export function getCeloPublicClient(chainId?: number | null, rpcOverride?: string | null) {
  const chain = getChainDefinition(chainId);
  return createPublicClient({
    chain,
    transport: http(resolveCeloRpcUrl(chainId, rpcOverride)),
  });
}

export function getCeloExplorerTxUrl(txHash: string, chainId = 11142220): string {
  if (chainId === 42220) {
    return `https://celoscan.io/tx/${txHash}`;
  }
  return `https://celo-sepolia.blockscout.com/tx/${txHash}`;
}

export function getCeloExplorerAddressUrl(address: string, chainId = 11142220): string {
  if (chainId === 42220) {
    return `https://celoscan.io/address/${address}`;
  }
  return `https://celo-sepolia.blockscout.com/address/${address}`;
}

export function shortenEvmAddress(address: string): string {
  if (!address) return '';
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function isSimulatedIdentifier(value?: string | null): boolean {
  if (!value) return true;
  const v = value.trim();
  return (
    v.startsWith('sim_') ||
    v.startsWith('SIM_') ||
    v.startsWith('0xSIM') ||
    v.startsWith('SIMULATED') ||
    v === 'SIMULATED_DEMO_WALLET'
  );
}

export function isSafeExplorerTarget(value?: string | null): boolean {
  if (!value) return false;
  const v = value.trim();
  if (isSimulatedIdentifier(v)) return false;
  if (v.startsWith('https://celoscan.io/') || v.startsWith('https://celo-sepolia.blockscout.com/')) {
    return true;
  }
  return /^0x[0-9a-fA-F]{40}$/.test(v) || /^0x[0-9a-fA-F]{64}$/.test(v);
}

export function deriveChallengeKey(challengeId: string): `0x${string}` {
  return keccak256(stringToBytes(challengeId));
}

export function hashRulesText(rules: string): `0x${string}` {
  return keccak256(stringToBytes(rules.trim()));
}

export function getInjectedEvmProviders(): Array<{
  name: EvmWalletProviderName;
  provider: Eip1193Provider;
}> {
  if (typeof window === 'undefined') return [];
  const win = window as unknown as {
    ethereum?: Eip1193Provider;
    celo?: Eip1193Provider;
  };
  const results: Array<{ name: EvmWalletProviderName; provider: Eip1193Provider }> = [];
  const eth = win.ethereum;

  if (eth?.providers && Array.isArray(eth.providers)) {
    for (const p of eth.providers) {
      if (p.isMetaMask) {
        results.push({ name: 'MetaMask', provider: p });
      } else if (p.isValora || p.isCelo) {
        results.push({ name: 'CeloWallet', provider: p });
      } else {
        results.push({ name: 'Injected', provider: p });
      }
    }
  } else if (eth) {
    const name: EvmWalletProviderName = eth.isMetaMask
      ? 'MetaMask'
      : eth.isValora || eth.isCelo
      ? 'CeloWallet'
      : 'Injected';
    results.push({ name, provider: eth });
  }

  if (win.celo && !results.some((r) => r.provider === win.celo)) {
    results.push({ name: 'CeloWallet', provider: win.celo });
  }

  return results;
}

export function detectEvmWalletProvider(
  preferred?: EvmWalletProviderName
): Eip1193Provider | null {
  const available = getInjectedEvmProviders();
  if (available.length === 0) return null;
  if (preferred) {
    const matched = available.find((a) => a.name === preferred);
    if (matched) return matched.provider;
  }
  return available[0].provider;
}

export async function connectEvmWallet(
  preferred?: EvmWalletProviderName
): Promise<{
  address: `0x${string}`;
  chainId: number;
  providerName: EvmWalletProviderName;
}> {
  const provider = detectEvmWalletProvider(preferred);
  if (!provider) {
    throw new Error(
      'No EVM wallet extension detected. Install MetaMask or a Celo-compatible browser wallet to connect.'
    );
  }
  try {
    const accounts = (await provider.request({
      method: 'eth_requestAccounts',
    })) as string[];
    const address = accounts?.[0];
    if (!address || !address.startsWith('0x')) {
      throw new Error('Wallet did not return an EVM account address.');
    }
    const chainHex = (await provider.request({ method: 'eth_chainId' })) as string;
    const chainId = Number.parseInt(chainHex, 16) || 11142220;
    const detectedName: EvmWalletProviderName = provider.isMetaMask
      ? 'MetaMask'
      : provider.isValora || provider.isCelo
      ? 'CeloWallet'
      : preferred || 'Injected';
    return {
      address: address as `0x${string}`,
      chainId,
      providerName: detectedName,
    };
  } catch (err) {
    throw new Error(formatWalletExtensionError(err, preferred || 'EVM Wallet'));
  }
}

export async function switchToCeloNetwork(
  targetChainId: 11142220 | 42220,
  preferred?: EvmWalletProviderName
): Promise<number> {
  const provider = detectEvmWalletProvider(preferred);
  if (!provider) {
    throw new Error('Connect an EVM wallet extension before switching Celo networks.');
  }
  const chain = getChainDefinition(targetChainId);
  const hexChainId = `0x${chain.id.toString(16)}`;
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChainId }],
    });
    return chain.id;
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err ? (err as { code?: number }).code : undefined;
    if (code === 4902) {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: hexChainId,
            chainName: chain.name,
            nativeCurrency: chain.nativeCurrency,
            rpcUrls: [...chain.rpcUrls.default.http],
            blockExplorerUrls: chain.blockExplorers?.default?.url
              ? [chain.blockExplorers.default.url]
              : undefined,
          },
        ],
      });
      return chain.id;
    }
    throw new Error(formatWalletExtensionError(err, preferred || 'EVM Wallet'));
  }
}

export async function signEvmOwnershipMessage(
  address: `0x${string}`,
  message: string,
  preferred?: EvmWalletProviderName
): Promise<`0x${string}`> {
  const provider = detectEvmWalletProvider(preferred);
  if (!provider) {
    throw new Error('EVM wallet provider is unavailable.');
  }
  try {
    const signature = (await provider.request({
      method: 'personal_sign',
      params: [message, address],
    })) as string;
    return signature as `0x${string}`;
  } catch (err) {
    throw new Error(formatWalletExtensionError(err, preferred || 'EVM Wallet'));
  }
}

export async function fetchCeloWalletBalances(
  address: string,
  chainId = 11142220,
  rpcOverride?: string | null
): Promise<CeloWalletBalances> {
  const client = getCeloPublicClient(chainId, rpcOverride);
  const wei = await client.getBalance({ address: address as `0x${string}` });
  const chain = getChainDefinition(chainId);
  return {
    celoWei: wei.toString(),
    celoFormatted: Number(formatEther(wei)),
    chainId,
    networkLabel: chain.name,
    lastFetchedAt: new Date().toISOString(),
  };
}

export async function sendNativeCeloTransfer(params: {
  fromAddress: `0x${string}`;
  toAddress: `0x${string}`;
  amountCelo: number;
  chainId: number;
  providerName?: EvmWalletProviderName;
  rpcOverride?: string | null;
}): Promise<`0x${string}`> {
  const provider = detectEvmWalletProvider(params.providerName);
  if (!provider) {
    throw new Error('EVM wallet extension not detected.');
  }
  const chain = getChainDefinition(params.chainId);
  const walletClient = createWalletClient({
    account: params.fromAddress,
    chain,
    transport: custom(provider),
  });
  const publicClient = getCeloPublicClient(params.chainId, params.rpcOverride);
  try {
    const hash = await walletClient.sendTransaction({
      account: params.fromAddress,
      to: params.toAddress,
      value: parseEther(params.amountCelo.toString()),
      chain,
    });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  } catch (err) {
    throw new Error(formatWalletExtensionError(err, params.providerName || 'EVM Wallet'));
  }
}

export async function executeOnChainChallengeCreate(params: {
  fromAddress: `0x${string}`;
  managerAddress: `0x${string}`;
  challengeId: string;
  invitedOpponent?: string;
  categoryId: number;
  categoryLabel: string;
  title: string;
  rules: string;
  stakeCelo: number;
  deadlineUnix: number;
  verificationMode: number;
  chainId: number;
  providerName?: EvmWalletProviderName;
  rpcOverride?: string | null;
}): Promise<`0x${string}`> {
  const provider = detectEvmWalletProvider(params.providerName);
  if (!provider) throw new Error('EVM wallet extension not detected.');
  const chain = getChainDefinition(params.chainId);
  const walletClient = createWalletClient({
    account: params.fromAddress,
    chain,
    transport: custom(provider),
  });
  const publicClient = getCeloPublicClient(params.chainId, params.rpcOverride);

  try {
    const hash = await walletClient.writeContract({
      address: params.managerAddress,
      abi: VERIFI_CHALLENGE_MANAGER_ABI,
      functionName: 'createChallenge',
      args: [
        deriveChallengeKey(params.challengeId),
        (params.invitedOpponent ||
          '0x0000000000000000000000000000000000000000') as `0x${string}`,
        params.categoryId,
        params.categoryLabel,
        params.title,
        hashRulesText(params.rules),
        BigInt(params.deadlineUnix),
        params.verificationMode,
      ],
      value: parseEther(params.stakeCelo.toString()),
      account: params.fromAddress,
      chain,
    });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  } catch (err) {
    throw new Error(formatWalletExtensionError(err, params.providerName || 'EVM Wallet'));
  }
}

export async function executeOnChainChallengeAccept(params: {
  fromAddress: `0x${string}`;
  managerAddress: `0x${string}`;
  challengeId: string;
  stakeCelo: number;
  chainId: number;
  providerName?: EvmWalletProviderName;
  rpcOverride?: string | null;
}): Promise<`0x${string}`> {
  const provider = detectEvmWalletProvider(params.providerName);
  if (!provider) throw new Error('EVM wallet extension not detected.');
  const chain = getChainDefinition(params.chainId);
  const walletClient = createWalletClient({
    account: params.fromAddress,
    chain,
    transport: custom(provider),
  });
  const publicClient = getCeloPublicClient(params.chainId, params.rpcOverride);

  try {
    const hash = await walletClient.writeContract({
      address: params.managerAddress,
      abi: VERIFI_CHALLENGE_MANAGER_ABI,
      functionName: 'acceptChallenge',
      args: [deriveChallengeKey(params.challengeId)],
      value: parseEther(params.stakeCelo.toString()),
      account: params.fromAddress,
      chain,
    });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  } catch (err) {
    throw new Error(formatWalletExtensionError(err, params.providerName || 'EVM Wallet'));
  }
}

export async function executeOnChainChallengeCancel(params: {
  fromAddress: `0x${string}`;
  managerAddress: `0x${string}`;
  challengeId: string;
  chainId: number;
  providerName?: EvmWalletProviderName;
  rpcOverride?: string | null;
}): Promise<`0x${string}`> {
  const provider = detectEvmWalletProvider(params.providerName);
  if (!provider) throw new Error('EVM wallet extension not detected.');
  const chain = getChainDefinition(params.chainId);
  const walletClient = createWalletClient({
    account: params.fromAddress,
    chain,
    transport: custom(provider),
  });
  const publicClient = getCeloPublicClient(params.chainId, params.rpcOverride);

  try {
    const hash = await walletClient.writeContract({
      address: params.managerAddress,
      abi: VERIFI_CHALLENGE_MANAGER_ABI,
      functionName: 'cancelOpenChallenge',
      args: [deriveChallengeKey(params.challengeId)],
      account: params.fromAddress,
      chain,
    });
    await publicClient.waitForTransactionReceipt({ hash });
    return hash;
  } catch (err) {
    throw new Error(formatWalletExtensionError(err, params.providerName || 'EVM Wallet'));
  }
}
