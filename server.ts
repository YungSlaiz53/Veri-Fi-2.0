import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { isAddress, verifyMessage } from 'viem';
import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';
import {
  calculateWithdrawalBreakdown,
  validateInternalTransfer,
} from './src/utils/escrowLogic';
import { resolveVeriFiEnvConfig } from './src/utils/envConfig';
import {
  createDemoPredictionMarkets,
  deriveSimulatedEscrowContract,
  generateDemoVeriBotReply,
} from './src/utils/simulatedCeloAdapter';
import {
  deriveChallengeKey,
  fetchCeloWalletBalances,
  getCeloExplorerAddressUrl,
  getCeloExplorerTxUrl,
  getCeloPublicClient,
} from './src/lib/celo';
import {
  buildErc8004Manifest,
  loadAgentStore,
  recordNewAgentRegistration,
  runVerificationEvaluation,
  saveAgentStore,
} from './src/lib/agentService';
import { DEMO_SPORTS_FIXTURES } from './src/lib/seedData';
import { LocalAuthStore, SessionTokenAuthority } from './src/utils/localAuthStore';
import type { ActiveCategoryId, AgentCapabilityId, VerificationLogEntry } from './src/types/verifi';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const envConfig = resolveVeriFiEnvConfig(process.env);
const { publicConfig, secrets } = envConfig;
const APP_FEE_BPS = publicConfig.appFeeBps;

const celoPublicClient = getCeloPublicClient(
  publicConfig.chainId,
  publicConfig.services.celoRpc.url
);

if (publicConfig.demoMode) {
  console.log(
    `[Veri-Fi Celo Edition] DEMO_MODE=true | Celo Adapter=${publicConfig.celoAdapterMode} (${publicConfig.networkName}) | Sports=${publicConfig.services.sportsData.mode} | VeriBot=${publicConfig.services.geminiAi.mode}`
  );
}

// Server-side idempotency & replay protection stores
const processedTxHashes = new Set<string>();
const processedIdempotencyKeys = new Set<string>();

