import { DEFAULT_APP_FEE_BPS, MAX_APP_FEE_BPS } from './escrowLogic';
import type { CeloNetworkKey } from '../types/verifi';

export const CELO_NETWORKS = {
  celo_sepolia: {
    key: 'celo_sepolia' as const,
    name: 'Celo Sepolia Testnet',
    chainId: 11142220,
    currencySymbol: 'CELO',
    rpcUrl: 'https://forno.celo-sepolia.celo-testnet.org',
    explorerUrl: 'https://celo-sepolia.blockscout.com',
    isTestnet: true,
  },
  celo_mainnet: {
    key: 'celo_mainnet' as const,
    name: 'Celo Mainnet',
    chainId: 42220,
    currencySymbol: 'CELO',
    rpcUrl: 'https://forno.celo.org',
    explorerUrl: 'https://celoscan.io',
    isTestnet: false,
  },
  hardhat_local: {
    key: 'hardhat_local' as const,
    name: 'Hardhat Local EVM',
    chainId: 31337,
    currencySymbol: 'CELO',
    rpcUrl: 'http://127.0.0.1:8545',
    explorerUrl: '',
    isTestnet: true,
  },
};

export interface EnvVariableDescriptor {
  key: string;
  tier: 'required_production' | 'optional_demo';
  configured: boolean;
  description: string;
  note?: string;
}

export interface PublicRuntimeConfig {
  appName: 'Veri-Fi';
  edition: 'Celo Edition';
  networkKey: CeloNetworkKey;
  networkName: string;
  chainId: number;
  explorerUrl: string;
  demoMode: boolean;
  demoModeExplicit: boolean;
  celoAdapterMode: 'live' | 'simulated';
  appFeeBps: number;
  services: {
    celoRpc: {
      configured: boolean;
      url: string | null;
      chainId: number;
      networkName: string;
      reason?: string;
    };
    escrowContract: {
      configured: boolean;
      escrowAddress: string | null;
      challengeManagerAddress: string | null;
      treasuryAddress: string | null;
      reason?: string;
    };
    agentRegistry: {
      configured: boolean;
      address: string | null;
      selfAgentApiUrl: string;
      selfRegistryAddress: string | null;
      reason?: string;
    };
    predictionMarket: {
      configured: boolean;
      address: string | null;
      reason?: string;
    };
    sportsData: {
      configured: boolean;
      mode: 'live_api' | 'demo_sample';
      reason?: string;
    };
    geminiAi: {
      configured: boolean;
      mode: 'live_gemini' | 'demo_offline' | 'unconfigured';
      reason?: string;
    };
  };
  notices: string[];
  envChecklist: EnvVariableDescriptor[];
}

export interface ResolvedVeriFiEnvConfig {
  publicConfig: PublicRuntimeConfig;
  secrets: {
    geminiApiKey: string | null;
    sportsDataApiKey: string | null;
    sportsDataApiUrl: string | null;
    adminUsername: string;
    adminPassword: string;
    appUrl: string | null;
  };
}

const EVM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

export function isValidEvmAddress(value: string | undefined | null): value is `0x${string}` {
  if (!value) return false;
  return EVM_ADDRESS_REGEX.test(value.trim());
}

export function sanitizeOptionalEnv(
  value: string | undefined | null,
  placeholders: string[] = []
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (placeholders.includes(trimmed)) return null;
  return trimmed;
}

export function resolveCeloNetworkSelection(rawNetwork: string | null): keyof typeof CELO_NETWORKS {
  const norm = (rawNetwork || '').trim().toLowerCase();
  if (norm === 'mainnet' || norm === 'celo_mainnet' || norm === '42220') {
    return 'celo_mainnet';
  }
  if (norm === 'local' || norm === 'hardhat' || norm === 'hardhat_local' || norm === '31337') {
    return 'hardhat_local';
  }
  return 'celo_sepolia';
}

export function validateCeloRpcUrl(
  rawUrl: string | null,
  fallbackUrl: string
): {
  configured: boolean;
  url: string;
  reason?: string;
} {
  if (!rawUrl) {
    return {
      configured: true,
      url: fallbackUrl,
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      configured: false,
      url: fallbackUrl,
      reason: 'CELO_RPC_URL is not a valid HTTP/HTTPS URL; falling back to official Celo RPC.',
    };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      configured: false,
      url: fallbackUrl,
      reason: 'CELO_RPC_URL must use http:// or https://.',
    };
  }
  return {
    configured: true,
    url: rawUrl,
  };
}