function rateLimit(maxRequests = 90, windowMs = 60_000) {
  const bucketMap = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const record = bucketMap.get(ip);
    if (!record || now > record.resetAt) {
      bucketMap.set(ip, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (record.count >= maxRequests) {
      return res.status(429).json({ error: 'Rate limit exceeded. Please wait before retrying.' });
    }
    record.count += 1;
    return next();
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', rateLimit());

  // --- Security Headers ---
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // --- Health, Runtime Config & Category Enforcement ---
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      app: 'Veri-Fi',
      edition: 'Celo Edition',
      networkKey: publicConfig.networkKey,
      networkName: publicConfig.networkName,
      chainId: publicConfig.chainId,
      demoMode: publicConfig.demoMode,
      celoAdapterMode: publicConfig.celoAdapterMode,
      appFeeBps: APP_FEE_BPS,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/config/status', (_req, res) => {
    res.json(publicConfig);
  });

  app.get('/api/categories/status', (_req, res) => {
    res.json({
      categories: {
        sports: { enabled: true, comingSoon: false },
        location: { enabled: true, comingSoon: false },
        truth_or_dare: { enabled: true, comingSoon: false },
        movie_predictions: { enabled: true, comingSoon: false },
        chess_games: { enabled: true, comingSoon: false },
        coding: { enabled: true, comingSoon: false },
        skill: { enabled: true, comingSoon: false },
        fitness: { enabled: true, comingSoon: false },
        general_knowledge: { enabled: true, comingSoon: false },
        other: { enabled: true, comingSoon: false },
        casino: { enabled: false, comingSoon: true },
        poker: { enabled: false, comingSoon: true },
      },
    });
  });

  // Strict backend block for Casino & Poker routes
  app.all('/api/casino*', (_req, res) => {
    res.status(403).json({
      error: 'Casino is Coming Soon and strictly disabled on both frontend and backend.',
      code: 'CATEGORY_DISABLED',
    });
  });

  app.all('/api/poker*', (_req, res) => {
    res.status(403).json({
      error: 'Poker is Coming Soon and strictly disabled on both frontend and backend.',
      code: 'CATEGORY_DISABLED',
    });
  });

  // --- Admin Portal Login ---
  const adminLoginSchema = z.object({
    username: z.string().min(1).max(64),
    password: z.string().min(1).max(128),
  });

  function timingSafeStringEqual(a: string, b: string): boolean {
    const hashA = crypto.createHash('sha256').update(a).digest();
    const hashB = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(hashA, hashB);
  }

  app.post('/api/admin/login', rateLimit(20, 60_000), (req, res) => {
    const parsed = adminLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid admin credentials payload.' });
    }
    const expectedUser = secrets.adminUsername;
    const expectedPass = secrets.adminPassword;
    const userOk = timingSafeStringEqual(parsed.data.username.trim(), expectedUser);
    const passOk = timingSafeStringEqual(parsed.data.password, expectedPass);
    if (!userOk || !passOk) {
      return res.status(401).json({ error: 'Invalid administrator login or password.' });
    }
    return res.json({
      ok: true,
      adminUsername: expectedUser,
      adminEmail: 'blessedogle52@gmail.com',
    });
  });

  // --- App-Level Gmail + Password & RFC 6238 Authenticator (TOTP) Auth ---
  const localAuthStore = new LocalAuthStore(
    path.join(os.tmpdir(), 'verifi_app_local_accounts.json')
  );
  const sessionAuthority = new SessionTokenAuthority(process.env.AUTH_SESSION_SECRET);

  function extractBearerSession(req: Request): { uid: string; gmail: string } | null {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    return sessionAuthority.verify(token);
  }

  const localRegisterSchema = z.object({
    name: z.string().min(2).max(64),
    nickname: z.string().min(2).max(32),
    gmail: z.string().email().max(254),
    password: z.string().min(6).max(128),
    referralCode: z.string().max(24).optional(),
    location: z.string().min(2).max(16),
  });

  const localLoginSchema = z.object({
    gmail: z.string().email().max(254),
    password: z.string().min(6).max(128),
  });

  app.post('/api/auth/local/register', rateLimit(25, 60_000), (req, res) => {
    const parsed = localRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please complete all required registration fields.' });
    }
    const result = localAuthStore.register(parsed.data);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    const sessionToken = sessionAuthority.issue(result.account.uid, result.account.gmail);
    return res.json({
      ok: true,
      mode: 'app_local_auth',
      account: result.account,
      sessionToken,
    });
  });

  app.post('/api/auth/local/login', rateLimit(25, 60_000), (req, res) => {
    const parsed = localLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Enter a valid Gmail and password.' });
    }
    const result = localAuthStore.login(parsed.data.gmail, parsed.data.password);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    const sessionToken = sessionAuthority.issue(result.account.uid, result.account.gmail);
    return res.json({
      ok: true,
      mode: 'app_local_auth',
      account: result.account,
      sessionToken,
    });
  });

  app.get('/api/auth/local/me', (req, res) => {
    const session = extractBearerSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const account = localAuthStore.getAccountByUid(session.uid);
    if (!account) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    return res.json({ ok: true, account });
  });

  app.post('/api/auth/local/password', rateLimit(15, 60_000), (req, res) => {
    const session = extractBearerSession(req);
    if (!session) {
      return res.status(401).json({
        error: 'Sign in again to verify your session before changing your password.',
      });
    }
    const parsed = z.object({ newPassword: z.string().min(6).max(128) }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    }
    const result = localAuthStore.updatePasswordByUid(session.uid, parsed.data.newPassword);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({ ok: true });
  });

  app.get('/api/auth/authenticator/status', rateLimit(30, 60_000), (req, res) => {
    const gmail = typeof req.query.gmail === 'string' ? req.query.gmail : '';
    const status = localAuthStore.getAuthenticatorStatus(gmail);
    if (!status.ok) {
      return res.status(status.status).json({ error: status.error });
    }
    return res.json(status);
  });

  app.post('/api/auth/authenticator/begin-register', rateLimit(20, 60_000), (req, res) => {
    const parsed = localRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please complete all required registration fields.' });
    }
    const result = localAuthStore.beginAuthenticatorRegistration(parsed.data);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json(result);
  });

  app.post('/api/auth/authenticator/complete-register', rateLimit(20, 60_000), (req, res) => {
    const parsed = z
      .object({
        enrollmentToken: z.string().min(16).max(128),
        code: z.string().min(6).max(12),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Enter the 6-digit authenticator verification code.' });
    }
    const result = localAuthStore.completeAuthenticatorRegistration(
      parsed.data.enrollmentToken,
      parsed.data.code
    );
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    const sessionToken = sessionAuthority.issue(result.account.uid, result.account.gmail);
    return res.json({
      ok: true,
      mode: 'app_authenticator',
      account: result.account,
      sessionToken,
    });
  });

  app.post('/api/auth/authenticator/login', rateLimit(15, 60_000), (req, res) => {
    const parsed = z
      .object({
        gmail: z.string().email().max(254),
        code: z.string().min(6).max(12),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Enter a valid Gmail and 6-digit authenticator code.' });
    }
    const result = localAuthStore.loginWithAuthenticator(parsed.data.gmail, parsed.data.code);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    const sessionToken = sessionAuthority.issue(result.account.uid, result.account.gmail);
    return res.json({
      ok: true,
      mode: 'app_authenticator',
      account: result.account,
      sessionToken,
    });
  });

  app.post('/api/auth/authenticator/link-password-account', rateLimit(15, 60_000), (req, res) => {
    const parsed = localLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Enter your Gmail and password to link Veri-Fi Authenticator.',
      });
    }
    const result = localAuthStore.beginAuthenticatorSetupForPasswordAccount(
      parsed.data.gmail,
      parsed.data.password
    );
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    const sessionToken = sessionAuthority.issue(result.account.uid, result.account.gmail);
    return res.json({
      ok: true,
      account: result.account,
      sessionToken,
      secretGrouped: result.secretGrouped,
      otpauthUri: result.otpauthUri,
    });
  });

  app.post('/api/auth/authenticator/setup', rateLimit(20, 60_000), (req, res) => {
    const session = extractBearerSession(req);
    if (!session) {
      return res.status(401).json({
        error: 'Sign in with your Gmail & password or Authenticator first.',
      });
    }
    const result = localAuthStore.beginAuthenticatorSetupByUid(session.uid);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json(result);
  });

  app.post('/api/auth/authenticator/confirm', rateLimit(20, 60_000), (req, res) => {
    const session = extractBearerSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required to activate Authenticator.' });
    }
    const parsed = z.object({ code: z.string().min(6).max(12) }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Enter the 6-digit authenticator verification code.' });
    }
    const result = localAuthStore.confirmAuthenticatorSetupByUid(session.uid, parsed.data.code);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({ ok: true, account: result.account });
  });

  app.post('/api/auth/authenticator/disable', rateLimit(15, 60_000), (req, res) => {
    const session = extractBearerSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required to disable Authenticator.' });
    }
    const parsed = z
      .object({
        code: z.string().min(6).max(12).optional(),
        password: z.string().min(6).max(128).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success || (!parsed.data.code && !parsed.data.password)) {
      return res.status(400).json({ error: 'Provide your current 6-digit code or password.' });
    }
    const result = localAuthStore.disableAuthenticatorByUid(session.uid, parsed.data);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({ ok: true, account: result.account });
  });

  // --- Celo EVM Network, Wallet & Escrow Endpoints ---
  app.get('/api/celo/network-info', async (_req, res) => {
    const basePayload = {
      edition: 'Celo Edition',
      networkKey: publicConfig.networkKey,
      networkName: publicConfig.networkName,
      chainId: publicConfig.chainId,
      demoMode: publicConfig.demoMode,
      adapterMode: publicConfig.celoAdapterMode,
      rpcConfigured: publicConfig.services.celoRpc.configured,
      rpcUrl: publicConfig.services.celoRpc.url,
      escrowConfigured: publicConfig.services.escrowContract.configured,
      escrowAddress: publicConfig.services.escrowContract.escrowAddress,
      challengeManagerAddress: publicConfig.services.escrowContract.challengeManagerAddress,
      treasuryAddress: publicConfig.services.escrowContract.treasuryAddress,
      agentRegistryAddress: publicConfig.services.agentRegistry.address,
      predictionMarketAddress: publicConfig.services.predictionMarket.address,
      appFeeBps: APP_FEE_BPS,
      explorerBaseUrl: publicConfig.explorerUrl,
      notices: publicConfig.notices,
    };

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const blockNumber = await Promise.race([
        celoPublicClient.getBlockNumber(),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener('abort', () => reject(new Error('RPC timeout')));
        }),
      ]);
      clearTimeout(timeout);
      return res.json({
        ...basePayload,
        online: true,
        simulated: publicConfig.celoAdapterMode === 'simulated',
        blockNumber: blockNumber.toString(),
      });
    } catch {
      return res.json({
        ...basePayload,
        online: false,
        simulated: true,
        blockNumber: null,
      });
    }
  });

  const verifyCeloWalletSchema = z.object({
    address: z.string().refine((v) => isAddress(v), 'Invalid EVM address.'),
    message: z.string().min(4).max(500),
    signature: z.string().regex(/^0x[0-9a-fA-F]+$/, 'Invalid EIP-191 hex signature.'),
  });

  app.post('/api/celo/verify-wallet', async (req, res) => {
    const parsed = verifyCeloWalletSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid EVM wallet verification payload.' });
    }
    try {
      const valid = await verifyMessage({
        address: parsed.data.address as `0x${string}`,
        message: parsed.data.message,
        signature: parsed.data.signature as `0x${string}`,
      });
      if (!valid) {
        return res
          .status(401)
          .json({ verified: false, error: 'Invalid EIP-191 EVM wallet signature.' });
      }
      return res.json({
        verified: true,
        address: parsed.data.address,
        chainId: publicConfig.chainId,
      });
    } catch (err) {
      return res.status(400).json({
        verified: false,
        error: err instanceof Error ? err.message : 'Failed to verify EVM signature.',
      });
    }
  });

  const deriveEscrowSchema = z.object({
    challengeId: z.string().min(1).max(64),
  });

  app.post('/api/celo/derive-escrow', (req, res) => {
    const parsed = deriveEscrowSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid challengeId for escrow derivation.' });
    }
    const escrowAddress = publicConfig.services.escrowContract.escrowAddress;
    const challengeManagerAddress =
      publicConfig.services.escrowContract.challengeManagerAddress;

    if (publicConfig.celoAdapterMode === 'simulated' || !escrowAddress || !challengeManagerAddress) {
      return res.json(deriveSimulatedEscrowContract(parsed.data.challengeId));
    }

    const challengeKey = deriveChallengeKey(parsed.data.challengeId);
    return res.json({
      simulated: false,
      escrowAddress,
      challengeManagerAddress,
      challengeKey,
      chainId: publicConfig.chainId,
      explorerAddressUrl: getCeloExplorerAddressUrl(escrowAddress, publicConfig.chainId),
    });
  });

  const verifyCeloTxSchema = z.object({
    txHash: z.string().min(10).max(128),
    chainId: z.number().int().optional(),
    idempotencyKey: z.string().min(8).max(128).optional(),
  });

  app.post('/api/celo/verify-transaction', async (req, res) => {
    const parsed = verifyCeloTxSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid Celo transaction hash payload.' });
    }
    const { txHash, idempotencyKey } = parsed.data;
    const chainId = parsed.data.chainId || publicConfig.chainId;

    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash) || txHash.startsWith('0xSIM_')) {
      return res.status(400).json({
        verified: false,
        status: 'simulated',
        error:
          'Simulated hashes or malformed hashes cannot be verified as confirmed Celo transactions.',
      });
    }
    if (processedTxHashes.has(txHash.toLowerCase())) {
      return res.status(409).json({
        verified: false,
        error: 'Transaction hash has already been processed (duplicate deposit prevented).',
      });
    }
    if (idempotencyKey && processedIdempotencyKeys.has(idempotencyKey)) {
      return res.status(409).json({
        verified: false,
        error: 'Duplicate idempotency key detected.',
      });
    }

    try {
      const client = getCeloPublicClient(chainId, publicConfig.services.celoRpc.url);
      const receipt = await client.getTransactionReceipt({
        hash: txHash as `0x${string}`,
      });

      if (!receipt) {
        return res.status(404).json({
          verified: false,
          status: 'not_found_or_pending',
          error: 'Transaction receipt not found on Celo yet.',
          explorerUrl: getCeloExplorerTxUrl(txHash, chainId),
        });
      }

      if (receipt.status !== 'success') {
        return res.status(400).json({
          verified: false,
          status: 'failed',
          error: 'Transaction reverted on-chain on Celo.',
          explorerUrl: getCeloExplorerTxUrl(txHash, chainId),
        });
      }

      processedTxHashes.add(txHash.toLowerCase());
      if (idempotencyKey) {
        processedIdempotencyKeys.add(idempotencyKey);
      }

      return res.json({
        verified: true,
        status: 'confirmed',
        blockNumber: receipt.blockNumber.toString(),
        txHash,
        chainId,
        explorerUrl: getCeloExplorerTxUrl(txHash, chainId),
      });
    } catch (err) {
      return res.status(502).json({
        verified: false,
        error:
          err instanceof Error
            ? `Celo RPC verification failed: ${err.message}`
            : 'Celo RPC unavailable.',
      });
    }
  });

  // --- Celo Prediction Markets & Gaussian pm-AMM (with DEMO MODE Adapter) ---
  let cachedOnChainMarkets: {
    fetchedAt: number;
    marketCount: number;
    markets: unknown[];
  } | null = null;

  app.get('/api/markets/onchain', async (req, res) => {
    const pmCfg = publicConfig.services.predictionMarket;
    const rpcUrl = publicConfig.services.celoRpc.url;

    if (!pmCfg.configured || !pmCfg.address) {
      const demoMarkets = createDemoPredictionMarkets();
      return res.json({
        online: false,
        adapterMode: 'simulated',
        demoMode: publicConfig.demoMode,
        isSampleData: true,
        cached: false,
        contractAddress: pmCfg.address,
        chainId: publicConfig.chainId,
        marketCount: demoMarkets.length,
        markets: demoMarkets,
        notice: pmCfg.reason || 'Using simulated Gaussian pm-AMM DEMO markets on Celo.',
      });
    }

    const force = req.query.force === '1';
    const now = Date.now();
    if (!force && cachedOnChainMarkets && now - cachedOnChainMarkets.fetchedAt < 15_000) {
      return res.json({
        online: true,
        adapterMode: 'live',
        demoMode: publicConfig.demoMode,
        isSampleData: false,
        cached: true,
        contractAddress: pmCfg.address,
        chainId: publicConfig.chainId,
        marketCount: cachedOnChainMarkets.marketCount,
        markets: cachedOnChainMarkets.markets,
      });
    }

    try {
      const { fetchLiveCeloMarkets } = await import('./src/lib/pmAmm');
      const live = await fetchLiveCeloMarkets(14, {
        contractAddress: pmCfg.address,
        chainId: publicConfig.chainId,
        rpcUrl,
      });
      cachedOnChainMarkets = {
        fetchedAt: Date.now(),
        marketCount: live.marketCount,
        markets: live.markets,
      };
      return res.json({
        online: true,
        adapterMode: 'live',
        demoMode: publicConfig.demoMode,
        isSampleData: false,
        cached: false,
        contractAddress: pmCfg.address,
        chainId: publicConfig.chainId,
        marketCount: live.marketCount,
        markets: live.markets,
      });
    } catch (err) {
      if (publicConfig.demoMode) {
        const demoMarkets = createDemoPredictionMarkets();
        return res.json({
          online: false,
          adapterMode: 'simulated',
          demoMode: true,
          isSampleData: true,
          cached: false,
          contractAddress: pmCfg.address,
          chainId: publicConfig.chainId,
          marketCount: demoMarkets.length,
          markets: demoMarkets,
          notice: 'Celo RPC unreachable — displaying clearly labeled DEMO sample markets.',
        });
      }
      return res.status(502).json({
        online: false,
        adapterMode: 'live',
        contractAddress: pmCfg.address,
        chainId: publicConfig.chainId,
        marketCount: cachedOnChainMarkets?.marketCount ?? 0,
        markets: cachedOnChainMarkets?.markets ?? [],
        error:
          err instanceof Error
            ? `Celo Prediction Market RPC read failed: ${err.message}`
            : 'Celo RPC unavailable.',
      });
    }
  });

  app.get('/api/markets/wallet-balances/:address', async (req, res) => {
    const rawAddr = req.params.address;
    if (!isAddress(rawAddr)) {
      return res.status(400).json({ ok: false, error: 'Invalid EVM address.' });
    }
    try {
      const balances = await fetchCeloWalletBalances(
        rawAddr,
        publicConfig.chainId,
        publicConfig.services.celoRpc.url
      );
      return res.json({
        ok: true,
        adapterMode: publicConfig.celoAdapterMode,
        simulated: publicConfig.celoAdapterMode === 'simulated',
        address: rawAddr,
        balances,
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to read Celo wallet balance.',
      });
    }
  });

  app.post('/api/markets/verify-tx', async (req, res) => {
    const parsed = z.object({ txHash: z.string().min(10).max(128) }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ verified: false, error: 'Invalid transaction hash.' });
    }
    const { txHash } = parsed.data;
    const marketContract = publicConfig.services.predictionMarket.address;

    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash) || txHash.startsWith('0xSIM_') || !marketContract) {
      return res.status(400).json({
        verified: false,
        status: 'simulated',
        error:
          'Simulated trades or unconfigured Prediction Market contracts cannot be verified as live Celo transactions.',
      });
    }

    if (processedTxHashes.has(txHash.toLowerCase())) {
      return res.status(409).json({
        verified: false,
        error: 'Transaction hash already recorded.',
      });
    }

    try {
      const receipt = await celoPublicClient.getTransactionReceipt({
        hash: txHash as `0x${string}`,
      });
      if (!receipt || receipt.status !== 'success') {
        return res.status(400).json({
          verified: false,
          error: 'Transaction did not succeed on Celo.',
        });
      }
      if (receipt.to && receipt.to.toLowerCase() !== marketContract.toLowerCase()) {
        return res.status(400).json({
          verified: false,
          error: `Transaction target did not match VeriFiPredictionMarket (${marketContract}).`,
        });
      }
      processedTxHashes.add(txHash.toLowerCase());
      cachedOnChainMarkets = null;
      return res.json({
        verified: true,
        txHash,
        blockNumber: receipt.blockNumber.toString(),
        explorerUrl: getCeloExplorerTxUrl(txHash, publicConfig.chainId),
      });
    } catch (err) {
      return res.status(502).json({
        verified: false,
        error: err instanceof Error ? err.message : 'Celo market tx verification failed.',
      });
    }
  });

  // --- Autonomous AI Agent Infrastructure & Verification Engine ---
  const agentStore = loadAgentStore();

  app.get('/api/agents', (_req, res) => {
    res.json({
      ok: true,
      registryAddress: publicConfig.services.agentRegistry.address,
      selfProtocol: {
        apiUrl: publicConfig.services.agentRegistry.selfAgentApiUrl,
        registryAddress: publicConfig.services.agentRegistry.selfRegistryAddress,
        docsUrl: 'https://docs.self.xyz/agent-id',
      },
      agents: agentStore.agents,
      verificationLogs: agentStore.verificationLogs.slice(0, 50),
    });
  });

  const registerAgentSchema = z.object({
    name: z.string().min(3).max(80),
    handle: z.string().min(2).max(40),
    description: z.string().min(10).max(400),
    ownerUid: z.string().min(1).max(128),
    ownerWallet: z.string().refine((v) => isAddress(v), 'Valid owner EVM address required.'),
    operationalWallet: z
      .string()
      .refine((v) => isAddress(v), 'Valid operational EVM address required.'),
    capabilities: z
      .array(
        z.enum([
          'challenge_discovery',
          'evidence_evaluation',
          'sports_oracle',
          'code_verification',
          'location_verification',
          'chess_verification',
          'market_analysis',
        ])
      )
      .min(1),
    allowedCategories: z
      .array(
        z.enum([
          'sports',
          'location',
          'truth_or_dare',
          'movie_predictions',
          'chess_games',
          'coding',
          'skill',
          'fitness',
          'general_knowledge',
          'other',
        ])
      )
      .min(1),
    maxPerTxCelo: z.number().positive().max(250),
    dailySpendingCapCelo: z.number().positive().max(2500),
    selfAgentId: z.string().max(120).optional(),
    onChainAgentId: z.number().int().positive().optional(),
  });

  app.post('/api/agents/register', (req, res) => {
    const parsed = registerAgentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid ERC-8004 agent registration payload.' });
    }
    const appBaseUrl = secrets.appUrl || `http://localhost:${PORT}`;
    const agent = recordNewAgentRegistration(agentStore, {
      name: parsed.data.name,
      handle: parsed.data.handle,
      description: parsed.data.description,
      ownerUid: parsed.data.ownerUid,
      ownerWallet: parsed.data.ownerWallet,
      operationalWallet: parsed.data.operationalWallet,
      capabilities: parsed.data.capabilities as AgentCapabilityId[],
      allowedCategories: parsed.data.allowedCategories as ActiveCategoryId[],
      maxPerTxCelo: parsed.data.maxPerTxCelo,
      dailySpendingCapCelo: parsed.data.dailySpendingCapCelo,
      selfAgentId: parsed.data.selfAgentId,
      onChainAgentId: parsed.data.onChainAgentId,
      appUrl: appBaseUrl,
    });
    return res.status(201).json({ ok: true, agent });
  });

  app.get('/api/agents/:agentId', (req, res) => {
    const agent = agentStore.agents.find((a) => a.id === req.params.agentId);
    if (!agent) {
      return res.status(404).json({ error: 'AI agent not found.' });
    }
    const logs = agentStore.verificationLogs.filter((l) => l.agentId === agent.id);
    return res.json({ ok: true, agent, logs });
  });

  app.get('/api/agents/:agentId/manifest', (req, res) => {
    const agent = agentStore.agents.find((a) => a.id === req.params.agentId);
    if (!agent) {
      return res.status(404).json({ error: 'AI agent not found.' });
    }
    const appBaseUrl = secrets.appUrl || `http://localhost:${PORT}`;
    return res.json(
      buildErc8004Manifest(agent, appBaseUrl, publicConfig.services.agentRegistry.address)
    );
  });

  app.post('/api/agents/:agentId/toggle', (req, res) => {
    const agent = agentStore.agents.find((a) => a.id === req.params.agentId);
    if (!agent) {
      return res.status(404).json({ error: 'AI agent not found.' });
    }
    const body = z
      .object({
        active: z.boolean().optional(),
        verifierAuthorized: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!body.success) {
      return res.status(400).json({ error: 'Invalid toggle payload.' });
    }
    if (typeof body.data.active === 'boolean') agent.active = body.data.active;
    if (typeof body.data.verifierAuthorized === 'boolean') {
      agent.verifierAuthorized = body.data.verifierAuthorized;
    }
    agent.updatedAt = new Date().toISOString();
    saveAgentStore(agentStore);
    return res.json({ ok: true, agent });
  });

  const evaluateVerificationSchema = z.object({
    agentId: z.string().min(1).optional(),
    targetType: z.enum(['challenge', 'market']),
    targetId: z.string().min(1).max(128),
    targetTitle: z.string().min(2).max(200),
    category: z.string().min(2).max(40),
    rules: z.string().min(2).max(2000),
    creatorId: z.string().optional(),
    creatorUsername: z.string().optional(),
    opponentId: z.string().optional(),
    opponentUsername: z.string().optional(),
    evidenceSummaries: z
      .array(
        z.object({
          submitterId: z.string().min(1),
          submitterUsername: z.string().min(1),
          summary: z.string().min(1).max(1000),
          mediaUrl: z.string().optional(),
          locationLat: z.number().optional(),
          locationLng: z.number().optional(),
        })
      )
      .default([]),
  });

  app.post('/api/verifications/evaluate', async (req, res) => {
    const parsed = evaluateVerificationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid verification evaluation request.' });
    }
    const d = parsed.data;
    const categoryLower = d.category.toLowerCase();
    if (categoryLower === 'casino' || categoryLower === 'poker') {
      return res.status(403).json({
        error: 'Casino and Poker remain Coming Soon and disabled.',
      });
    }

    const agent =
      (d.agentId ? agentStore.agents.find((a) => a.id === d.agentId) : undefined) ||
      agentStore.agents.find(
        (a) =>
          a.active &&
          a.verifierAuthorized &&
          a.allowedCategories.includes(d.category as ActiveCategoryId)
      ) ||
      agentStore.agents.find((a) => a.active);

    if (!agent) {
      return res.status(404).json({ error: 'No active AI verification agent available.' });
    }

    const output = await runVerificationEvaluation({
      geminiApiKey: secrets.geminiApiKey,
      agent,
      targetType: d.targetType,
      targetId: d.targetId,
      targetTitle: d.targetTitle,
      category: d.category,
      rules: d.rules,
      creatorId: d.creatorId,
      creatorUsername: d.creatorUsername,
      opponentId: d.opponentId,
      opponentUsername: d.opponentUsername,
      evidenceSummaries: d.evidenceSummaries,
    });

    const logEntry: VerificationLogEntry = {
      id: `vlog_${crypto.randomBytes(4).toString('hex')}`,
      targetType: d.targetType,
      targetId: d.targetId,
      targetTitle: d.targetTitle,
      category: d.category,
      agentId: agent.id,
      agentName: agent.name,
      pluginUsed: output.pluginUsed,
      recommendedWinnerId: output.recommendedWinnerId,
      recommendedWinnerLabel: output.recommendedWinnerLabel,
      confidencePct: output.confidencePct,
      reasoning: output.reasoning,
      evidenceChecklist: output.evidenceChecklist,
      mode: output.mode,
      status: 'proposed',
      createdAt: new Date().toISOString(),
    };

    agent.verificationsSubmitted += 1;
    agent.updatedAt = logEntry.createdAt;
    agentStore.verificationLogs.unshift(logEntry);
    saveAgentStore(agentStore);

    return res.json({ ok: true, agent, verification: logEntry });
  });

  // --- Optional Sports Data Feed (Sample Fixtures Fallback in Demo Mode) ---
  app.get('/api/sports/fixtures', async (_req, res) => {
    const sampleFixtures = DEMO_SPORTS_FIXTURES.map((fix) => ({
      ...fix,
      isDemoData: true,
    }));

    if (!secrets.sportsDataApiKey || !secrets.sportsDataApiUrl) {
      return res.json({
        ok: true,
        mode: 'demo_sample',
        isSampleData: true,
        configured: Boolean(secrets.sportsDataApiKey),
        notice:
          'SPORTS_DATA_API_KEY is not configured — displaying clearly labeled DEMO sample sports fixtures.',
        fixtures: sampleFixtures,
      });
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const response = await fetch(secrets.sportsDataApiUrl, {
        headers: {
          'X-API-Key': secrets.sportsDataApiKey,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!response.ok) {
        throw new Error(`Sports API returned HTTP ${response.status}`);
      }
      const rawData = (await response.json()) as { fixtures?: unknown[] };
      if (!Array.isArray(rawData?.fixtures) || rawData.fixtures.length === 0) {
        return res.json({
          ok: true,
          mode: 'demo_sample',
          isSampleData: true,
          configured: true,
          notice:
            'External sports feed returned no fixtures — displaying labeled DEMO sample fixtures.',
          fixtures: sampleFixtures,
        });
      }
      return res.json({
        ok: true,
        mode: 'live_api',
        isSampleData: false,
        configured: true,
        fixtures: rawData.fixtures,
      });
    } catch {
      return res.json({
        ok: true,
        mode: 'demo_sample',
        isSampleData: true,
        configured: Boolean(secrets.sportsDataApiKey),
        notice: 'Live sports feed unavailable — displaying clearly labeled DEMO sample fixtures.',
        fixtures: sampleFixtures,
      });
    }
  });

  // --- Financial Accounting Endpoints (Celo microCELO) ---
  const withdrawalCalcSchema = z.object({
    grossCelo: z.number().positive().max(10_000),
    appFeeBps: z.number().int().min(0).max(500).optional(),
  });

  app.post('/api/finance/calculate-withdrawal', (req, res) => {
    const parsed = withdrawalCalcSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid CELO withdrawal amount.' });
    }
    try {
      const breakdown = calculateWithdrawalBreakdown(
        parsed.data.grossCelo,
        parsed.data.appFeeBps ?? APP_FEE_BPS
      );
      return res.json({
        ...breakdown,
        simulated: publicConfig.celoAdapterMode === 'simulated',
        treasuryAddress: publicConfig.services.escrowContract.treasuryAddress,
        feeLabel: `App Fee: ${breakdown.appFeePercent}%`,
        networkFeeNote: 'Celo EVM gas fee is separate and not part of the App Fee.',
      });
    } catch (err) {
      return res
        .status(400)
        .json({ error: err instanceof Error ? err.message : 'Calculation failed.' });
    }
  });

  const transferValidateSchema = z.object({
    senderUid: z.string().min(1),
    recipientUid: z.string().min(1),
    amountCelo: z.number().positive(),
    availableMicroCelo: z.number().int().nonnegative(),
    idempotencyKey: z.string().min(8).max(128),
  });

  app.post('/api/finance/validate-transfer', (req, res) => {
    const parsed = transferValidateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid CELO transfer payload.' });
    }
    if (processedIdempotencyKeys.has(parsed.data.idempotencyKey)) {
      return res.status(409).json({ error: 'Duplicate transfer request blocked.' });
    }
    const result = validateInternalTransfer(
      parsed.data.senderUid,
      parsed.data.recipientUid,
      parsed.data.amountCelo,
      parsed.data.availableMicroCelo
    );
    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }
    processedIdempotencyKeys.add(parsed.data.idempotencyKey);
    return res.json({ ok: true, amountMicroCelo: result.amountMicroCelo });
  });

  // --- CrowdCall Server-Enforced Endpoints (Call First, Reveal Later) ---
  const crowdCallDataFile = path.join(__dirname, '.verifi-crowdcall.json');

  interface ServerCrowdCallStore {
    predictions: Array<{
      id: string;
      marketId: string;
      marketTitle: string;
      marketCategory: string;
      userId: string;
      username: string;
      nickname?: string;
      userAvatarUrl: string;
      originalSide: 'YES' | 'NO';
      originalConfidence: number;
      currentSide: 'YES' | 'NO';
      currentConfidence: number;
      rationale?: string;
      visibility: 'public' | 'group';
      groupId?: string;
      groupName?: string;
      versions: Array<{
        version: number;
        side: 'YES' | 'NO';
        confidence: number;
        note?: string;
        updatedAt: string;
      }>;
      createdAt: string;
      updatedAt: string;
    }>;
    groups: Array<{
      id: string;
      name: string;
      description: string;
      category: string;
      privacy: 'public' | 'private';
      inviteCode?: string;
      ownerUid: string;
      ownerUsername: string;
      memberUids: string[];
      memberCount: number;
      createdAt: string;
      updatedAt: string;
    }>;
    commentReports: Array<{
      id: string;
      commentId: string;
      marketId: string;
      reportedByUid: string;
      reason: string;
      createdAt: string;
      status: 'open' | 'reviewed';
    }>;
  }

  function loadCrowdCallStore(): ServerCrowdCallStore {
    try {
      if (fs.existsSync(crowdCallDataFile)) {
        const raw = fs.readFileSync(crowdCallDataFile, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<ServerCrowdCallStore>;
        return {
          predictions: Array.isArray(parsed.predictions) ? parsed.predictions : [],
          groups: Array.isArray(parsed.groups) ? parsed.groups : [],
          commentReports: Array.isArray(parsed.commentReports) ? parsed.commentReports : [],
        };
      }
    } catch {
      // Fallback to clean store
    }
    return { predictions: [], groups: [], commentReports: [] };
  }

  function saveCrowdCallStore(storeData: ServerCrowdCallStore): void {
    try {
      fs.writeFileSync(crowdCallDataFile, JSON.stringify(storeData, null, 2), 'utf-8');
    } catch {
      // Non-fatal in ephemeral containers
    }
  }

  const crowdCallStore = loadCrowdCallStore();

  function canAccessGroup(
    group: ServerCrowdCallStore['groups'][number] | undefined,
    viewerUid?: string
  ): boolean {
    if (!group) return false;
    if (group.privacy === 'public') return true;
    if (!viewerUid) return false;
    return group.ownerUid === viewerUid || group.memberUids.includes(viewerUid);
  }

  app.get('/api/crowdcall/state', (req, res) => {
    const viewerUid = typeof req.query.viewerUid === 'string' ? req.query.viewerUid.trim() : '';
    const groupsById = new Map(crowdCallStore.groups.map((g) => [g.id, g]));

    const visibleGroups = crowdCallStore.groups.map((g) => ({
      ...g,
      inviteCode: g.ownerUid === viewerUid ? g.inviteCode : undefined,
    }));

    const visiblePredictions = crowdCallStore.predictions.filter((p) => {
      if (p.visibility === 'public') return true;
      if (!p.groupId) return p.userId === viewerUid;
      return canAccessGroup(groupsById.get(p.groupId), viewerUid);
    });

    res.json({
      predictions: visiblePredictions,
      groups: visibleGroups,
      commentReports: crowdCallStore.commentReports,
    });
  });

  app.get('/api/crowdcall/consensus', (req, res) => {
    const marketId = typeof req.query.marketId === 'string' ? req.query.marketId.trim() : '';
    const viewerUid = typeof req.query.viewerUid === 'string' ? req.query.viewerUid.trim() : '';
    const marketResolved = req.query.resolved === 'true';
    const pmAmmYesProb = Number(req.query.pmAmmYesProb ?? 0.5);

    if (!marketId) {
      return res.status(400).json({ error: 'marketId is required.' });
    }

    const groupsById = new Map(crowdCallStore.groups.map((g) => [g.id, g]));
    const visibleCalls = crowdCallStore.predictions.filter((p) => {
      if (p.marketId !== marketId) return false;
      if (p.visibility === 'public') return true;
      if (!p.groupId) return p.userId === viewerUid;
      return canAccessGroup(groupsById.get(p.groupId), viewerUid);
    });

    const viewerCall = viewerUid
      ? visibleCalls.find((p) => p.userId === viewerUid) ?? null
      : null;
    const revealed = marketResolved || Boolean(viewerCall);
    const totalCalls = visibleCalls.length;
    const pmAmmYesPct =
      Math.round((Number.isFinite(pmAmmYesProb) ? pmAmmYesProb : 0.5) * 1000) / 10;

    if (!revealed) {
      return res.json({
        marketId,
        revealed: false,
        totalCalls,
        yesCount: 0,
        noCount: 0,
        yesPct: null,
        noPct: null,
        avgConfidencePct: null,
        pmAmmYesPct,
        viewerCall: null,
      });
    }

    const yesCount = visibleCalls.filter((p) => p.originalSide === 'YES').length;
    const noCount = totalCalls - yesCount;
    const yesPct = totalCalls > 0 ? Math.round((yesCount / totalCalls) * 1000) / 10 : 50;
    const noPct = totalCalls > 0 ? Math.round((noCount / totalCalls) * 1000) / 10 : 50;
    const avgConfidencePct =
      totalCalls > 0
        ? Math.round(
            (visibleCalls.reduce((acc, c) => acc + c.originalConfidence, 0) / totalCalls) * 10
          ) / 10
        : null;

    return res.json({
      marketId,
      revealed: true,
      totalCalls,
      yesCount,
      noCount,
      yesPct,
      noPct,
      avgConfidencePct,
      pmAmmYesPct,
      viewerCall,
    });
  });

  const crowdCallPredictSchema = z.object({
    marketId: z.string().min(1).max(128),
    marketTitle: z.string().min(3).max(200),
    marketCategory: z.string().min(2).max(40),
    marketClosingTime: z.string().min(4).max(64).optional(),
    marketResolved: z.boolean().optional(),
    userId: z.string().min(1).max(128),
    username: z.string().min(1).max(64),
    nickname: z.string().max(64).optional(),
    userAvatarUrl: z.string().max(500).optional(),
    side: z.enum(['YES', 'NO']),
    confidence: z.number().int().min(50).max(99),
    rationale: z.string().max(500).optional(),
    visibility: z.enum(['public', 'group']).default('public'),
    groupId: z.string().max(128).optional(),
  });

  app.post('/api/crowdcall/predict', (req, res) => {
    const parsed = crowdCallPredictSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid CrowdCall prediction payload.' });
    }
    const data = parsed.data;
    if (data.marketResolved) {
      return res.status(400).json({ error: 'Market is already resolved.' });
    }
    if (data.marketClosingTime && Date.now() >= Date.parse(data.marketClosingTime)) {
      return res.status(400).json({ error: 'Market closing time has passed.' });
    }

    const existing = crowdCallStore.predictions.find(
      (p) => p.marketId === data.marketId && p.userId === data.userId
    );
    if (existing) {
      return res.status(409).json({
        error:
          'Duplicate prediction blocked: each user can submit only one original CrowdCall per market.',
      });
    }

    let groupName: string | undefined;
    if (data.visibility === 'group') {
      const grp = crowdCallStore.groups.find((g) => g.id === data.groupId);
      if (!grp) {
        return res.status(404).json({ error: 'Selected prediction group was not found.' });
      }
      if (!canAccessGroup(grp, data.userId)) {
        return res.status(403).json({
          error: 'Unauthorized: join this private prediction group before posting into it.',
        });
      }
      groupName = grp.name;
    }

    const nowIso = new Date().toISOString();
    const record = {
      id: `cc_${data.marketId}_${data.userId}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
      marketId: data.marketId,
      marketTitle: data.marketTitle,
      marketCategory: data.marketCategory,
      userId: data.userId,
      username: data.username,
      nickname: data.nickname,
      userAvatarUrl: data.userAvatarUrl || '',
      originalSide: data.side,
      originalConfidence: data.confidence,
      currentSide: data.side,
      currentConfidence: data.confidence,
      rationale: data.rationale?.trim() || undefined,
      visibility: data.visibility,
      groupId: data.visibility === 'group' ? data.groupId : undefined,
      groupName,
      versions: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    crowdCallStore.predictions.unshift(record);
    saveCrowdCallStore(crowdCallStore);
    return res.status(201).json({ prediction: record });
  });

  const crowdCallUpdateSchema = z.object({
    predictionId: z.string().min(1).max(160),
    userId: z.string().min(1).max(128),
    side: z.enum(['YES', 'NO']),
    confidence: z.number().int().min(50).max(99),
    note: z.string().max(300).optional(),
    marketClosingTime: z.string().optional(),
    marketResolved: z.boolean().optional(),
  });

  app.post('/api/crowdcall/predict/update', (req, res) => {
    const parsed = crowdCallUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid versioned stance update payload.' });
    }
    const { predictionId, userId, side, confidence, note, marketClosingTime, marketResolved } =
      parsed.data;

    if (marketResolved) {
      return res.status(400).json({ error: 'Cannot update stance after market resolution.' });
    }
    if (marketClosingTime && Date.now() >= Date.parse(marketClosingTime)) {
      return res.status(400).json({ error: 'Market closing time has passed.' });
    }

    const idx = crowdCallStore.predictions.findIndex((p) => p.id === predictionId);
    if (idx === -1) {
      return res.status(404).json({ error: 'CrowdCall prediction not found.' });
    }
    const existing = crowdCallStore.predictions[idx];
    if (existing.userId !== userId) {
      return res
        .status(403)
        .json({ error: 'Only the original predictor can add a stance update.' });
    }

    const nowIso = new Date().toISOString();
    const updated = {
      ...existing,
      currentSide: side,
      currentConfidence: confidence,
      versions: [
        ...existing.versions,
        {
          version: existing.versions.length + 1,
          side,
          confidence,
          note: note?.trim() || undefined,
          updatedAt: nowIso,
        },
      ],
      updatedAt: nowIso,
    };

    crowdCallStore.predictions[idx] = updated;
    saveCrowdCallStore(crowdCallStore);
    return res.json({ prediction: updated });
  });

  const createGroupSchema = z.object({
    name: z.string().min(3).max(80),
    description: z.string().min(5).max(400),
    category: z.string().min(2).max(40),
    privacy: z.enum(['public', 'private']),
    ownerUid: z.string().min(1).max(128),
    ownerUsername: z.string().min(1).max(64),
  });

  app.post('/api/crowdcall/groups', (req, res) => {
    const parsed = createGroupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid prediction group payload.' });
    }
    const data = parsed.data;
    const nowIso = new Date().toISOString();
    const group = {
      id: `grp_${crypto.randomBytes(4).toString('hex')}`,
      name: data.name.trim(),
      description: data.description.trim(),
      category: data.category,
      privacy: data.privacy,
      inviteCode:
        data.privacy === 'private'
          ? `CC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
          : undefined,
      ownerUid: data.ownerUid,
      ownerUsername: data.ownerUsername,
      memberUids: [data.ownerUid],
      memberCount: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    crowdCallStore.groups.unshift(group);
    saveCrowdCallStore(crowdCallStore);
    return res.status(201).json({ group });
  });

  const joinGroupSchema = z.object({
    userId: z.string().min(1).max(128),
    inviteCode: z.string().max(32).optional(),
  });

  app.post('/api/crowdcall/groups/:groupId/join', (req, res) => {
    const parsed = joinGroupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid join request payload.' });
    }
    const grp = crowdCallStore.groups.find((g) => g.id === req.params.groupId);
    if (!grp) {
      return res.status(404).json({ error: 'Prediction group not found.' });
    }
    if (grp.memberUids.includes(parsed.data.userId)) {
      return res.json({ group: grp });
    }
    if (grp.privacy === 'private') {
      const provided = (parsed.data.inviteCode || '').trim().toUpperCase();
      if (!provided || provided !== (grp.inviteCode || '').toUpperCase()) {
        return res.status(403).json({ error: 'Valid private group invite code is required.' });
      }
    }
    grp.memberUids.push(parsed.data.userId);
    grp.memberCount = grp.memberUids.length;
    grp.updatedAt = new Date().toISOString();
    saveCrowdCallStore(crowdCallStore);
    return res.json({ group: grp });
  });

  const commentReportSchema = z.object({
    marketId: z.string().min(1).max(128),
    reportedByUid: z.string().min(1).max(128),
    reason: z.string().min(3).max(300),
  });

  app.post('/api/crowdcall/comments/:commentId/report', (req, res) => {
    const parsed = commentReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a clear reason (3–300 characters).' });
    }
    const report = {
      id: `rep_${crypto.randomBytes(4).toString('hex')}`,
      commentId: req.params.commentId,
      marketId: parsed.data.marketId,
      reportedByUid: parsed.data.reportedByUid,
      reason: parsed.data.reason.trim(),
      createdAt: new Date().toISOString(),
      status: 'open' as const,
    };
    crowdCallStore.commentReports.unshift(report);
    saveCrowdCallStore(crowdCallStore);
    return res.status(201).json({ report });
  });

  // --- VeriBot AI Assistant (Server-Side Gemini API) ---
  const veribotSchema = z.object({
    message: z.string().min(1).max(2000),
    context: z
      .object({
        activeTab: z.string().optional(),
        challengeTitle: z.string().optional(),
        challengeCategory: z.string().optional(),
        challengeRules: z.string().optional(),
        challengeStatus: z.string().optional(),
        marketTitle: z.string().optional(),
        pmAmmYesPct: z.number().optional(),
        userAccuracyPct: z.number().nullable().optional(),
        userResolvedCount: z.number().optional(),
        discussionSnippet: z.string().optional(),
      })
      .optional(),
  });

  const marketDescriptor = publicConfig.services.predictionMarket.address
    ? `VeriFiPredictionMarket ${publicConfig.services.predictionMarket.address} on ${publicConfig.networkName}`
    : 'Simulated Gaussian pm-AMM in DEMO CELO MODE';

  const VERIBOT_SYSTEM_INSTRUCTION = `You are VeriBot, the official AI assistant for VERI-FI — Celo Edition ("Bet. Chat. Win."), a consumer peer-to-peer challenge, escrow, verification, prediction, and ERC-8004 autonomous AI-agent platform built on Celo.
Your purpose is to help users understand:
1. CrowdCall ("Call First, Reveal Later"): how users lock an independent YES/NO prediction + confidence (50%-99%) with server timestamps before seeing crowd consensus or comparing against pm-AMM probabilities, and how accuracy % grades strictly on immutable original calls.
2. Prediction Markets (${marketDescriptor}), binary CELO collateral, Gaussian pm-AMM pricing, market resolution rules, and authoritative evidence sources.
3. Challenge Someone & Celo Escrow (VeriFiEscrow / VeriFiChallengeManager): crafting verifiable rules & winning conditions across Sports, Chess & Games, Coding, Skill, Fitness, General Knowledge, Location, Truth or Dare, and Custom challenges; Two-Wallet System (Veri-Fi App Wallet vs MetaMask / Celo EVM wallets on Celo Sepolia & Celo Mainnet); 2% App Fee; and escrow states.
4. Autonomous AI Agents (VeriFiAgentRegistry — ERC-8004 + Self Protocol Agent ID): how verified agents evaluate evidence and propose winners subject to a mandatory challenge window without ever moving funds arbitrarily.

STRICT SECURITY RULES YOU MUST NEVER VIOLATE:
1. NEVER request, accept, or ask users to share private keys or seed phrases.
2. NEVER claim you can sign transactions, transfer user funds, bypass smart-contract escrow, or settle pools arbitrarily.
3. NEVER independently declare final winners or overwrite smart-contract outcomes; AI proposals always require contract authorization & challenge safeguards.
4. NEVER fabricate live Celo balances or fake transaction hashes. State clearly what is unknown or simulated.
5. Remind users when in Simulated Demo Mode that DEMO CELO trades are simulated, and that Casino and Poker remain Coming Soon and disabled.
Keep responses clear, structured, concise, and helpful.`;

  app.post('/api/veribot', async (req, res) => {
    const parsed = veribotSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please enter a valid message for VeriBot.' });
    }

    const apiKey = secrets.geminiApiKey;
    if (!apiKey) {
      if (publicConfig.demoMode) {
        return res.json({
          reply: generateDemoVeriBotReply({
            message: parsed.data.message,
            context: parsed.data.context,
          }),
          mode: 'demo_offline',
          isSimulated: true,
          notice:
            'GEMINI_API_KEY is not configured — VeriBot is responding in DEMO / Offline Assistant mode.',
        });
      }
      return res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable VeriBot.',
      });
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const ctx = parsed.data.context;
      const contextBlock = ctx
        ? `\n[Authorized View Context]\nTab: ${ctx.activeTab || 'dashboard'}\nMarket: ${ctx.marketTitle || 'None'} (pm-AMM YES: ${ctx.pmAmmYesPct !== undefined ? `${ctx.pmAmmYesPct}%` : 'N/A'})\nUser CrowdCall Stats: ${ctx.userAccuracyPct !== undefined && ctx.userAccuracyPct !== null ? `${ctx.userAccuracyPct}% accuracy across ${ctx.userResolvedCount ?? 0} resolved` : `${ctx.userResolvedCount ?? 0} resolved calls`}\nChallenge: ${ctx.challengeTitle || 'None'} (${ctx.challengeCategory || 'N/A'}, Status: ${ctx.challengeStatus || 'N/A'})\nChallenge Rules: ${ctx.challengeRules || 'N/A'}\nDiscussion Context: ${ctx.discussionSnippet || 'None'}\n`
        : '';

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `${contextBlock}\nUser Question: ${parsed.data.message}`,
        config: {
          systemInstruction: VERIBOT_SYSTEM_INSTRUCTION,
        },
      });

      const reply = response.text?.trim();
      if (!reply) {
        return res.status(502).json({ error: 'VeriBot returned an empty response.' });
      }
      return res.json({ reply });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'VeriBot request failed.';
      return res.status(500).json({ error: `VeriBot error: ${msg}` });
    }
  });

  // --- Vite Dev Middleware or Static Production Serving ---
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Veri-Fi Celo Edition server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Veri-Fi Celo server:', err);
  process.exit(1);
});