export function resolveVeriFiEnvConfig(
  env: Record<string, string | undefined>
): ResolvedVeriFiEnvConfig {
  const demoFlagRaw = env.DEMO_MODE?.trim().toLowerCase();
  const demoModeExplicit = demoFlagRaw === 'true' || demoFlagRaw === 'false';

  const selectedKey = resolveCeloNetworkSelection(sanitizeOptionalEnv(env.CELO_NETWORK));
  const netDef = CELO_NETWORKS[selectedKey];

  const rawRpcOverride =
    sanitizeOptionalEnv(env.CELO_RPC_URL) ||
    (selectedKey === 'celo_mainnet'
      ? sanitizeOptionalEnv(env.CELO_MAINNET_RPC_URL)
      : selectedKey === 'celo_sepolia'
      ? sanitizeOptionalEnv(env.CELO_SEPOLIA_RPC_URL)
      : null);

  const rpcCheck = validateCeloRpcUrl(rawRpcOverride, netDef.rpcUrl);

  const rawEscrow = sanitizeOptionalEnv(env.CELO_ESCROW_CONTRACT_ADDRESS);
  const rawManager = sanitizeOptionalEnv(env.CELO_CHALLENGE_MANAGER_ADDRESS);
  const rawRegistry = sanitizeOptionalEnv(env.CELO_AGENT_REGISTRY_ADDRESS);
  const rawMarket = sanitizeOptionalEnv(env.CELO_PREDICTION_MARKET_ADDRESS);
  const rawTreasury = sanitizeOptionalEnv(env.CELO_TREASURY_ADDRESS);
  const rawSelfRegistry = sanitizeOptionalEnv(env.SELF_AGENT_REGISTRY_ADDRESS);

  const validEscrow = isValidEvmAddress(rawEscrow) ? rawEscrow.trim() : null;
  const validManager = isValidEvmAddress(rawManager) ? rawManager.trim() : null;
  const validRegistry = isValidEvmAddress(rawRegistry) ? rawRegistry.trim() : null;
  const validMarket = isValidEvmAddress(rawMarket) ? rawMarket.trim() : null;
  const validTreasury = isValidEvmAddress(rawTreasury) ? rawTreasury.trim() : null;
  const validSelfRegistry = isValidEvmAddress(rawSelfRegistry) ? rawSelfRegistry.trim() : null;

  const escrowConfigured = rpcCheck.configured && Boolean(validEscrow) && Boolean(validManager);
  let escrowReason: string | undefined;
  if (!validEscrow || !validManager) {
    escrowReason =
      'CELO_ESCROW_CONTRACT_ADDRESS or CELO_CHALLENGE_MANAGER_ADDRESS is not configured. Using Simulated Celo Adapter until deployed.';
  } else if (!validTreasury) {
    escrowReason =
      'CELO_TREASURY_ADDRESS is unset; fee withdrawal previews default to simulated treasury accounting.';
  }

  const pmConfigured = rpcCheck.configured && Boolean(validMarket);
  const pmReason = pmConfigured
    ? undefined
    : 'CELO_PREDICTION_MARKET_ADDRESS is not configured. Showing Simulated Gaussian pm-AMM DEMO markets.';

  const registryConfigured = rpcCheck.configured && Boolean(validRegistry);
  const registryReason = registryConfigured
    ? undefined
    : 'CELO_AGENT_REGISTRY_ADDRESS is not configured. AI Agent Registry & Verification Engine run in DEMO / Local mode.';

  const celoAdapterMode = escrowConfigured ? 'live' : 'simulated';
  const networkKey: CeloNetworkKey = escrowConfigured ? selectedKey : 'simulated';

  const demoMode =
    demoFlagRaw === 'true'
      ? true
      : demoFlagRaw === 'false'
      ? celoAdapterMode === 'simulated'
      : true;

  const parsedFeeBps = Number(env.APP_FEE_BPS ?? DEFAULT_APP_FEE_BPS);
  const appFeeBps =
    Number.isInteger(parsedFeeBps) && parsedFeeBps >= 0 && parsedFeeBps <= MAX_APP_FEE_BPS
      ? parsedFeeBps
      : DEFAULT_APP_FEE_BPS;

  const geminiApiKey = sanitizeOptionalEnv(env.GEMINI_API_KEY, ['MY_GEMINI_API_KEY']);
  const sportsDataApiKey = sanitizeOptionalEnv(env.SPORTS_DATA_API_KEY);
  const sportsDataApiUrl = sanitizeOptionalEnv(env.SPORTS_DATA_API_URL);
  const appUrl = sanitizeOptionalEnv(env.APP_URL, ['MY_APP_URL']);
  const selfAgentApiUrl =
    sanitizeOptionalEnv(env.SELF_AGENT_API_URL) || 'https://agent-api.self.xyz';

  const geminiMode = geminiApiKey
    ? 'live_gemini'
    : demoMode
    ? 'demo_offline'
    : 'unconfigured';

  const notices: string[] = [];
  if (celoAdapterMode === 'simulated') {
    notices.push(
      `Simulated Celo Adapter is active (${netDef.name} contracts are not configured yet). Balances and trades are labeled DEMO CELO / SIMULATED and never misrepresented as live on-chain txs.`
    );
  }
  if (!pmConfigured) {
    notices.push(
      'CELO_PREDICTION_MARKET_ADDRESS is unconfigured — prediction markets operate with Simulated Gaussian pm-AMM in DEMO MODE.'
    );
  }
  if (!sportsDataApiKey) {
    notices.push(
      'SPORTS_DATA_API_KEY is not configured — Sports section displays clearly labeled sample fixtures.'
    );
  }
  if (!geminiApiKey) {
    notices.push(
      'GEMINI_API_KEY is not configured — VeriBot and AI verification plugins operate in deterministic offline mode.'
    );
  }

  const envChecklist: EnvVariableDescriptor[] = [
    {
      key: 'DEMO_MODE',
      tier: 'optional_demo',
      configured: Boolean(demoFlagRaw),
      description: 'Enables Demo Mode with simulated CELO balances, sample markets, and offline fallbacks.',
      note: demoMode ? 'Active (true)' : 'Disabled (false)',
    },
    {
      key: 'CELO_NETWORK',
      tier: 'optional_demo',
      configured: Boolean(env.CELO_NETWORK),
      description: 'Target Celo network: celo_sepolia (11142220), celo_mainnet (42220), or hardhat_local (31337).',
      note: netDef.name,
    },
    {
      key: 'CELO_RPC_URL',
      tier: 'required_production',
      configured: rpcCheck.configured,
      description: 'Celo JSON-RPC endpoint (defaults to official Forno RPC for selected network).',
      note: rpcCheck.url,
    },
    {
      key: 'CELO_ESCROW_CONTRACT_ADDRESS',
      tier: 'required_production',
      configured: Boolean(validEscrow),
      description: 'Deployed VeriFiEscrow Solidity contract address on Celo.',
    },
    {
      key: 'CELO_CHALLENGE_MANAGER_ADDRESS',
      tier: 'required_production',
      configured: Boolean(validManager),
      description: 'Deployed VeriFiChallengeManager Solidity contract address on Celo.',
    },
    {
      key: 'CELO_AGENT_REGISTRY_ADDRESS',
      tier: 'optional_demo',
      configured: Boolean(validRegistry),
      description: 'Deployed VeriFiAgentRegistry (ERC-8004) Solidity contract address on Celo.',
    },
    {
      key: 'CELO_PREDICTION_MARKET_ADDRESS',
      tier: 'optional_demo',
      configured: Boolean(validMarket),
      description: 'Deployed VeriFiPredictionMarket Solidity contract address on Celo.',
    },
    {
      key: 'CELO_TREASURY_ADDRESS',
      tier: 'required_production',
      configured: Boolean(validTreasury),
      description: 'EVM Treasury address receiving disclosed 2% App Fee.',
    },
    {
      key: 'APP_FEE_BPS',
      tier: 'optional_demo',
      configured: Boolean(env.APP_FEE_BPS),
      description: 'App Fee in basis points (defaults to 200 = 2.00%, capped at 500 = 5.00%).',
    },
    {
      key: 'GEMINI_API_KEY',
      tier: 'required_production',
      configured: Boolean(geminiApiKey),
      description: 'Server-side Gemini API key for VeriBot and AI verification analysis.',
    },
  ];

  return {
    publicConfig: {
      appName: 'Veri-Fi',
      edition: 'Celo Edition',
      networkKey,
      networkName: netDef.name,
      chainId: netDef.chainId,
      explorerUrl: netDef.explorerUrl,
      demoMode,
      demoModeExplicit,
      celoAdapterMode,
      appFeeBps,
      services: {
        celoRpc: {
          configured: rpcCheck.configured,
          url: rpcCheck.url,
          chainId: netDef.chainId,
          networkName: netDef.name,
          reason: rpcCheck.reason,
        },
        escrowContract: {
          configured: escrowConfigured,
          escrowAddress: validEscrow,
          challengeManagerAddress: validManager,
          treasuryAddress: validTreasury,
          reason: escrowReason,
        },
        agentRegistry: {
          configured: registryConfigured,
          address: validRegistry,
          selfAgentApiUrl,
          selfRegistryAddress: validSelfRegistry,
          reason: registryReason,
        },
        predictionMarket: {
          configured: pmConfigured,
          address: validMarket,
          reason: pmReason,
        },
        sportsData: {
          configured: Boolean(sportsDataApiKey),
          mode: sportsDataApiKey ? 'live_api' : 'demo_sample',
          reason: sportsDataApiKey
            ? undefined
            : 'SPORTS_DATA_API_KEY not configured — displaying labeled DEMO sample sports fixtures.',
        },
        geminiAi: {
          configured: Boolean(geminiApiKey),
          mode: geminiMode,
          reason: geminiApiKey
            ? undefined
            : demoMode
            ? 'GEMINI_API_KEY not configured — VeriBot operates in DEMO / Offline Assistant mode.'
            : 'GEMINI_API_KEY is required on the server to enable VeriBot AI.',
        },
      },
      notices,
      envChecklist,
    },
    secrets: {
      geminiApiKey,
      sportsDataApiKey,
      sportsDataApiUrl,
      adminUsername: sanitizeOptionalEnv(env.ADMIN_USERNAME) || 'ADMIN01',
      adminPassword: sanitizeOptionalEnv(env.ADMIN_PASSWORD) || '1234567890',
      appUrl,
    },
  };
}
