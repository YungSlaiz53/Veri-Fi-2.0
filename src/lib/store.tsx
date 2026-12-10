import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { isAddress } from 'viem';
import {
  auth,
  configureFirebaseAuthProviders,
  db,
  EMAIL_PASSWORD_SIGN_IN_METHOD,
  firebaseProjectId,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from './firebase';
import {
  clearGmailAccessToken,
  createBasicGoogleSignInProvider,
  createGmailGoogleProvider,
  getGmailAccessToken,
  setGmailAccessToken,
} from './gmail';
import {
  connectEvmWallet,
  executeOnChainChallengeAccept,
  executeOnChainChallengeCancel,
  executeOnChainChallengeCreate,
  fetchCeloWalletBalances,
  getCeloExplorerTxUrl,
  signEvmOwnershipMessage,
  switchToCeloNetwork,
} from './celo';
import {
  DEMO_AUDIT_LOGS,
  DEMO_CHALLENGES,
  DEMO_CONVERSATIONS,
  DEMO_CURRENT_USER,
  DEMO_LEDGER,
  DEMO_LOCATION_PROMPTS,
  DEMO_MESSAGES,
  DEMO_MOVIE_PREDICTIONS,
  DEMO_REDEMPTIONS,
  DEMO_REFERRALS,
  DEMO_SPORTS_FIXTURES,
  DEMO_TOD_PROMPTS,
  DEMO_USERS,
  DEMO_WALLET_ACCOUNT,
  INITIAL_APPROVED_SOURCES,
  INITIAL_CATEGORIES,
  INITIAL_CROWDCALL_SEED,
  INITIAL_PREDICTION_GROUPS,
} from './seedData';
import type {
  ActiveCategoryId,
  AdminAuditLog,
  AgentCapabilityId,
  AiAgentProfile,
  AppNotification,
  ApprovedResolutionSource,
  CategoryConfig,
  CeloNetworkKey,
  CeloWalletBalances,
  Challenge,
  ChallengeEvidence,
  ChatMessage,
  Conversation,
  CrowdCallPrediction,
  CrowdCallSide,
  EvmWalletProviderName,
  LocationPrompt,
  MarketAuditEntry,
  MarketComment,
  MarketDispute,
  MarketTradeRecord,
  MoviePredictionItem,
  NavTab,
  PredictionCategoryId,
  PredictionGroup,
  PredictionMarket,
  RedemptionRecord,
  ReferralRecord,
  ResolverRole,
  SportsFixture,
  TruthOrDarePrompt,
  UserPredictionStats,
  UserProfile,
  VerificationLogEntry,
  VerificationMethod,
  WalletAccount,
  WalletLedgerEntry,
} from '../types/verifi';
import {
  calculateWithdrawalBreakdown,
  canAcceptChallenge,
  canCancelChallenge,
  canRejectChallenge,
  celoToMicroCelo,
  computeChallengePoolMicroCelo,
  DEFAULT_APP_FEE_BPS,
  getContractCategoryId,
  MICRO_CELO_PER_CELO,
  validateChallengeCreation,
  validateInternalTransfer,
} from '../utils/escrowLogic';
import {
  canDisputePredictionMarket,
  canResolvePredictionMarket,
  computeEffectiveLiquidityFloat,
  quoteBuyOutcome,
  quoteSellOutcome,
  TOKEN_DECIMALS_FACTOR,
  validatePredictionMarketInput,
} from '../utils/pmAmmMath';
import {
  createCeloMarketTx,
  executeCeloMarketBuyTx,
  executeCeloMarketRedeemTx,
  executeCeloMarketResolveTx,
  fetchUserPositionsForCeloMarkets,
  type CeloPmRuntimeConfig,
} from './pmAmm';
import {
  deriveSafeUsername,
  formatGoogleAuthErrorMessage,
  isFirebaseAuthFallbackCode,
  normalizeReferralCode,
  type AuthRegistrationDraft,
} from '../utils/authConfig';
import { computeUserPredictionStats } from '../utils/reputationMath';
import type { PublicRuntimeConfig } from '../utils/envConfig';
import {
  createSimulatedTxId,
  deriveSimulatedEscrowContract,
  executeSimulatedBuy,
  executeSimulatedCreateMarket,
  executeSimulatedRedeem,
  executeSimulatedSell,
  INITIAL_SIMULATED_CELO_WALLET,
  type SimulatedCeloWallet,
} from '../utils/simulatedCeloAdapter';
import { formatWalletExtensionError } from '../utils/walletErrors';

export interface ToastMessage {
  id: string;
  tone: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}

export interface CeloNetworkInfo {
  online: boolean;
  simulated: boolean;
  edition: string;
  networkKey: CeloNetworkKey;
  networkName: string;
  chainId: number;
  demoMode: boolean;
  adapterMode: 'simulated' | 'live';
  rpcConfigured: boolean;
  rpcUrl: string | null;
  escrowConfigured: boolean;
  escrowAddress: string | null;
  challengeManagerAddress: string | null;
  treasuryAddress: string | null;
  agentRegistryAddress: string | null;
  predictionMarketAddress: string | null;
  appFeeBps: number;
  blockNumber: string | null;
  explorerBaseUrl: string;
  notices?: string[];
}

export interface CommentAbuseReport {
  id: string;
  commentId: string;
  marketId: string;
  reportedByUid: string;
  reason: string;
  createdAt: string;
  status: 'open' | 'reviewed';
}

interface CreateChallengeInput {
  category: ActiveCategoryId;
  title: string;
  description: string;
  challengeType: string;
  rules: string;
  stakeCelo: number;
  verificationMethod: VerificationMethod;
  expiresAt: string;
  hasDeadline?: boolean;
  invitedUid?: string;
  invitedUsername?: string;
  invitedWalletAddress?: string;
  useExternalWallet?: boolean;
}

interface RegisterAgentInput {
  name: string;
  handle: string;
  description: string;
  operationalWallet: string;
  capabilities: AgentCapabilityId[];
  allowedCategories: ActiveCategoryId[];
  maxPerTxCelo: number;
  dailySpendingCapCelo: number;
  selfAgentId?: string;
}

interface VeriFiContextValue {
  authMode: 'unauthenticated' | 'firebase' | 'demo';
  authReady: boolean;
  firebaseUser: FirebaseUser | null;
  currentUser: UserProfile;
  wallet: WalletAccount;
  ledger: WalletLedgerEntry[];
  challenges: Challenge[];
  users: UserProfile[];
  categories: CategoryConfig[];
  conversations: Conversation[];
  messages: ChatMessage[];
  referrals: ReferralRecord[];
  redemptions: RedemptionRecord[];
  sportsFixtures: SportsFixture[];
  moviePredictions: MoviePredictionItem[];
  locationPrompts: LocationPrompt[];
  todPrompts: TruthOrDarePrompt[];
  auditLogs: AdminAuditLog[];
  notifications: AppNotification[];
  toasts: ToastMessage[];
  celoNetworkInfo: CeloNetworkInfo;
  runtimeConfig: PublicRuntimeConfig | null;
  simulatedWallet: SimulatedCeloWallet;
  isSimulatedMode: boolean;
  sportsFixturesNotice: string | null;
  appFeeBps: number;
  treasuryBalanceMicroCelo: number;
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  sharedChallengeId: string | null;
  setSharedChallengeId: (id: string | null) => void;
  loadChallengeById: (id: string) => Promise<Challenge | null>;
  veriBotOpen: boolean;
  setVeriBotOpen: (open: boolean) => void;
  veriBotContextChallenge: Challenge | null;
  setVeriBotContextChallenge: (c: Challenge | null) => void;
  pushToast: (tone: ToastMessage['tone'], title: string, description?: string) => void;
  dismissToast: (id: string) => void;

  // Auth, Authenticator & Gmail OAuth actions
  enterDemoSandbox: () => void;
  signInWithGoogle: (draft?: Partial<AuthRegistrationDraft>) => Promise<void>;
  gmailAccessToken: string | null;
  gmailAuthError: string | null;
  connectGmailAccount: () => Promise<string | null>;
  disconnectGmailSession: () => void;
  loginAdminPortal: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  registerWithEmail: (input: AuthRegistrationDraft) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  authenticatorEnabled: boolean;
  hasAppBearerSession: boolean;
  checkAuthenticatorStatus: (gmail: string) => Promise<{ registered: boolean; authenticatorEnabled: boolean }>;
  beginAuthenticatorRegistration: (
    input: AuthRegistrationDraft
  ) => Promise<{ enrollmentToken: string; gmail: string; secretGrouped: string; otpauthUri: string }>;
  completeAuthenticatorRegistration: (enrollmentToken: string, code: string) => Promise<void>;
  loginWithAuthenticator: (gmail: string, code: string) => Promise<void>;
  linkPasswordAccountToAuthenticator: (
    gmail: string,
    password: string
  ) => Promise<{ secretGrouped: string; otpauthUri: string }>;
  beginAuthenticatorSetup: () => Promise<{ gmail: string; secretGrouped: string; otpauthUri: string }>;
  confirmAuthenticatorSetup: (code: string) => Promise<void>;
  disableAuthenticator: (verification: { code?: string; password?: string }) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshEmailVerificationStatus: () => Promise<boolean>;
  updateAccountPassword: (newPassword: string) => Promise<void>;
  logout: () => Promise<void>;

  // Challenge & AI Verification actions
  createChallenge: (input: CreateChallengeInput) => Promise<Challenge | null>;
  acceptChallenge: (challengeId: string, useExternalWallet?: boolean) => Promise<boolean>;
  rejectChallenge: (challengeId: string) => Promise<boolean>;
  cancelChallenge: (challengeId: string) => Promise<boolean>;
  submitEvidence: (
    challengeId: string,
    input: { summary: string; mediaUrl?: string; locationLat?: number; locationLng?: number; isDispute?: boolean }
  ) => Promise<boolean>;
  confirmMutualChallengeWinner: (challengeId: string, winnerId: string) => Promise<boolean>;
  evaluateChallengeWithAiAgent: (challengeId: string, agentId?: string) => Promise<VerificationLogEntry | null>;
  finalizeChallengeAiProposal: (challengeId: string) => Promise<boolean>;
  resolveChallenge: (challengeId: string, winnerId: string, reason: string) => Promise<boolean>;

  // Wallet & Celo EVM actions
  connectPrivateWallet: (provider: EvmWalletProviderName) => Promise<boolean>;
  disconnectPrivateWallet: () => Promise<void>;
  switchCeloChain: (targetChainId: 11142220 | 42220) => Promise<boolean>;
  verifyPrivateWalletOwnership: () => Promise<boolean>;
  verifyCeloDeposit: (txHash: string, amountCelo: number) => Promise<boolean>;
  requestWithdrawal: (grossCelo: number, destinationAddress: string) => Promise<boolean>;
  sendInternalTransfer: (recipientUid: string, amountCelo: number, note?: string) => Promise<boolean>;

  // Autonomous AI Agents (ERC-8004 + Self Protocol)
  agents: AiAgentProfile[];
  verificationLogs: VerificationLogEntry[];
  agentsLoading: boolean;
  selfProtocolStatus: { apiUrl: string; registryAddress: string | null; docsUrl: string };
  refreshAgents: () => Promise<void>;
  registerAiAgent: (input: RegisterAgentInput) => Promise<AiAgentProfile | null>;
  toggleAiAgent: (agentId: string, patch: { active?: boolean; verifierAuthorized?: boolean }) => Promise<boolean>;

  // Social & Chat actions
  startConversationWith: (peerUid: string) => string;
  sendChatMessage: (
    conversationId: string,
    input: {
      kind: ChatMessage['kind'];
      body: string;
      mediaUrl?: string;
      challengeId?: string;
      challengeTitle?: string;
      challengeStakeCelo?: number;
      marketId?: string;
      marketTitle?: string;
      predictionId?: string;
      predictionSide?: 'YES' | 'NO';
      predictionConfidence?: number;
    }
  ) => Promise<void>;
  shareToUserChat: (
    peerUid: string,
    input: {
      kind: 'prediction_card' | 'market_share';
      body: string;
      marketId: string;
      marketTitle: string;
      predictionId?: string;
      predictionSide?: 'YES' | 'NO';
      predictionConfidence?: number;
    }
  ) => Promise<void>;
  markConversationRead: (conversationId: string) => void;
  reportMessage: (messageId: string) => void;
  toggleBlockUser: (targetUid: string) => void;
  toggleFollowUser: (targetUid: string) => Promise<void>;

  // Prediction Markets (Celo pm-AMM) & CrowdCall
  markets: PredictionMarket[];
  selectedMarketId: string | null;
  setSelectedMarketId: (id: string | null) => void;
  openMarketDetail: (marketId: string, tab?: NavTab) => void;
  marketTrades: MarketTradeRecord[];
  marketComments: MarketComment[];
  marketDisputes: MarketDispute[];
  marketAuditLogs: MarketAuditEntry[];
  crowdCallPredictions: CrowdCallPrediction[];
  predictionGroups: PredictionGroup[];
  approvedSources: ApprovedResolutionSource[];
  commentReports: CommentAbuseReport[];
  userStatsByUid: Record<string, UserPredictionStats>;
  celoWalletBalances: CeloWalletBalances | null;
  userPositions: Record<string, { yesRaw: number; noRaw: number; lpRaw: number }>;
  pmAmmMarketCount: number;
  pmAmmSyncLoading: boolean;
  pmAmmRpcError: string | null;
  refreshOnChainMarkets: (force?: boolean) => Promise<void>;
  refreshWalletBalances: () => Promise<void>;
  refreshCrowdCallState: () => Promise<void>;
  submitCrowdCallPrediction: (input: {
    marketId: string;
    side: CrowdCallSide;
    confidence: number;
    rationale?: string;
    visibility?: 'public' | 'group';
    groupId?: string;
  }) => Promise<CrowdCallPrediction | null>;
  updateCrowdCallStance: (input: {
    predictionId: string;
    side: CrowdCallSide;
    confidence: number;
    note?: string;
  }) => Promise<CrowdCallPrediction | null>;
  createPredictionGroup: (input: {
    name: string;
    description: string;
    category: PredictionCategoryId | 'all';
    privacy: 'public' | 'private';
  }) => Promise<PredictionGroup | null>;
  joinPredictionGroup: (input: { groupId: string; inviteCode?: string }) => Promise<boolean>;
  createPredictionMarket: (input: {
    title: string;
    description: string;
    category: PredictionCategoryId;
    closingTimeIso: string;
    openingTimeIso?: string;
    resolutionDeadlineIso?: string;
    imageUrl?: string;
    resolutionRules: string;
    evidenceSource: string;
    approvedSourceId?: string;
    approvedSourceLabel?: string;
    resolverRole: ResolverRole;
    disputeWindowHours: number;
    initialLiquidityCelo: number;
    initialProbPct: number;
    feeBps: number;
    isDynamic: boolean;
  }) => Promise<PredictionMarket | null>;
  tradePredictionMarket: (input: {
    marketId: string;
    mode: 'buy' | 'sell';
    side: 'yes' | 'no';
    amountUi: number;
  }) => Promise<boolean>;
  redeemPredictionMarket: (marketId: string) => Promise<boolean>;
  resolvePredictionMarket: (input: {
    marketId: string;
    winningOutcome: boolean;
    evidenceUrl: string;
    notes?: string;
  }) => Promise<boolean>;
  submitMarketDispute: (input: {
    marketId: string;
    reason: string;
    evidenceUrl: string;
  }) => Promise<boolean>;
  reviewMarketDispute: (
    disputeId: string,
    status: 'Under Review' | 'Upheld' | 'Dismissed',
    note: string
  ) => Promise<boolean>;
  addMarketComment: (
    marketId: string,
    body: string,
    sideStance?: 'YES' | 'NO' | 'NEUTRAL',
    parentCommentId?: string
  ) => Promise<boolean>;
  reportMarketComment: (commentId: string, marketId: string, reason: string) => Promise<boolean>;

  // Profile, Referrals & Admin actions
  updateUserProfile: (patch: Partial<UserProfile>) => Promise<void>;
  requestAccountDeletion: () => Promise<void>;
  redeemReward: (rewardTitle: string, pointsCost: number) => Promise<boolean>;
  adminToggleUserSuspension: (targetUid: string) => void;
  adminUpdateAppFeeBps: (newFeeBps: number) => void;
  adminAddSportsFixture: (fixture: Omit<SportsFixture, 'id'>) => void;
  adminAddMoviePrediction: (movie: Omit<MoviePredictionItem, 'id'>) => void;
  adminSettleMoviePrediction: (movieId: string, officialOutcome: string) => void;
  adminModerateComment: (
    commentId: string,
    moderationStatus: 'visible' | 'flagged' | 'hidden',
    reportId?: string
  ) => void;
  adminUpdateMarketSchedule: (
    marketId: string,
    patch: {
      openingTime?: string;
      closingTime?: string;
      resolutionDeadline?: string;
      status?: 'Open' | 'Closed';
      featured?: boolean;
    }
  ) => void;
  adminToggleApprovedSource: (sourceId: string) => void;
  adminAddApprovedSource: (name: string, domain: string, categories: PredictionCategoryId[]) => void;
}

const VeriFiContext = createContext<VeriFiContextValue | null>(null);

function readSavedAppSession(): {
  uid: string;
  name: string;
  nickname: string;
  username: string;
  gmail: string;
  location: string;
  ownReferralCode: string;
  isAdmin: boolean;
  authenticatorEnabled: boolean;
} | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem('verifi_app_session');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.uid && parsed?.gmail) {
      return {
        uid: String(parsed.uid),
        name: String(parsed.name || ''),
        nickname: String(parsed.nickname || ''),
        username: String(parsed.username || ''),
        gmail: String(parsed.gmail),
        location: String(parsed.location || 'GLOBAL'),
        ownReferralCode: String(parsed.ownReferralCode || ''),
        isAdmin: Boolean(parsed.isAdmin || parsed.gmail === 'blessedogle52@gmail.com'),
        authenticatorEnabled: Boolean(parsed.authenticatorEnabled),
      };
    }
  } catch {
    // ignore invalid JSON
  }
  return null;
}

export function VeriFiProvider({ children }: { children: React.ReactNode }) {
  const initialAppSession = React.useMemo(() => readSavedAppSession(), []);
  const [authMode, setAuthMode] = useState<'unauthenticated' | 'firebase' | 'demo'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') {
        return 'demo';
      }
    }
    return initialAppSession ? 'demo' : 'unauthenticated';
  });
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [gmailAccessToken, setGmailAccessTokenState] = useState<string | null>(null);
  const [gmailAuthError, setGmailAuthError] = useState<string | null>(null);
  const [appSessionToken, setAppSessionToken] = useState<string | null>(null);
  const [authenticatorEnabled, setAuthenticatorEnabled] = useState<boolean>(
    () => Boolean(initialAppSession?.authenticatorEnabled)
  );
  const isSigningInWithGmailRef = React.useRef(false);

  const [currentUser, setCurrentUser] = useState<UserProfile>(() =>
    initialAppSession
      ? {
          ...DEMO_CURRENT_USER,
          uid: initialAppSession.uid,
          username: initialAppSession.username || DEMO_CURRENT_USER.username,
          displayName: initialAppSession.name || DEMO_CURRENT_USER.displayName,
          nickname: initialAppSession.nickname || '',
          email: initialAppSession.gmail,
          jurisdictionCode: initialAppSession.location || 'GLOBAL',
          referralCode: initialAppSession.ownReferralCode || DEMO_CURRENT_USER.referralCode,
          isAdmin: initialAppSession.isAdmin,
          emailVerified: true,
          completedChallenges: 0,
          wins: 0,
          losses: 0,
          followingIds: [],
          blockedUserIds: [],
        }
      : DEMO_CURRENT_USER
  );
  const [wallet, setWallet] = useState<WalletAccount>(DEMO_WALLET_ACCOUNT);
  const [ledger, setLedger] = useState<WalletLedgerEntry[]>(DEMO_LEDGER);
  const [challenges, setChallenges] = useState<Challenge[]>(DEMO_CHALLENGES);
  const [users, setUsers] = useState<UserProfile[]>(DEMO_USERS);
  const [categories] = useState<CategoryConfig[]>(INITIAL_CATEGORIES);
  const [conversations, setConversations] = useState<Conversation[]>(DEMO_CONVERSATIONS);
  const [messages, setMessages] = useState<ChatMessage[]>(DEMO_MESSAGES);
  const [referrals] = useState<ReferralRecord[]>(DEMO_REFERRALS);
  const [redemptions, setRedemptions] = useState<RedemptionRecord[]>(DEMO_REDEMPTIONS);
  const [sportsFixtures, setSportsFixtures] = useState<SportsFixture[]>(DEMO_SPORTS_FIXTURES);
  const [moviePredictions, setMoviePredictions] = useState<MoviePredictionItem[]>(DEMO_MOVIE_PREDICTIONS);
  const [locationPrompts] = useState<LocationPrompt[]>(DEMO_LOCATION_PROMPTS);
  const [todPrompts] = useState<TruthOrDarePrompt[]>(DEMO_TOD_PROMPTS);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>(DEMO_AUDIT_LOGS);
  const [notifications] = useState<AppNotification[]>([
    {
      id: 'notif_1',
      uid: 'demo_user_alex',
      title: 'Challenge Invitation',
      body: 'maya_k invited you to North London vs Milan: Both Teams to Score.',
      read: false,
      linkTab: 'explore',
      createdAt: '2026-11-17T18:05:00.000Z',
    },
  ]);

  const [agents, setAgents] = useState<AiAgentProfile[]>([]);
  const [verificationLogs, setVerificationLogs] = useState<VerificationLogEntry[]>([]);
  const [agentsLoading, setAgentsLoading] = useState(false);
  const [selfProtocolStatus, setSelfProtocolStatus] = useState<{
    apiUrl: string;
    registryAddress: string | null;
    docsUrl: string;
  }>({
    apiUrl: 'https://agent-api.self.xyz',
    registryAddress: null,
    docsUrl: 'https://docs.self.xyz/agent-id',
  });

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [initialDeepMarketId] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('market');
    }
    return null;
  });
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('market')) {
        return params.get('crowdcall') === '1' ? 'crowdcall' : 'market_detail';
      }
      const tab = params.get('tab') as NavTab | null;
      if (tab === 'crowdcall' || tab === 'challenge_arena' || tab === 'verification') return tab;
    }
    return 'home';
  });
  const [markets, setMarkets] = useState<PredictionMarket[]>([]);
  const [firestoreMarketMeta, setFirestoreMarketMeta] = useState<Record<string, Partial<PredictionMarket>>>({});
  const [selectedMarketId, setSelectedMarketId] = useState<string | null>(initialDeepMarketId);
  const [marketTrades, setMarketTrades] = useState<MarketTradeRecord[]>([]);
  const [marketComments, setMarketComments] = useState<MarketComment[]>([]);
  const [marketDisputes, setMarketDisputes] = useState<MarketDispute[]>([]);
  const [marketAuditLogs, setMarketAuditLogs] = useState<MarketAuditEntry[]>([]);
  const [crowdCallPredictions, setCrowdCallPredictions] = useState<CrowdCallPrediction[]>(
    INITIAL_CROWDCALL_SEED
  );
  const [predictionGroups, setPredictionGroups] = useState<PredictionGroup[]>(
    INITIAL_PREDICTION_GROUPS
  );
  const [approvedSources, setApprovedSources] = useState<ApprovedResolutionSource[]>(
    INITIAL_APPROVED_SOURCES
  );
  const [commentReports, setCommentReports] = useState<CommentAbuseReport[]>([]);
  const [celoWalletBalances, setCeloWalletBalances] = useState<CeloWalletBalances | null>(null);
  const [userPositions, setUserPositions] = useState<
    Record<string, { yesRaw: number; noRaw: number; lpRaw: number }>
  >({});
  const [pmAmmMarketCount, setPmAmmMarketCount] = useState(0);
  const [pmAmmSyncLoading, setPmAmmSyncLoading] = useState(false);
  const [pmAmmRpcError, setPmAmmRpcError] = useState<string | null>(null);
  const [sharedChallengeId, setSharedChallengeIdState] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = params.get('challenge');
      if (fromUrl) {
        try {
          sessionStorage.setItem('verifi_pending_challenge', fromUrl);
        } catch {
          // ignore
        }
        return fromUrl;
      }
      try {
        return sessionStorage.getItem('verifi_pending_challenge');
      } catch {
        return null;
      }
    }
    return null;
  });
  const [veriBotOpen, setVeriBotOpen] = useState(false);
  const [veriBotContextChallenge, setVeriBotContextChallenge] = useState<Challenge | null>(null);
  const [appFeeBps, setAppFeeBps] = useState<number>(DEFAULT_APP_FEE_BPS);

  const setSharedChallengeId = (id: string | null) => {
    setSharedChallengeIdState(id);
    if (typeof window !== 'undefined') {
      try {
        if (id) {
          sessionStorage.setItem('verifi_pending_challenge', id);
        } else {
          sessionStorage.removeItem('verifi_pending_challenge');
          const url = new URL(window.location.href);
          if (url.searchParams.has('challenge')) {
            url.searchParams.delete('challenge');
            window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          }
        }
      } catch {
        // ignore
      }
    }
  };

  const [treasuryBalanceMicroCelo, setTreasuryBalanceMicroCelo] = useState<number>(
    celoToMicroCelo(0.25)
  );
  const [runtimeConfig, setRuntimeConfig] = useState<PublicRuntimeConfig | null>(null);
  const [simulatedWallet, setSimulatedWallet] = useState<SimulatedCeloWallet>(
    INITIAL_SIMULATED_CELO_WALLET
  );
  const [sportsFixturesNotice, setSportsFixturesNotice] = useState<string | null>(null);
  const [celoNetworkInfo, setCeloNetworkInfo] = useState<CeloNetworkInfo>({
    online: false,
    simulated: true,
    edition: 'Celo Edition',
    networkKey: 'simulated',
    networkName: 'Celo Sepolia Testnet',
    chainId: 11142220,
    demoMode: true,
    adapterMode: 'simulated',
    rpcConfigured: true,
    rpcUrl: 'https://forno.celo-sepolia.celo-testnet.org',
    escrowConfigured: false,
    escrowAddress: null,
    challengeManagerAddress: null,
    treasuryAddress: null,
    agentRegistryAddress: null,
    predictionMarketAddress: null,
    appFeeBps: DEFAULT_APP_FEE_BPS,
    blockNumber: null,
    explorerBaseUrl: 'https://celo-sepolia.blockscout.com',
    notices: [],
  });

  const pushToast = (tone: ToastMessage['tone'], title: string, description?: string) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, title, description }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  };

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const mergeMarketWithMeta = (
    onChain: PredictionMarket,
    meta?: Partial<PredictionMarket>
  ): PredictionMarket => {
    if (!meta) return onChain;
    const isResolvedOnChain = onChain.resolved;
    const status = isResolvedOnChain
      ? 'Resolved'
      : meta.status === 'Disputed' || meta.status === 'Closed'
      ? meta.status
      : onChain.status;
    return {
      ...onChain,
      description: meta.description || onChain.description,
      category: meta.category || onChain.category,
      resolutionRules: meta.resolutionRules || onChain.resolutionRules,
      evidenceSource: meta.evidenceSource || onChain.evidenceSource,
      resolverRole: meta.resolverRole || onChain.resolverRole,
      resolverDisclosure: meta.resolverDisclosure || onChain.resolverDisclosure,
      disputeWindowHours: meta.disputeWindowHours ?? onChain.disputeWindowHours,
      creatorUid: meta.creatorUid || onChain.creatorUid,
      creatorUsername: meta.creatorUsername || onChain.creatorUsername,
      imageUrl: meta.imageUrl || onChain.imageUrl,
      openingTime: meta.openingTime || onChain.openingTime,
      closingTime: meta.closingTime || onChain.closingTime,
      resolutionDeadline: meta.resolutionDeadline || onChain.resolutionDeadline,
      approvedSourceId: meta.approvedSourceId || onChain.approvedSourceId,
      approvedSourceLabel: meta.approvedSourceLabel || onChain.approvedSourceLabel,
      featured: meta.featured ?? onChain.featured,
      resolvedEvidenceUrl: meta.resolvedEvidenceUrl || onChain.resolvedEvidenceUrl,
      resolvedNotes: meta.resolvedNotes || onChain.resolvedNotes,
      resolvedTxHash: meta.resolvedTxHash || onChain.resolvedTxHash,
      status,
    };
  };

  const refreshAgents = async () => {
    setAgentsLoading(true);
    try {
      const res = await fetch('/api/agents');
      if (!res.ok) return;
      const json = await res.json();
      if (Array.isArray(json.agents)) setAgents(json.agents);
      if (Array.isArray(json.verificationLogs)) setVerificationLogs(json.verificationLogs);
      if (json.selfProtocol) {
        setSelfProtocolStatus({
          apiUrl: json.selfProtocol.apiUrl || 'https://agent-api.self.xyz',
          registryAddress: json.selfProtocol.registryAddress || null,
          docsUrl: json.selfProtocol.docsUrl || 'https://docs.self.xyz/agent-id',
        });
      }
    } catch {
      // ignore non-fatal startup race
    } finally {
      setAgentsLoading(false);
    }
  };

  const refreshCrowdCallState = async () => {
    try {
      const res = await fetch(
        `/api/crowdcall/state?viewerUid=${encodeURIComponent(currentUser.uid)}`
      );
      if (!res.ok) return;
      const json = await res.json();
      if (Array.isArray(json.predictions)) {
        setCrowdCallPredictions((prev) => {
          const map = new Map<string, CrowdCallPrediction>();
          for (const seed of INITIAL_CROWDCALL_SEED) map.set(seed.id, seed);
          for (const item of prev) map.set(item.id, item);
          for (const srv of json.predictions as CrowdCallPrediction[]) map.set(srv.id, srv);
          return Array.from(map.values()).sort(
            (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
          );
        });
      }
      if (Array.isArray(json.groups)) {
        setPredictionGroups((prev) => {
          const map = new Map<string, PredictionGroup>();
          for (const seed of INITIAL_PREDICTION_GROUPS) map.set(seed.id, seed);
          for (const item of prev) map.set(item.id, item);
          for (const srv of json.groups as PredictionGroup[]) map.set(srv.id, srv);
          return Array.from(map.values()).sort(
            (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
          );
        });
      }
      if (Array.isArray(json.commentReports)) {
        setCommentReports(json.commentReports);
      }
    } catch {
      // Non-fatal if offline
    }
  };

  const refreshOnChainMarkets = async (force = false) => {
    setPmAmmSyncLoading(true);
    setPmAmmRpcError(null);
    try {
      const res = await fetch(`/api/markets/onchain${force ? '?force=1' : ''}`);
      const json = await res.json();
      if (!res.ok && (!json.markets || json.markets.length === 0)) {
        throw new Error(json.error || 'Unable to sync Celo prediction markets.');
      }
      const rawMarkets: PredictionMarket[] = Array.isArray(json.markets) ? json.markets : [];
      const merged = rawMarkets.map((m) => mergeMarketWithMeta(m, firestoreMarketMeta[m.id]));
      setMarkets(merged);
      setPmAmmMarketCount(Number(json.marketCount || merged.length));
      if (merged.length > 0 && !selectedMarketId) {
        setSelectedMarketId(merged[0].id);
      }
      if (json.error) {
        setPmAmmRpcError(json.error);
      }
    } catch (err) {
      setPmAmmRpcError(
        err instanceof Error ? err.message : 'Unable to reach Celo RPC.'
      );
    } finally {
      setPmAmmSyncLoading(false);
    }
  };

  const pmAmmRuntimeConfig: CeloPmRuntimeConfig = {
    contractAddress: celoNetworkInfo.predictionMarketAddress,
    chainId: currentUser.connectedChainId || celoNetworkInfo.chainId,
    rpcUrl: celoNetworkInfo.rpcUrl,
  };

  const isSimulatedMode =
    authMode === 'demo' ||
    celoNetworkInfo.adapterMode === 'simulated' ||
    !celoNetworkInfo.escrowConfigured;

  const refreshWalletBalances = async () => {
    const simPositions: Record<string, { yesRaw: number; noRaw: number; lpRaw: number }> = {};
    for (const [mId, pos] of Object.entries(simulatedWallet.positionsByMarket)) {
      simPositions[mId] = { yesRaw: pos.yesRaw, noRaw: pos.noRaw, lpRaw: 0 };
    }

    if (!currentUser.connectedEvmAddress) {
      setCeloWalletBalances(null);
      setUserPositions(simPositions);
      return;
    }
    try {
      const targetChain = currentUser.connectedChainId || celoNetworkInfo.chainId;
      const balances = await fetchCeloWalletBalances(
        currentUser.connectedEvmAddress,
        targetChain,
        celoNetworkInfo.rpcUrl
      );
      setCeloWalletBalances(balances);

      if (markets.length > 0 && celoNetworkInfo.predictionMarketAddress) {
        const livePos = await fetchUserPositionsForCeloMarkets(
          currentUser.connectedEvmAddress,
          markets,
          pmAmmRuntimeConfig
        );
        setUserPositions({ ...simPositions, ...livePos });
      } else {
        setUserPositions(simPositions);
      }
    } catch {
      setCeloWalletBalances(null);
      setUserPositions(simPositions);
    }
  };

  useEffect(() => {
    void testFirestoreConnection();
    void refreshOnChainMarkets(false);
    void refreshCrowdCallState();
    void refreshAgents();

    fetch('/api/config/status')
      .then((r) => r.json())
      .then((cfg: PublicRuntimeConfig) => {
        if (cfg?.appName === 'Veri-Fi') {
          setRuntimeConfig(cfg);
          setAppFeeBps(cfg.appFeeBps);
        }
      })
      .catch(() => {});

    fetch('/api/celo/network-info')
      .then((r) => r.json())
      .then((data) => {
        if (data?.chainId) {
          setCeloNetworkInfo(data);
        }
      })
      .catch(() => {});

    fetch('/api/sports/fixtures')
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data?.fixtures)) {
          setSportsFixtures(data.fixtures);
        }
        if (data?.notice) {
          setSportsFixturesNotice(data.notice);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const simPositions: Record<string, { yesRaw: number; noRaw: number; lpRaw: number }> = {};
    for (const [mId, pos] of Object.entries(simulatedWallet.positionsByMarket)) {
      simPositions[mId] = { yesRaw: pos.yesRaw, noRaw: pos.noRaw, lpRaw: 0 };
    }
    setUserPositions((prev) => ({ ...prev, ...simPositions }));
  }, [simulatedWallet.positionsByMarket]);

  useEffect(() => {
    void refreshCrowdCallState();
  }, [currentUser.uid]);

  useEffect(() => {
    if (Object.keys(firestoreMarketMeta).length === 0) return;
    setMarkets((prev) => prev.map((m) => mergeMarketWithMeta(m, firestoreMarketMeta[m.id])));
  }, [firestoreMarketMeta]);

  useEffect(() => {
    void refreshWalletBalances();
  }, [currentUser.connectedEvmAddress, currentUser.connectedChainId, markets.length]);

  const pendingAuthDraftRef = React.useRef<Omit<AuthRegistrationDraft, 'password'> | null>(null);

  const loadCachedRegDraft = (uid: string): Omit<AuthRegistrationDraft, 'password'> | null => {
    if (pendingAuthDraftRef.current) return pendingAuthDraftRef.current;
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem(`verifi_reg_draft_${uid}`);
      if (!raw) return null;
      return JSON.parse(raw) as Omit<AuthRegistrationDraft, 'password'>;
    } catch {
      return null;
    }
  };

  const persistUserDocsFromDraft = async (
    user: FirebaseUser,
    draft: Omit<AuthRegistrationDraft, 'password'> | null
  ) => {
    const userRef = doc(db, 'users', user.uid);
    const privateRef = doc(db, 'users', user.uid, 'private', 'info');
    const [snap, privateSnap] = await Promise.all([getDoc(userRef), getDoc(privateRef)]);
    const fallbackName = (user.displayName || user.email?.split('@')[0] || 'challenger').replace(
      /[^a-zA-Z0-9_]/g,
      '_'
    );
    const chosenDisplayName = draft?.name?.trim() || user.displayName || fallbackName;
    const chosenNickname = draft?.nickname?.trim() || '';
    const chosenLocation = draft?.location?.trim().toUpperCase() || '';
    const chosenUsername = deriveSafeUsername(
      chosenNickname,
      chosenDisplayName,
      draft?.gmail || user.email || '',
      user.uid.slice(0, 6)
    );

    if (!snap.exists() && user.emailVerified) {
      const refCode = `VERI-${user.uid.slice(0, 6).toUpperCase()}`;
      await setDoc(userRef, {
        uid: user.uid,
        username: chosenUsername,
        displayName: chosenDisplayName.slice(0, 64),
        nickname: chosenNickname.slice(0, 32),
        bio: 'Veri-Fi Predictor on Celo.',
        avatarUrl: user.photoURL || '/src/assets/images/verifi_logo_mark_1795017981359.jpg',
        showStats: true,
        completedChallenges: 0,
        wins: 0,
        losses: 0,
        followingIds: [],
        referralCode: refCode,
        status: 'active',
        isOnline: true,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(privateRef, {
        uid: user.uid,
        email: user.email || draft?.gmail || '',
        ageVerified: true,
        jurisdictionCode: (chosenLocation || 'GLOBAL').slice(0, 16),
        dailyStakeLimitCelo: 25,
        blockedUserIds: [],
        walletVerified: false,
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'wallet_accounts', user.uid), {
        uid: user.uid,
        availableMicroCelo: 0,
        lockedMicroCelo: 0,
        pendingMicroCelo: 0,
        totalWinningsMicroCelo: 0,
        updatedAt: serverTimestamp(),
      });

      const normRef = normalizeReferralCode(draft?.referralCode);
      if (normRef) {
        try {
          const refSnap = await getDocs(
            query(collection(db, 'users'), where('referralCode', '==', normRef), limit(1))
          );
          if (!refSnap.empty) {
            const referrerDoc = refSnap.docs[0];
            if (referrerDoc.id !== user.uid) {
              const referralId = `ref_${user.uid}`;
              await setDoc(doc(db, 'referrals', referralId), {
                id: referralId,
                referrerUid: referrerDoc.id,
                referredUid: user.uid,
                referredUsername: chosenNickname || chosenDisplayName || 'member',
                pointsAwarded: 100,
                milestone: 'registered',
                status: 'pending',
                createdAt: serverTimestamp(),
              });
            }
          }
        } catch {
          // Optional referral code attribution should not block user bootstrap
        }
      }

      if (typeof window !== 'undefined') {
        try {
          localStorage.removeItem(`verifi_reg_draft_${user.uid}`);
        } catch {
          // ignore
        }
      }
    }
    return { snap, privateSnap, chosenUsername, chosenDisplayName, chosenNickname, chosenLocation };
  };

  useEffect(() => {
    void configureFirebaseAuthProviders();
    if (EMAIL_PASSWORD_SIGN_IN_METHOD !== EmailAuthProvider.EMAIL_PASSWORD_SIGN_IN_METHOD) {
      void setPersistence(auth, browserLocalPersistence).catch(() => {});
    }
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        if (!isSigningInWithGmailRef.current) {
          setGmailAccessTokenState(getGmailAccessToken());
        }
        setAuthMode('firebase');
        const draft = loadCachedRegDraft(user.uid);
        try {
          const {
            snap,
            privateSnap,
            chosenUsername,
            chosenDisplayName,
            chosenNickname,
            chosenLocation,
          } = await persistUserDocsFromDraft(user, draft);

          if (snap.exists()) {
            const d = snap.data();
            const priv = privateSnap.exists() ? privateSnap.data() : null;
            setCurrentUser((prev) => ({
              ...prev,
              uid: user.uid,
              username: d.username || chosenUsername,
              displayName: draft?.name?.trim() || d.displayName || user.displayName || 'Veri-Fi User',
              nickname: draft?.nickname?.trim() || d.nickname || '',
              email: user.email || undefined,
              jurisdictionCode:
                chosenLocation || (priv?.jurisdictionCode as string) || prev.jurisdictionCode || 'GLOBAL',
              bio: d.bio || '',
              avatarUrl: d.avatarUrl || '/src/assets/images/verifi_logo_mark_1795017981359.jpg',
              showStats: Boolean(d.showStats ?? true),
              completedChallenges: Number(d.completedChallenges || 0),
              wins: Number(d.wins || 0),
              losses: Number(d.losses || 0),
              followingIds: Array.isArray(d.followingIds) ? d.followingIds : [],
              referralCode: d.referralCode || `VERI-${user.uid.slice(0, 6).toUpperCase()}`,
              status: d.status || 'active',
              isAdmin: user.email === 'blessedogle52@gmail.com',
              emailVerified: user.emailVerified,
              connectedEvmAddress: priv?.connectedEvmAddress || prev.connectedEvmAddress,
              walletVerified: Boolean(priv?.walletVerified ?? prev.walletVerified),
              dailyStakeLimitCelo: Number(
                priv?.dailyStakeLimitCelo ?? priv?.dailyStakeLimitSol ?? prev.dailyStakeLimitCelo ?? 25
              ),
            }));
          } else {
            setCurrentUser((prev) => ({
              ...prev,
              uid: user.uid,
              username: chosenUsername,
              displayName: chosenDisplayName,
              nickname: chosenNickname,
              followingIds: [],
              email: user.email || undefined,
              jurisdictionCode: chosenLocation || prev.jurisdictionCode || 'GLOBAL',
              isAdmin: user.email === 'blessedogle52@gmail.com',
              emailVerified: user.emailVerified,
              referralCode: `VERI-${user.uid.slice(0, 6).toUpperCase()}`,
            }));
          }
        } catch (err) {
          console.warn('Firestore profile bootstrap warning:', err);
        }
      } else {
        clearGmailAccessToken();
        setGmailAccessTokenState(null);
        if (typeof window !== 'undefined') {
          try {
            const rawSession = localStorage.getItem('verifi_app_session');
            if (rawSession) {
              const saved = JSON.parse(rawSession) as {
                uid?: string;
                name?: string;
                nickname?: string;
                username?: string;
                gmail?: string;
                location?: string;
                ownReferralCode?: string;
                isAdmin?: boolean;
                authenticatorEnabled?: boolean;
              };
              if (saved?.uid && saved?.gmail) {
                setAuthMode('demo');
                setAuthenticatorEnabled(Boolean(saved.authenticatorEnabled));
                setCurrentUser((prev) => ({
                  ...prev,
                  uid: saved.uid!,
                  username: saved.username || prev.username,
                  displayName: saved.name || prev.displayName,
                  nickname: saved.nickname || '',
                  email: saved.gmail,
                  jurisdictionCode: saved.location || prev.jurisdictionCode || 'GLOBAL',
                  referralCode: saved.ownReferralCode || prev.referralCode,
                  isAdmin: Boolean(saved.isAdmin || saved.gmail === 'blessedogle52@gmail.com'),
                  emailVerified: true,
                }));
              }
            }
          } catch {
            // ignore corrupted session storage
          }
        }
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Firestore real-time subscriptions when signed into Firebase
  useEffect(() => {
    if (authMode !== 'firebase' || !firebaseUser) return;

    const unsubChallenges = onSnapshot(
      query(
        collection(db, 'challenges'),
        where('category', 'in', [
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
      ),
      (snap) => {
        if (!snap.empty) {
          const live = snap.docs.map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              challengeKey: d.challengeKey,
              creatorId: d.creatorId,
              creatorUsername: d.creatorUsername,
              creatorWalletAddress: d.creatorWalletAddress,
              opponentId: d.opponentId,
              opponentUsername: d.opponentUsername,
              opponentWalletAddress: d.opponentWalletAddress,
              invitedUid: d.invitedUid,
              invitedUsername: d.invitedUsername,
              hasDeadline: d.hasDeadline !== false,
              category: d.category,
              title: d.title,
              description: d.description,
              challengeType: d.challengeType,
              rules: d.rules,
              stakeMicroCelo: Number(d.stakeMicroCelo ?? d.stakeLamports ?? 0),
              verificationMethod: d.verificationMethod,
              status: d.status,
              escrowContractAddress: d.escrowContractAddress ?? d.escrowPda,
              challengeManagerAddress: d.challengeManagerAddress,
              escrowTxHash: d.escrowTxHash ?? d.escrowTxSignature,
              settlementTxHash: d.settlementTxHash,
              chainId: d.chainId ? Number(d.chainId) : undefined,
              winnerId: d.winnerId,
              creatorConfirmedWinnerId: d.creatorConfirmedWinnerId,
              opponentConfirmedWinnerId: d.opponentConfirmedWinnerId,
              aiProposal: d.aiProposal,
              expiresAt:
                d.expiresAt instanceof Timestamp
                  ? d.expiresAt.toDate().toISOString()
                  : String(d.expiresAt),
              createdAt:
                d.createdAt instanceof Timestamp
                  ? d.createdAt.toDate().toISOString()
                  : new Date().toISOString(),
              updatedAt:
                d.updatedAt instanceof Timestamp
                  ? d.updatedAt.toDate().toISOString()
                  : new Date().toISOString(),
              evidence: Array.isArray(d.evidence) ? d.evidence : [],
              isDemoData: false,
            } as Challenge;
          });
          setChallenges(live);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'challenges')
    );

    const unsubWallet = onSnapshot(
      doc(db, 'wallet_accounts', firebaseUser.uid),
      (docSnap) => {
        if (docSnap.exists()) {
          const d = docSnap.data();
          setWallet({
            uid: firebaseUser.uid,
            availableMicroCelo: Number(d.availableMicroCelo ?? d.availableLamports ?? 0),
            lockedMicroCelo: Number(d.lockedMicroCelo ?? d.lockedLamports ?? 0),
            pendingMicroCelo: Number(d.pendingMicroCelo ?? d.pendingLamports ?? 0),
            totalWinningsMicroCelo: Number(d.totalWinningsMicroCelo ?? d.totalWinningsLamports ?? 0),
            updatedAt: new Date().toISOString(),
          });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `wallet_accounts/${firebaseUser.uid}`)
    );

    const unsubLedger = onSnapshot(
      query(
        collection(db, 'wallet_ledger'),
        where('uid', '==', firebaseUser.uid),
        orderBy('createdAt', 'desc')
      ),
      (snap) => {
        const items = snap.docs.map((dSnap) => {
          const d = dSnap.data();
          const txHash = d.txHash ?? d.txSignature;
          const chainId = Number(d.chainId || 11142220);
          return {
            id: dSnap.id,
            uid: d.uid,
            type: d.type,
            grossMicroCelo: Number(d.grossMicroCelo ?? d.grossLamports ?? 0),
            appFeeMicroCelo: Number(d.appFeeMicroCelo ?? d.appFeeLamports ?? 0),
            netMicroCelo: Number(d.netMicroCelo ?? d.netLamports ?? 0),
            status: d.status,
            idempotencyKey: d.idempotencyKey,
            txHash,
            chainId,
            explorerUrl: txHash && !String(txHash).startsWith('0xSIM_') ? getCeloExplorerTxUrl(txHash, chainId) : undefined,
            counterparty: d.counterparty,
            challengeId: d.challengeId,
            note: d.note,
            createdAt:
              d.createdAt instanceof Timestamp
                ? d.createdAt.toDate().toISOString()
                : new Date().toISOString(),
          } as WalletLedgerEntry;
        });
        setLedger(items);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'wallet_ledger')
    );

    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), where('status', '==', 'active')),
      (snap) => {
        if (!snap.empty) {
          const list = snap.docs.map((uDoc) => {
            const d = uDoc.data();
            return {
              ...DEMO_CURRENT_USER,
              uid: uDoc.id,
              username: d.username,
              displayName: d.displayName,
              nickname: d.nickname || '',
              bio: d.bio || '',
              avatarUrl: d.avatarUrl || '/src/assets/images/verifi_logo_mark_1795017981359.jpg',
              showStats: Boolean(d.showStats),
              completedChallenges: Number(d.completedChallenges || 0),
              wins: Number(d.wins || 0),
              losses: Number(d.losses || 0),
              followingIds: Array.isArray(d.followingIds) ? d.followingIds : [],
              referralCode: d.referralCode,
              status: d.status,
              isOnline: Boolean(d.isOnline),
              joinedAt:
                d.joinedAt instanceof Timestamp
                  ? d.joinedAt.toDate().toISOString()
                  : new Date().toISOString(),
            } as UserProfile;
          });
          setUsers(list);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'users')
    );

    const unsubMarketsMeta = onSnapshot(
      collection(db, 'prediction_markets'),
      (snap) => {
        const map: Record<string, Partial<PredictionMarket>> = {};
        snap.docs.forEach((docSnap) => {
          const d = docSnap.data();
          map[docSnap.id] = {
            description: d.description,
            category: d.category,
            resolutionRules: d.resolutionRules,
            evidenceSource: d.evidenceSource,
            resolverRole: d.resolverRole,
            resolverDisclosure: d.resolverDisclosure,
            disputeWindowHours: Number(d.disputeWindowHours || 24),
            creatorUid: d.creatorUid,
            creatorUsername: d.creatorUsername,
            imageUrl: d.imageUrl,
            openingTime:
              d.openingTime instanceof Timestamp ? d.openingTime.toDate().toISOString() : d.openingTime,
            resolutionDeadline:
              d.resolutionDeadline instanceof Timestamp
                ? d.resolutionDeadline.toDate().toISOString()
                : d.resolutionDeadline,
            approvedSourceId: d.approvedSourceId,
            approvedSourceLabel: d.approvedSourceLabel,
            featured: Boolean(d.featured),
            status: d.status,
            resolvedEvidenceUrl: d.resolvedEvidenceUrl,
            resolvedNotes: d.resolvedNotes,
            resolvedTxHash: d.resolvedTxHash ?? d.resolvedTxSignature,
          };
        });
        setFirestoreMarketMeta(map);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'prediction_markets')
    );

    const unsubTrades = onSnapshot(
      query(collection(db, 'market_trades'), orderBy('createdAt', 'desc')),
      (snap) => {
        const list = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          const txHash = d.txHash ?? d.txSignature;
          const chainId = Number(d.chainId || 11142220);
          return {
            id: docSnap.id,
            marketId: d.marketId,
            onChainMarketId: Number(d.onChainMarketId),
            marketTitle: d.marketTitle,
            traderUid: d.traderUid,
            traderUsername: d.traderUsername,
            walletAddress: d.walletAddress ?? d.walletPubkey,
            action: d.action,
            collateralAmountRaw: Number(d.collateralAmountRaw),
            sharesAmountRaw: Number(d.sharesAmountRaw),
            feeAmountRaw: Number(d.feeAmountRaw),
            impliedProbabilityAfter: Number(d.impliedProbabilityAfter),
            txHash,
            chainId,
            explorerUrl: txHash && !String(txHash).startsWith('0xSIM_') ? getCeloExplorerTxUrl(txHash, chainId) : undefined,
            status: 'confirmed' as const,
            createdAt:
              d.createdAt instanceof Timestamp
                ? d.createdAt.toDate().toISOString()
                : new Date().toISOString(),
          } as MarketTradeRecord;
        });
        setMarketTrades(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'market_trades')
    );

    const unsubComments = onSnapshot(
      query(collection(db, 'market_comments'), orderBy('createdAt', 'desc')),
      (snap) => {
        const list = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            marketId: d.marketId,
            authorUid: d.authorUid,
            authorUsername: d.authorUsername,
            authorNickname: d.authorNickname || '',
            authorAvatarUrl: '/src/assets/images/verifi_logo_mark_1795017981359.jpg',
            sideStance: d.sideStance || 'NEUTRAL',
            body: d.body,
            parentCommentId: d.parentCommentId,
            reported: Boolean(d.reported),
            reportReason: d.reportReason,
            reportedByUid: d.reportedByUid,
            moderationStatus: d.moderationStatus || 'visible',
            createdAt:
              d.createdAt instanceof Timestamp
                ? d.createdAt.toDate().toISOString()
                : new Date().toISOString(),
          } as MarketComment;
        });
        setMarketComments(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'market_comments')
    );

    const unsubDisputes = onSnapshot(
      query(collection(db, 'market_disputes'), orderBy('createdAt', 'desc')),
      (snap) => {
        const list = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            marketId: d.marketId,
            onChainMarketId: Number(d.onChainMarketId),
            marketTitle: d.marketTitle,
            challengerUid: d.challengerUid,
            challengerUsername: d.challengerUsername,
            reason: d.reason,
            evidenceUrl: d.evidenceUrl,
            status: d.status,
            resolutionNote: d.resolutionNote,
            reviewedBy: d.reviewedBy,
            createdAt:
              d.createdAt instanceof Timestamp
                ? d.createdAt.toDate().toISOString()
                : new Date().toISOString(),
            updatedAt:
              d.updatedAt instanceof Timestamp
                ? d.updatedAt.toDate().toISOString()
                : new Date().toISOString(),
          } as MarketDispute;
        });
        setMarketDisputes(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'market_disputes')
    );

    const unsubMarketAudit = onSnapshot(
      query(collection(db, 'market_audit_logs'), orderBy('createdAt', 'desc')),
      (snap) => {
        const list = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            marketId: d.marketId,
            onChainMarketId: Number(d.onChainMarketId),
            actorUid: d.actorUid,
            actorLabel: d.actorLabel,
            actorRole: d.actorRole,
            action: d.action,
            details: d.details,
            txHash: d.txHash ?? d.txSignature,
            createdAt:
              d.createdAt instanceof Timestamp
                ? d.createdAt.toDate().toISOString()
                : new Date().toISOString(),
          } as MarketAuditEntry;
        });
        setMarketAuditLogs(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'market_audit_logs')
    );

    const unsubCrowdCall = onSnapshot(
      query(collection(db, 'crowdcall_predictions'), where('visibility', '==', 'public')),
      (snap) => {
        if (!snap.empty) {
          const live = snap.docs.map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              marketId: d.marketId,
              marketTitle: d.marketTitle,
              marketCategory: d.marketCategory,
              userId: d.userId,
              username: d.username,
              nickname: d.nickname || '',
              userAvatarUrl: d.userAvatarUrl || '/src/assets/images/verifi_logo_mark_1795017981359.jpg',
              originalSide: d.originalSide,
              originalConfidence: Number(d.originalConfidence),
              currentSide: d.currentSide,
              currentConfidence: Number(d.currentConfidence),
              rationale: d.rationale,
              visibility: d.visibility,
              groupId: d.groupId,
              groupName: d.groupName,
              versions: Array.isArray(d.versions) ? d.versions : [],
              createdAt:
                d.createdAt instanceof Timestamp
                  ? d.createdAt.toDate().toISOString()
                  : String(d.createdAt || new Date().toISOString()),
              updatedAt:
                d.updatedAt instanceof Timestamp
                  ? d.updatedAt.toDate().toISOString()
                  : String(d.updatedAt || new Date().toISOString()),
            } as CrowdCallPrediction;
          });
          setCrowdCallPredictions((prev) => {
            const map = new Map<string, CrowdCallPrediction>();
            for (const p of prev) map.set(p.id, p);
            for (const p of live) map.set(p.id, p);
            return Array.from(map.values()).sort(
              (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
            );
          });
        }
      },
      () => {}
    );

    const unsubPredictionGroups = onSnapshot(
      query(collection(db, 'prediction_groups'), where('privacy', '==', 'public')),
      (snap) => {
        if (!snap.empty) {
          const live = snap.docs.map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              name: d.name,
              description: d.description,
              category: d.category,
              privacy: d.privacy,
              ownerUid: d.ownerUid,
              ownerUsername: d.ownerUsername,
              memberUids: [],
              memberCount: Number(d.memberCount || 1),
              createdAt:
                d.createdAt instanceof Timestamp
                  ? d.createdAt.toDate().toISOString()
                  : new Date().toISOString(),
              updatedAt:
                d.updatedAt instanceof Timestamp
                  ? d.updatedAt.toDate().toISOString()
                  : new Date().toISOString(),
            } as PredictionGroup;
          });
          setPredictionGroups((prev) => {
            const map = new Map<string, PredictionGroup>();
            for (const g of prev) map.set(g.id, g);
            for (const g of live) map.set(g.id, { ...map.get(g.id), ...g });
            return Array.from(map.values());
          });
        }
      },
      () => {}
    );

    return () => {
      unsubChallenges();
      unsubWallet();
      unsubLedger();
      unsubUsers();
      unsubMarketsMeta();
      unsubTrades();
      unsubComments();
      unsubDisputes();
      unsubMarketAudit();
      unsubCrowdCall();
      unsubPredictionGroups();
    };
  }, [authMode, firebaseUser]);

  // Auth methods
  const enterDemoSandbox = () => {
    setCurrentUser(DEMO_CURRENT_USER);
    setWallet(DEMO_WALLET_ACCOUNT);
    setLedger(DEMO_LEDGER);
    setChallenges(DEMO_CHALLENGES);
    setUsers(DEMO_USERS);
    setConversations(DEMO_CONVERSATIONS);
    setMessages(DEMO_MESSAGES);
    setAuthMode('demo');
    setActiveTab('home');
    pushToast(
      'info',
      'Entered Celo Demo Sandbox Preview',
      'Balances and challenges below are clearly marked DEMO CELO demonstration records.'
    );
  };

  const signInWithGoogle = async (draft?: Partial<AuthRegistrationDraft>) => {
    const cleanDraft: Omit<AuthRegistrationDraft, 'password'> | null =
      draft && (draft.name || draft.nickname || draft.location || draft.referralCode || draft.gmail)
        ? {
            name: (draft.name || '').trim(),
            nickname: (draft.nickname || '').trim(),
            gmail: (draft.gmail || '').trim().toLowerCase(),
            referralCode: normalizeReferralCode(draft.referralCode) || undefined,
            location: (draft.location || 'GLOBAL').trim().toUpperCase(),
          }
        : null;
    pendingAuthDraftRef.current = cleanDraft;
    isSigningInWithGmailRef.current = true;
    try {
      const provider = createBasicGoogleSignInProvider(cleanDraft?.gmail);
      const cred = await signInWithPopup(auth, provider);
      const user = cred.user;

      if (cleanDraft && user.emailVerified) {
        const userRef = doc(db, 'users', user.uid);
        const privateRef = doc(db, 'users', user.uid, 'private', 'info');
        const patchName = cleanDraft.name.trim();
        const patchNick = cleanDraft.nickname.trim();
        const patchLocation = cleanDraft.location.trim().toUpperCase();

        if (patchName || patchNick) {
          const existingSnap = await getDoc(userRef);
          if (existingSnap.exists()) {
            await updateDoc(userRef, {
              ...(patchName ? { displayName: patchName.slice(0, 64) } : {}),
              ...(patchNick ? { nickname: patchNick.slice(0, 32) } : {}),
              updatedAt: serverTimestamp(),
            });
          }
        }

        if (patchLocation) {
          const privSnap = await getDoc(privateRef);
          if (privSnap.exists()) {
            await updateDoc(privateRef, {
              jurisdictionCode: patchLocation.slice(0, 16),
              updatedAt: serverTimestamp(),
            });
          }
        }

        const normRef = normalizeReferralCode(cleanDraft.referralCode);
        if (normRef) {
          try {
            const refSnap = await getDocs(
              query(collection(db, 'users'), where('referralCode', '==', normRef), limit(1))
            );
            if (!refSnap.empty) {
              const referrerDoc = refSnap.docs[0];
              if (referrerDoc.id !== user.uid) {
                const referralId = `ref_${user.uid}`;
                await setDoc(doc(db, 'referrals', referralId), {
                  id: referralId,
                  referrerUid: referrerDoc.id,
                  referredUid: user.uid,
                  referredUsername: patchNick || patchName || user.email?.split('@')[0] || 'member',
                  pointsAwarded: 100,
                  milestone: 'registered',
                  status: 'pending',
                  createdAt: serverTimestamp(),
                });
              }
            }
          } catch {
            // Optional referral code attribution should not block login
          }
        }

        setCurrentUser((prev) => ({
          ...prev,
          ...(patchName ? { displayName: patchName.slice(0, 64) } : {}),
          ...(patchNick ? { nickname: patchNick.slice(0, 32) } : {}),
          ...(patchLocation ? { jurisdictionCode: patchLocation.slice(0, 16) } : {}),
        }));
      }

      setActiveTab('home');
      pushToast(
        'success',
        'Signed in with Google',
        'Connected to Firebase Authentication & Firestore.'
      );
    } catch (err: unknown) {
      const currentHostname = typeof window !== 'undefined' ? window.location.hostname : '';
      const formatted = formatGoogleAuthErrorMessage(err, {
        currentHostname,
        projectId: firebaseProjectId,
        isGmailConnect: false,
      });
      throw new Error(formatted);
    } finally {
      pendingAuthDraftRef.current = null;
      isSigningInWithGmailRef.current = false;
    }
  };

  const connectGmailAccount = async (): Promise<string | null> => {
    isSigningInWithGmailRef.current = true;
    setGmailAuthError(null);
    try {
      const provider = createGmailGoogleProvider(currentUser.email);
      const cred = await signInWithPopup(auth, provider);
      const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
      const token = oauthCred?.accessToken || null;
      if (!token) {
        throw new Error('Google did not return a Gmail access token. Please allow Gmail permissions when prompted.');
      }
      setGmailAccessToken(token);
      setGmailAccessTokenState(token);
      setGmailAuthError(null);
      pushToast('success', 'Gmail connected', `Authorized Gmail access for ${cred.user.email || 'your Google account'}.`);
      return token;
    } catch (err: unknown) {
      const currentHostname = typeof window !== 'undefined' ? window.location.hostname : '';
      const message = formatGoogleAuthErrorMessage(err, {
        currentHostname,
        projectId: firebaseProjectId,
        isGmailConnect: true,
      });
      setGmailAuthError(message);
      pushToast('error', 'Gmail authorization failed', message);
      return null;
    } finally {
      isSigningInWithGmailRef.current = false;
    }
  };

  const disconnectGmailSession = () => {
    clearGmailAccessToken();
    setGmailAccessTokenState(null);
    setGmailAuthError(null);
    pushToast('info', 'Gmail disconnected', 'In-memory Gmail session cleared.');
  };

  const loginAdminPortal = async (
    username: string,
    password: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        return { ok: false, error: json.error || 'Invalid administrator login or password.' };
      }

      if (authMode === 'unauthenticated') {
        setAuthMode('demo');
      }
      setCurrentUser((prev) => ({
        ...prev,
        isAdmin: true,
        displayName: prev.uid === DEMO_CURRENT_USER.uid ? 'ADMIN01' : prev.displayName,
        username: prev.uid === DEMO_CURRENT_USER.uid ? 'admin01' : prev.username,
        email: json.adminEmail || 'blessedogle52@gmail.com',
      }));
      setAuditLogs((prev) => [
        {
          id: `aud_${Date.now()}`,
          adminUid: currentUser.uid,
          adminEmail: json.adminEmail || 'blessedogle52@gmail.com',
          action: 'ADMIN_PORTAL_LOGIN',
          targetId: json.adminUsername || 'ADMIN01',
          details: 'Authenticated via Veri-Fi Admin Login Portal.',
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      setActiveTab('admin');
      pushToast('success', 'Admin Console Unlocked', `Signed in as ${json.adminUsername || 'ADMIN01'}.`);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach admin verification server.',
      };
    }
  };

  const loadChallengeById = async (id: string): Promise<Challenge | null> => {
    const cleanId = id.trim();
    if (!cleanId) return null;
    const local = challenges.find((c) => c.id === cleanId);
    if (local) return local;
    if (authMode === 'firebase') {
      try {
        const snap = await getDoc(doc(db, 'challenges', cleanId));
        if (snap.exists()) {
          const d = snap.data();
          const loaded: Challenge = {
            id: snap.id,
            challengeKey: d.challengeKey,
            creatorId: d.creatorId,
            creatorUsername: d.creatorUsername,
            creatorWalletAddress: d.creatorWalletAddress,
            opponentId: d.opponentId,
            opponentUsername: d.opponentUsername,
            opponentWalletAddress: d.opponentWalletAddress,
            category: d.category,
            title: d.title,
            description: d.description,
            challengeType: d.challengeType,
            rules: d.rules,
            stakeMicroCelo: Number(d.stakeMicroCelo ?? d.stakeLamports ?? 0),
            verificationMethod: d.verificationMethod,
            status: d.status,
            escrowContractAddress: d.escrowContractAddress ?? d.escrowPda,
            challengeManagerAddress: d.challengeManagerAddress,
            escrowTxHash: d.escrowTxHash ?? d.escrowTxSignature,
            winnerId: d.winnerId,
            expiresAt:
              d.expiresAt instanceof Timestamp
                ? d.expiresAt.toDate().toISOString()
                : String(d.expiresAt),
            createdAt:
              d.createdAt instanceof Timestamp
                ? d.createdAt.toDate().toISOString()
                : new Date().toISOString(),
            updatedAt:
              d.updatedAt instanceof Timestamp
                ? d.updatedAt.toDate().toISOString()
                : new Date().toISOString(),
            evidence: [],
            isDemoData: false,
          };
          setChallenges((prev) => (prev.some((c) => c.id === loaded.id) ? prev : [loaded, ...prev]));
          return loaded;
        }
      } catch {
        // Return null if inaccessible or missing
      }
    }
    return null;
  };

  const activateLocalAppAccountSession = (
    account: {
      uid: string;
      name: string;
      nickname: string;
      username: string;
      gmail: string;
      location: string;
      ownReferralCode: string;
      isAdmin: boolean;
      authenticatorEnabled?: boolean;
    },
    sessionToken?: string | null
  ) => {
    if (sessionToken) {
      setAppSessionToken(sessionToken);
    }
    setAuthenticatorEnabled(Boolean(account.authenticatorEnabled));
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(
          'verifi_app_session',
          JSON.stringify({
            uid: account.uid,
            name: account.name,
            nickname: account.nickname,
            username: account.username,
            gmail: account.gmail,
            location: account.location,
            ownReferralCode: account.ownReferralCode,
            isAdmin: account.isAdmin,
            authenticatorEnabled: Boolean(account.authenticatorEnabled),
          })
        );
      } catch {
        // ignore storage restrictions
      }
    }
    const nextUserProfile: UserProfile = {
      ...DEMO_CURRENT_USER,
      uid: account.uid,
      username: account.username,
      displayName: account.name,
      nickname: account.nickname,
      email: account.gmail,
      jurisdictionCode: account.location,
      referralCode: account.ownReferralCode,
      isAdmin: account.isAdmin || account.gmail === 'blessedogle52@gmail.com',
      emailVerified: true,
      completedChallenges: 0,
      wins: 0,
      losses: 0,
      followingIds: [],
      blockedUserIds: [],
    };
    setCurrentUser(nextUserProfile);
    setUsers((prev) =>
      prev.some((u) => u.uid === nextUserProfile.uid) ? prev : [nextUserProfile, ...prev]
    );
    setAuthMode('demo');
    setActiveTab('home');
  };

  const registerWithEmail = async (input: AuthRegistrationDraft) => {
    const safeDraft: Omit<AuthRegistrationDraft, 'password'> = {
      name: input.name.trim(),
      nickname: input.nickname.trim(),
      gmail: input.gmail.trim().toLowerCase(),
      referralCode: normalizeReferralCode(input.referralCode) || undefined,
      location: input.location.trim().toUpperCase(),
    };
    pendingAuthDraftRef.current = safeDraft;
    try {
      const cred = await createUserWithEmailAndPassword(auth, safeDraft.gmail, input.password);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(`verifi_reg_draft_${cred.user.uid}`, JSON.stringify(safeDraft));
        } catch {
          // ignore
        }
      }
      await updateProfile(cred.user, { displayName: safeDraft.name });
      await sendEmailVerification(cred.user);
      setCurrentUser((prev) => ({
        ...prev,
        uid: cred.user.uid,
        username: deriveSafeUsername(
          safeDraft.nickname,
          safeDraft.name,
          safeDraft.gmail,
          cred.user.uid.slice(0, 6)
        ),
        displayName: safeDraft.name,
        nickname: safeDraft.nickname,
        email: cred.user.email || safeDraft.gmail,
        jurisdictionCode: safeDraft.location,
        emailVerified: cred.user.emailVerified,
      }));
      setActiveTab('home');
      pushToast(
        'success',
        'Account registered',
        'Verification email sent to your Gmail. Verify your email link to unlock full Firestore syncing.'
      );
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (isFirebaseAuthFallbackCode(err)) {
        const res = await fetch('/api/auth/local/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.account) {
          throw new Error(json.error || 'Unable to register account.');
        }
        activateLocalAppAccountSession(json.account, json.sessionToken);
        pushToast(
          'success',
          'Account registered',
          'Signed in with your Gmail and password. You can also enable Veri-Fi Authenticator in Settings.'
        );
        return;
      }
      if (code === 'auth/email-already-in-use') {
        throw new Error('This Gmail is already registered. Switch to Sign In and enter your password.');
      }
      throw err;
    } finally {
      pendingAuthDraftRef.current = null;
    }
  };

  const loginWithEmail = async (email: string, password: string) => {
    const cleanEmail = email.trim().toLowerCase();
    try {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
      if (cred.user.emailVerified) {
        const draft = loadCachedRegDraft(cred.user.uid);
        await persistUserDocsFromDraft(cred.user, draft);
      }
      setActiveTab('home');
      pushToast('success', 'Welcome back to Veri-Fi');
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (isFirebaseAuthFallbackCode(err)) {
        const res = await fetch('/api/auth/local/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gmail: cleanEmail, password }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.account) {
          throw new Error(json.error || 'Invalid Gmail or password.');
        }
        activateLocalAppAccountSession(json.account, json.sessionToken);
        pushToast('success', 'Welcome back to Veri-Fi', `Signed in as ${json.account.nickname || json.account.name}.`);
        return;
      }
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        throw new Error('Invalid Gmail or password.');
      }
      throw err;
    }
  };

  const checkAuthenticatorStatus = async (gmail: string) => {
    const res = await fetch(`/api/auth/authenticator/status?gmail=${encodeURIComponent(gmail.trim().toLowerCase())}`);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || 'Unable to check authenticator status.');
    }
    return {
      registered: Boolean(json.registered),
      authenticatorEnabled: Boolean(json.authenticatorEnabled),
    };
  };

  const beginAuthenticatorRegistration = async (input: AuthRegistrationDraft) => {
    const res = await fetch('/api/auth/authenticator/begin-register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.enrollmentToken) {
      throw new Error(json.error || 'Unable to start authenticator registration.');
    }
    return {
      enrollmentToken: String(json.enrollmentToken),
      gmail: String(json.gmail),
      secretGrouped: String(json.secretGrouped),
      otpauthUri: String(json.otpauthUri),
    };
  };

  const completeAuthenticatorRegistration = async (enrollmentToken: string, code: string) => {
    const res = await fetch('/api/auth/authenticator/complete-register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enrollmentToken, code }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.account) {
      throw new Error(json.error || 'Unable to verify authenticator code.');
    }
    activateLocalAppAccountSession(json.account, json.sessionToken);
    pushToast(
      'success',
      'Authenticator Verified & Signed In',
      `${json.account.gmail} is now protected and authenticated via Veri-Fi Authenticator.`
    );
  };

  const loginWithAuthenticator = async (gmail: string, code: string) => {
    const res = await fetch('/api/auth/authenticator/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gmail: gmail.trim().toLowerCase(), code }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.account) {
      throw new Error(json.error || 'Invalid Gmail or 6-digit authenticator code.');
    }
    activateLocalAppAccountSession(json.account, json.sessionToken);
    pushToast(
      'success',
      'Signed in via Authenticator',
      `Welcome back, ${json.account.nickname || json.account.name}.`
    );
  };

  const linkPasswordAccountToAuthenticator = async (gmail: string, password: string) => {
    const res = await fetch('/api/auth/authenticator/link-password-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gmail: gmail.trim().toLowerCase(), password }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.otpauthUri || !json.sessionToken) {
      throw new Error(json.error || 'Unable to verify password for authenticator setup.');
    }
    setAppSessionToken(json.sessionToken);
    return {
      secretGrouped: String(json.secretGrouped),
      otpauthUri: String(json.otpauthUri),
    };
  };

  const beginAuthenticatorSetup = async () => {
    if (!appSessionToken) {
      throw new Error('Sign in with your Gmail & password or Authenticator first to verify your session.');
    }
    const res = await fetch('/api/auth/authenticator/setup', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${appSessionToken}`,
      },
      body: JSON.stringify({}),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.otpauthUri) {
      throw new Error(json.error || 'Unable to initialize authenticator setup.');
    }
    return {
      gmail: String(json.gmail),
      secretGrouped: String(json.secretGrouped),
      otpauthUri: String(json.otpauthUri),
    };
  };

  const confirmAuthenticatorSetup = async (code: string) => {
    if (!appSessionToken) {
      throw new Error('Session expired. Please sign in again to activate Authenticator.');
    }
    const res = await fetch('/api/auth/authenticator/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${appSessionToken}`,
      },
      body: JSON.stringify({ code }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.account) {
      throw new Error(json.error || 'Invalid 6-digit authenticator verification code.');
    }
    activateLocalAppAccountSession(json.account, appSessionToken);
    pushToast('success', 'Veri-Fi Authenticator Enabled', 'You can now sign in with your 6-digit TOTP code.');
  };

  const disableAuthenticator = async (verification: { code?: string; password?: string }) => {
    if (!appSessionToken) {
      throw new Error('Sign in again to verify your session before changing Authenticator settings.');
    }
    const res = await fetch('/api/auth/authenticator/disable', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${appSessionToken}`,
      },
      body: JSON.stringify(verification),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.account) {
      throw new Error(json.error || 'Unable to disable Authenticator.');
    }
    activateLocalAppAccountSession(json.account, appSessionToken);
    pushToast('info', 'Veri-Fi Authenticator Disabled', 'Sign in using your Gmail & password or re-enable anytime.');
  };

  const requestPasswordReset = async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email);
      pushToast('success', 'Password reset email sent', `Check ${email} for recovery instructions.`);
    } catch (err: unknown) {
      if (isFirebaseAuthFallbackCode(err)) {
        throw new Error(
          'Password reset emails require this domain to be authorized and Email/Password enabled in Firebase Console, or you can sign in right away using your 6-digit Veri-Fi Authenticator code.'
        );
      }
      throw err;
    }
  };

  const resendVerificationEmail = async () => {
    if (auth.currentUser) {
      await sendEmailVerification(auth.currentUser);
      pushToast('success', 'Verification email sent', 'Check your inbox to verify your account.');
    }
  };

  const refreshEmailVerificationStatus = async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    const updatedUser = auth.currentUser;
    setFirebaseUser(updatedUser);
    if (updatedUser.emailVerified) {
      const draft = loadCachedRegDraft(updatedUser.uid);
      await persistUserDocsFromDraft(updatedUser, draft);
      setCurrentUser((prev) => ({ ...prev, emailVerified: true }));
      pushToast('success', 'Gmail verified', 'Your account and profile are now synced to Firestore.');
      return true;
    }
    pushToast('info', 'Still awaiting verification', 'Open the verification link sent to your Gmail, then click Refresh Status.');
    return false;
  };

  const updateAccountPassword = async (newPassword: string) => {
    if (appSessionToken) {
      const res = await fetch('/api/auth/local/password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${appSessionToken}`,
        },
        body: JSON.stringify({ newPassword }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Unable to update password.');
      }
      pushToast('success', 'Password updated');
      return;
    }
    if (authMode === 'demo') {
      throw new Error('Sign in with your Gmail & password or Authenticator to verify your session first.');
    }
    if (!auth.currentUser) throw new Error('Not signed in.');
    await updatePassword(auth.currentUser, newPassword);
    pushToast('success', 'Password updated');
  };

  const logout = async () => {
    clearGmailAccessToken();
    setGmailAccessTokenState(null);
    setGmailAuthError(null);
    setAppSessionToken(null);
    setAuthenticatorEnabled(false);
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('verifi_app_session');
      } catch {
        // ignore
      }
    }
    if (authMode === 'firebase') {
      await signOut(auth);
    }
    setAuthMode('unauthenticated');
    setActiveTab('home');
    pushToast('info', 'Signed out of Veri-Fi');
  };

  // Challenge creation (Celo EVM Escrow + Simulated Celo Adapter)
  const createChallenge = async (input: CreateChallengeInput): Promise<Challenge | null> => {
    if (currentUser.status === 'suspended') {
      pushToast('error', 'Account suspended', 'Suspended accounts cannot create challenges.');
      return null;
    }

    const canUseExternalOnChain =
      Boolean(input.useExternalWallet) &&
      celoNetworkInfo.escrowConfigured &&
      Boolean(celoNetworkInfo.challengeManagerAddress) &&
      Boolean(currentUser.connectedEvmAddress);

    const validation = validateChallengeCreation({
      category: input.category,
      title: input.title,
      description: input.description,
      rules: input.rules,
      stakeCelo: input.stakeCelo,
      availableMicroCelo: canUseExternalOnChain
        ? celoToMicroCelo(Math.max(input.stakeCelo, celoWalletBalances?.celoFormatted ?? input.stakeCelo))
        : wallet.availableMicroCelo,
      expiresAtIso: input.expiresAt,
      hasDeadline: input.hasDeadline,
      invitedUid: input.invitedUid,
      creatorUid: currentUser.uid,
    });
    if (!validation.ok) {
      pushToast('error', 'Cannot publish challenge', validation.error);
      return null;
    }

    const challengeId = `chl_${Date.now().toString(36)}`;
    const simFallback = deriveSimulatedEscrowContract(challengeId);
    let escrowContractAddress = simFallback.escrowAddress;
    let challengeManagerAddress = simFallback.challengeManagerAddress;
    let challengeKey = simFallback.challengeKey;
    let escrowTxHash: string | undefined;
    let isSimExec =
      !canUseExternalOnChain &&
      (authMode === 'demo' ||
        celoNetworkInfo.adapterMode === 'simulated' ||
        !celoNetworkInfo.escrowConfigured);

    try {
      const escrowRes = await fetch('/api/celo/derive-escrow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId }),
      });
      if (escrowRes.ok) {
        const ej = await escrowRes.json();
        escrowContractAddress = ej.escrowAddress || escrowContractAddress;
        challengeManagerAddress = ej.challengeManagerAddress || challengeManagerAddress;
        challengeKey = ej.challengeKey || challengeKey;
      }
    } catch {
      // Keep simulated reference
    }

    const targetChainId = currentUser.connectedChainId || celoNetworkInfo.chainId || 11142220;

    if (canUseExternalOnChain && celoNetworkInfo.challengeManagerAddress && currentUser.connectedEvmAddress) {
      try {
        const verificationModeCode =
          input.verificationMethod === 'ai_agent_oracle'
            ? 1
            : input.verificationMethod === 'mutual_consensus'
            ? 0
            : 2;
        const deadlineUnix = validation.hasDeadline
          ? Math.floor(Date.parse(validation.expiresAtIso) / 1000)
          : Math.floor(Date.now() / 1000) + 86_400 * 365;
        escrowTxHash = await executeOnChainChallengeCreate({
          fromAddress: currentUser.connectedEvmAddress as `0x${string}`,
          managerAddress: celoNetworkInfo.challengeManagerAddress as `0x${string}`,
          challengeId,
          invitedOpponent: input.invitedWalletAddress,
          categoryId: getContractCategoryId(validation.category),
          categoryLabel: validation.category,
          title: input.title.trim(),
          rules: input.rules.trim(),
          stakeCelo: input.stakeCelo,
          deadlineUnix,
          verificationMode: verificationModeCode,
          chainId: targetChainId,
          providerName: currentUser.walletProvider,
          rpcOverride: celoNetworkInfo.rpcUrl,
        });
        isSimExec = false;
      } catch (err) {
        pushToast(
          'error',
          'On-chain Celo transaction failed',
          err instanceof Error ? err.message : 'Transaction rejected in wallet.'
        );
        return null;
      }
    } else if (isSimExec) {
      escrowTxHash = createSimulatedTxId('escrow_lock');
    }

    const nowIso = new Date().toISOString();
    const initialStatus = input.invitedUid ? 'Awaiting Acceptance' : 'Open';
    const newChallenge: Challenge = {
      id: challengeId,
      challengeKey,
      creatorId: currentUser.uid,
      creatorUsername: currentUser.username,
      creatorWalletAddress: currentUser.connectedEvmAddress,
      invitedUid: input.invitedUid,
      invitedUsername: input.invitedUsername,
      hasDeadline: validation.hasDeadline,
      category: validation.category,
      title: input.title.trim(),
      description: input.description.trim(),
      challengeType: input.challengeType.trim(),
      rules: input.rules.trim(),
      stakeMicroCelo: validation.stakeMicroCelo,
      verificationMethod: input.verificationMethod,
      status: initialStatus,
      escrowContractAddress,
      challengeManagerAddress,
      escrowTxHash,
      chainId: targetChainId,
      expiresAt: validation.expiresAtIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      evidence: [],
      isDemoData: isSimExec,
    };

    if (authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await setDoc(doc(db, 'challenges', challengeId), {
          id: challengeId,
          challengeKey,
          creatorId: currentUser.uid,
          creatorUsername: currentUser.username,
          ...(currentUser.connectedEvmAddress
            ? { creatorWalletAddress: currentUser.connectedEvmAddress }
            : {}),
          ...(input.invitedUid
            ? { invitedUid: input.invitedUid, invitedUsername: input.invitedUsername || '' }
            : {}),
          hasDeadline: validation.hasDeadline,
          category: validation.category,
          title: newChallenge.title,
          description: newChallenge.description,
          challengeType: newChallenge.challengeType,
          rules: newChallenge.rules,
          stakeMicroCelo: validation.stakeMicroCelo,
          verificationMethod: newChallenge.verificationMethod,
          status: initialStatus,
          escrowContractAddress,
          challengeManagerAddress,
          ...(escrowTxHash ? { escrowTxHash } : {}),
          chainId: targetChainId,
          expiresAt: Timestamp.fromDate(new Date(validation.expiresAtIso)),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `challenges/${challengeId}`);
      }
    }

    setChallenges((prev) => [newChallenge, ...prev]);
    if (!canUseExternalOnChain) {
      setWallet((prev) => ({
        ...prev,
        availableMicroCelo: prev.availableMicroCelo - validation.stakeMicroCelo,
        lockedMicroCelo: prev.lockedMicroCelo + validation.stakeMicroCelo,
        updatedAt: nowIso,
      }));
    } else {
      void refreshWalletBalances();
    }

    setLedger((prev) => [
      {
        id: `led_${Date.now()}`,
        uid: currentUser.uid,
        type: 'escrow_lock',
        grossMicroCelo: validation.stakeMicroCelo,
        appFeeMicroCelo: 0,
        netMicroCelo: validation.stakeMicroCelo,
        status: isSimExec ? 'simulated' : 'confirmed',
        isSimulated: isSimExec,
        txHash: escrowTxHash,
        chainId: targetChainId,
        explorerUrl:
          escrowTxHash && !escrowTxHash.startsWith('0xSIM_')
            ? getCeloExplorerTxUrl(escrowTxHash, targetChainId)
            : undefined,
        idempotencyKey: `lock_${challengeId}_${currentUser.uid}`,
        challengeId,
        note: isSimExec
          ? `[SIMULATED DEMO] Simulated Celo escrow lock (${escrowContractAddress.slice(0, 12)}...)`
          : `Stake locked in VeriFiEscrow (${escrowContractAddress.slice(0, 10)}...)`,
        createdAt: nowIso,
      },
      ...prev,
    ]);
    pushToast(
      'success',
      input.invitedUid ? `Invite sent to @${input.invitedUsername}` : 'Challenge published',
      isSimExec
        ? `${input.stakeCelo} DEMO CELO locked in Simulated Escrow (not an on-chain tx).`
        : `${input.stakeCelo} CELO locked in Celo escrow.`
    );
    return newChallenge;
  };

  const acceptChallenge = async (
    challengeId: string,
    useExternalWallet = false
  ): Promise<boolean> => {
    const target = challenges.find((c) => c.id === challengeId);
    if (!target) return false;

    const canUseExternalOnChain =
      useExternalWallet &&
      !target.isDemoData &&
      celoNetworkInfo.escrowConfigured &&
      Boolean(celoNetworkInfo.challengeManagerAddress) &&
      Boolean(currentUser.connectedEvmAddress);

    const check = canAcceptChallenge(
      target,
      currentUser.uid,
      canUseExternalOnChain
        ? Math.max(target.stakeMicroCelo, celoToMicroCelo(celoWalletBalances?.celoFormatted ?? 1000))
        : wallet.availableMicroCelo
    );
    if (!check.ok) {
      pushToast('error', 'Cannot accept challenge', check.error);
      return false;
    }

    const targetChainId = target.chainId || currentUser.connectedChainId || celoNetworkInfo.chainId;
    let txHash: string | undefined;
    const isSimExec =
      !canUseExternalOnChain &&
      (authMode === 'demo' ||
        celoNetworkInfo.adapterMode === 'simulated' ||
        !celoNetworkInfo.escrowConfigured ||
        Boolean(target.isDemoData));

    if (canUseExternalOnChain && celoNetworkInfo.challengeManagerAddress && currentUser.connectedEvmAddress) {
      try {
        txHash = await executeOnChainChallengeAccept({
          fromAddress: currentUser.connectedEvmAddress as `0x${string}`,
          managerAddress: celoNetworkInfo.challengeManagerAddress as `0x${string}`,
          challengeId,
          stakeCelo: target.stakeMicroCelo / MICRO_CELO_PER_CELO,
          chainId: targetChainId,
          providerName: currentUser.walletProvider,
          rpcOverride: celoNetworkInfo.rpcUrl,
        });
      } catch (err) {
        pushToast(
          'error',
          'On-chain acceptance failed',
          err instanceof Error ? err.message : 'Transaction rejected.'
        );
        return false;
      }
    } else if (isSimExec) {
      txHash = createSimulatedTxId('escrow_accept');
    }

    const nowIso = new Date().toISOString();
    if (authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await updateDoc(doc(db, 'challenges', challengeId), {
          opponentId: currentUser.uid,
          opponentUsername: currentUser.username,
          ...(currentUser.connectedEvmAddress
            ? { opponentWalletAddress: currentUser.connectedEvmAddress }
            : {}),
          status: 'Active',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `challenges/${challengeId}`);
      }
    }

    setChallenges((prev) =>
      prev.map((c) =>
        c.id === challengeId
          ? {
              ...c,
              opponentId: currentUser.uid,
              opponentUsername: currentUser.username,
              opponentWalletAddress: currentUser.connectedEvmAddress,
              status: 'Active',
              updatedAt: nowIso,
            }
          : c
      )
    );
    if (!canUseExternalOnChain) {
      setWallet((prev) => ({
        ...prev,
        availableMicroCelo: prev.availableMicroCelo - target.stakeMicroCelo,
        lockedMicroCelo: prev.lockedMicroCelo + target.stakeMicroCelo,
        updatedAt: nowIso,
      }));
    } else {
      void refreshWalletBalances();
    }

    setLedger((prev) => [
      {
        id: `led_${Date.now()}`,
        uid: currentUser.uid,
        type: 'escrow_lock',
        grossMicroCelo: target.stakeMicroCelo,
        appFeeMicroCelo: 0,
        netMicroCelo: target.stakeMicroCelo,
        status: isSimExec ? 'simulated' : 'confirmed',
        isSimulated: isSimExec,
        txHash,
        chainId: targetChainId,
        explorerUrl:
          txHash && !txHash.startsWith('0xSIM_')
            ? getCeloExplorerTxUrl(txHash, targetChainId)
            : undefined,
        idempotencyKey: `accept_${challengeId}_${currentUser.uid}`,
        challengeId,
        note: isSimExec
          ? `[SIMULATED DEMO] Matched simulated CELO stake for "${target.title}"`
          : `Matched CELO stake in VeriFiEscrow for "${target.title}"`,
        createdAt: nowIso,
      },
      ...prev,
    ]);
    pushToast(
      'success',
      'Challenge accepted',
      isSimExec
        ? 'Both stakes matched in Simulated Celo Escrow (DEMO MODE).'
        : 'Both stakes are now locked in VeriFiEscrow on Celo.'
    );
    return true;
  };

  const rejectChallenge = async (challengeId: string): Promise<boolean> => {
    const target = challenges.find((c) => c.id === challengeId);
    if (!target) return false;
    const check = canRejectChallenge(target, currentUser.uid);
    if (!check.ok) {
      pushToast('error', 'Cannot decline challenge', check.error);
      return false;
    }

    const nowIso = new Date().toISOString();
    if (authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await updateDoc(doc(db, 'challenges', challengeId), {
          status: 'Cancelled',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `challenges/${challengeId}`);
      }
    }

    setChallenges((prev) =>
      prev.map((c) => (c.id === challengeId ? { ...c, status: 'Cancelled', updatedAt: nowIso } : c))
    );
    pushToast('info', 'Challenge declined', 'The direct invite was declined and creator stake released.');
    return true;
  };

  const cancelChallenge = async (challengeId: string): Promise<boolean> => {
    const target = challenges.find((c) => c.id === challengeId);
    if (!target) return false;
    const check = canCancelChallenge(target, currentUser.uid);
    if (!check.ok) {
      pushToast('error', 'Cannot cancel challenge', check.error);
      return false;
    }

    const targetChainId = target.chainId || currentUser.connectedChainId || celoNetworkInfo.chainId;
    const isOnChainCancel =
      !target.isDemoData &&
      Boolean(target.escrowTxHash && !target.escrowTxHash.startsWith('0xSIM_')) &&
      celoNetworkInfo.escrowConfigured &&
      Boolean(celoNetworkInfo.challengeManagerAddress) &&
      Boolean(currentUser.connectedEvmAddress);

    let txHash: string | undefined;
    if (isOnChainCancel && celoNetworkInfo.challengeManagerAddress && currentUser.connectedEvmAddress) {
      try {
        txHash = await executeOnChainChallengeCancel({
          fromAddress: currentUser.connectedEvmAddress as `0x${string}`,
          managerAddress: celoNetworkInfo.challengeManagerAddress as `0x${string}`,
          challengeId,
          chainId: targetChainId,
          providerName: currentUser.walletProvider,
          rpcOverride: celoNetworkInfo.rpcUrl,
        });
      } catch (err) {
        pushToast(
          'error',
          'On-chain cancel failed',
          err instanceof Error ? err.message : 'Transaction rejected.'
        );
        return false;
      }
    }

    const nowIso = new Date().toISOString();
    if (authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await updateDoc(doc(db, 'challenges', challengeId), {
          status: 'Cancelled',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `challenges/${challengeId}`);
      }
    }

    setChallenges((prev) =>
      prev.map((c) => (c.id === challengeId ? { ...c, status: 'Cancelled', updatedAt: nowIso } : c))
    );
    if (!isOnChainCancel) {
      setWallet((prev) => ({
        ...prev,
        availableMicroCelo: prev.availableMicroCelo + target.stakeMicroCelo,
        lockedMicroCelo: Math.max(0, prev.lockedMicroCelo - target.stakeMicroCelo),
        updatedAt: nowIso,
      }));
    } else {
      void refreshWalletBalances();
    }

    const isSimExec =
      !isOnChainCancel &&
      (authMode === 'demo' ||
        celoNetworkInfo.adapterMode === 'simulated' ||
        !celoNetworkInfo.escrowConfigured ||
        Boolean(target.isDemoData));

    setLedger((prev) => [
      {
        id: `led_${Date.now()}`,
        uid: currentUser.uid,
        type: 'escrow_refund',
        grossMicroCelo: target.stakeMicroCelo,
        appFeeMicroCelo: 0,
        netMicroCelo: target.stakeMicroCelo,
        status: isSimExec ? 'simulated' : 'confirmed',
        isSimulated: isSimExec,
        txHash: txHash || (isSimExec ? createSimulatedTxId('escrow_refund') : undefined),
        chainId: targetChainId,
        explorerUrl:
          txHash && !txHash.startsWith('0xSIM_')
            ? getCeloExplorerTxUrl(txHash, targetChainId)
            : undefined,
        idempotencyKey: `cancel_${challengeId}_${currentUser.uid}`,
        challengeId,
        note: isSimExec
          ? `[SIMULATED DEMO] Cancelled "${target.title}" and refunded simulated CELO stake`
          : `Cancelled open challenge "${target.title}" and refunded CELO stake`,
        createdAt: nowIso,
      },
      ...prev,
    ]);
    pushToast('success', 'Challenge cancelled', 'Your locked CELO stake has been refunded.');
    return true;
  };

  const submitEvidence = async (
    challengeId: string,
    input: { summary: string; mediaUrl?: string; locationLat?: number; locationLng?: number; isDispute?: boolean }
  ): Promise<boolean> => {
    const target = challenges.find((c) => c.id === challengeId);
    if (!target) return false;
    const summary = input.summary.trim();
    if (summary.length < 3) {
      pushToast('error', 'Evidence summary required', 'Provide at least 3 characters.');
      return false;
    }

    const nowIso = new Date().toISOString();
    const counterpartyId =
      target.creatorId === currentUser.uid ? target.opponentId || target.creatorId : target.creatorId;
    const newEv: ChallengeEvidence = {
      id: `ev_${Date.now().toString(36)}`,
      challengeId,
      submitterId: currentUser.uid,
      submitterUsername: currentUser.username,
      counterpartyId,
      summary,
      mediaUrl: input.mediaUrl,
      locationLat: input.locationLat,
      locationLng: input.locationLng,
      isDispute: Boolean(input.isDispute),
      createdAt: nowIso,
    };

    const nextStatus = input.isDispute ? 'Disputed' : 'Under Review';

    setChallenges((prev) =>
      prev.map((c) =>
        c.id === challengeId
          ? {
              ...c,
              status: nextStatus,
              evidence: [...c.evidence, newEv],
              ...(input.isDispute && c.aiProposal
                ? { aiProposal: { ...c.aiProposal, status: 'disputed' } }
                : {}),
              updatedAt: nowIso,
            }
          : c
      )
    );
    pushToast(
      input.isDispute ? 'info' : 'success',
      input.isDispute ? 'Dispute raised' : 'Evidence submitted',
      input.isDispute
        ? 'Escrow remains safely locked until authorized resolution.'
        : 'Evidence recorded and challenge moved to Under Review.'
    );
    return true;
  };

  const settleEscrowWinnerInternal = (
    target: Challenge,
    winnerId: string,
    reason: string,
    actorAction = 'CHALLENGE_RESOLVED'
  ) => {
    const nowIso = new Date().toISOString();
    const grossPool = computeChallengePoolMicroCelo(target.stakeMicroCelo);
    const feeMicroCelo = Math.floor((grossPool * appFeeBps) / 10_000);
    const netPool = grossPool - feeMicroCelo;
    const isSimExec =
      authMode === 'demo' ||
      celoNetworkInfo.adapterMode === 'simulated' ||
      !celoNetworkInfo.escrowConfigured ||
      Boolean(target.isDemoData);
    const txHash = isSimExec ? createSimulatedTxId('escrow_payout') : undefined;

    setChallenges((prev) =>
      prev.map((c) =>
        c.id === target.id
          ? {
              ...c,
              status: 'Completed',
              winnerId,
              settlementTxHash: txHash,
              ...(c.aiProposal && c.aiProposal.status === 'pending_window'
                ? { aiProposal: { ...c.aiProposal, status: 'accepted' } }
                : {}),
              updatedAt: nowIso,
            }
          : c
      )
    );

    if (feeMicroCelo > 0) {
      setTreasuryBalanceMicroCelo((prev) => prev + feeMicroCelo);
    }

    if (target.creatorId === currentUser.uid || target.opponentId === currentUser.uid) {
      const userWon = winnerId === currentUser.uid;
      setWallet((prev) => ({
        ...prev,
        lockedMicroCelo: Math.max(0, prev.lockedMicroCelo - target.stakeMicroCelo),
        availableMicroCelo: userWon ? prev.availableMicroCelo + netPool : prev.availableMicroCelo,
        totalWinningsMicroCelo: userWon
          ? prev.totalWinningsMicroCelo + netPool
          : prev.totalWinningsMicroCelo,
        updatedAt: nowIso,
      }));
      if (userWon) {
        setLedger((prev) => [
          {
            id: `led_${Date.now()}`,
            uid: currentUser.uid,
            type: 'escrow_payout',
            grossMicroCelo: grossPool,
            appFeeMicroCelo: feeMicroCelo,
            netMicroCelo: netPool,
            status: isSimExec ? 'simulated' : 'confirmed',
            isSimulated: isSimExec,
            txHash,
            chainId: target.chainId || 11142220,
            idempotencyKey: `payout_${target.id}_${winnerId}`,
            challengeId: target.id,
            note: isSimExec
              ? `[SIMULATED DEMO] Escrow payout (2% App Fee applied): ${reason}`
              : `Escrow settlement (2% App Fee applied): ${reason}`,
            createdAt: nowIso,
          },
          ...prev,
        ]);
      }
      setCurrentUser((prev) => ({
        ...prev,
        completedChallenges: prev.completedChallenges + 1,
        wins: userWon ? prev.wins + 1 : prev.wins,
        losses: userWon ? prev.losses : prev.losses + 1,
      }));
    }

    setAuditLogs((prev) => [
      {
        id: `aud_${Date.now()}`,
        adminUid: currentUser.uid,
        adminEmail: currentUser.email || 'verifi@celo.app',
        action: actorAction,
        targetId: target.id,
        details: `Settled to ${winnerId}: ${reason}`,
        createdAt: nowIso,
      },
      ...prev,
    ]);
  };

  const confirmMutualChallengeWinner = async (
    challengeId: string,
    winnerId: string
  ): Promise<boolean> => {
    const target = challenges.find((c) => c.id === challengeId);
    if (!target || !target.opponentId) {
      pushToast('error', 'Challenge not active', 'Both participants must be matched first.');
      return false;
    }
    if (currentUser.uid !== target.creatorId && currentUser.uid !== target.opponentId) {
      pushToast('error', 'Unauthorized', 'Only challenge participants can confirm mutual winner.');
      return false;
    }
    if (winnerId !== target.creatorId && winnerId !== target.opponentId) {
      pushToast('error', 'Invalid winner selection');
      return false;
    }

    const isCreator = currentUser.uid === target.creatorId;
    const creatorPick = isCreator ? winnerId : target.creatorConfirmedWinnerId;
    const opponentPick = !isCreator ? winnerId : target.opponentConfirmedWinnerId;
    const nowIso = new Date().toISOString();

    if (creatorPick && opponentPick && creatorPick === opponentPick) {
      settleEscrowWinnerInternal(
        target,
        creatorPick,
        'Mutual consensus confirmed by both participants',
        'MUTUAL_CONSENSUS_SETTLED'
      );
      pushToast('success', 'Mutual consensus reached', 'Escrow pool settled to agreed winner.');
      return true;
    }

    if (creatorPick && opponentPick && creatorPick !== opponentPick) {
      setChallenges((prev) =>
        prev.map((c) =>
          c.id === challengeId
            ? {
                ...c,
                creatorConfirmedWinnerId: creatorPick,
                opponentConfirmedWinnerId: opponentPick,
                status: 'Disputed',
                updatedAt: nowIso,
              }
            : c
        )
      );
      pushToast(
        'info',
        'Conflicting picks — escalated to Disputed',
        'Funds stay locked until verifier / AI agent proposal & dispute review.'
      );
      return true;
    }

    setChallenges((prev) =>
      prev.map((c) =>
        c.id === challengeId
          ? {
              ...c,
              creatorConfirmedWinnerId: creatorPick,
              opponentConfirmedWinnerId: opponentPick,
              status: 'Under Review',
              updatedAt: nowIso,
            }
          : c
      )
    );
    pushToast(
      'success',
      'Winner confirmation recorded',
      'Waiting for your counterparty to confirm the same winner.'
    );
    return true;
  };

  const evaluateChallengeWithAiAgent = async (
    challengeId: string,
    agentId?: string
  ): Promise<VerificationLogEntry | null> => {
    const target = challenges.find((c) => c.id === challengeId);
    if (!target) return null;
    try {
      const res = await fetch('/api/verifications/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId,
          targetType: 'challenge',
          targetId: target.id,
          targetTitle: target.title,
          category: target.category,
          rules: target.rules,
          creatorId: target.creatorId,
          creatorUsername: target.creatorUsername,
          opponentId: target.opponentId,
          opponentUsername: target.opponentUsername,
          evidenceSummaries: target.evidence.map((e) => ({
            submitterId: e.submitterId,
            submitterUsername: e.submitterUsername,
            summary: e.summary,
            mediaUrl: e.mediaUrl,
            locationLat: e.locationLat,
            locationLng: e.locationLng,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.verification) {
        pushToast('error', 'AI Agent evaluation failed', json.error || 'Unable to run verification.');
        return null;
      }

      const log = json.verification as VerificationLogEntry;
      const evaluatedAgent = json.agent as AiAgentProfile;
      setVerificationLogs((prev) => [log, ...prev]);
      if (evaluatedAgent) {
        setAgents((prev) => prev.map((a) => (a.id === evaluatedAgent.id ? evaluatedAgent : a)));
      }

      const proposedAt = new Date().toISOString();
      const disputeWindowEndsAt = new Date(Date.now() + 3600_000).toISOString();

      setChallenges((prev) =>
        prev.map((c) =>
          c.id === challengeId
            ? {
                ...c,
                status: 'ProposalPending',
                aiProposal: {
                  agentId: log.agentId,
                  agentName: log.agentName,
                  agentWallet: evaluatedAgent?.operationalWallet || '0x0',
                  suggestedWinnerId: log.recommendedWinnerId,
                  suggestedWinnerUsername: log.recommendedWinnerLabel,
                  confidencePct: log.confidencePct,
                  reasoning: log.reasoning,
                  proposedAt,
                  disputeWindowEndsAt,
                  status: 'pending_window',
                  proposalTxHash: createSimulatedTxId('ai_proposal'),
                },
                updatedAt: proposedAt,
              }
            : c
        )
      );

      pushToast(
        'info',
        `${log.agentName} proposed outcome (${log.confidencePct}% confidence)`,
        'Subject to mandatory dispute window before escrow release.'
      );
      return log;
    } catch (err) {
      pushToast(
        'error',
        'Verification engine unreachable',
        err instanceof Error ? err.message : 'Network error'
      );
      return null;
    }
  };

  const finalizeChallengeAiProposal = async (challengeId: string): Promise<boolean> => {
    const target = challenges.find((c) => c.id === challengeId);
    if (!target || !target.aiProposal || !target.aiProposal.suggestedWinnerId) {
      pushToast('error', 'No AI verification proposal ready to finalize');
      return false;
    }
    if (target.aiProposal.status === 'disputed' || target.status === 'Disputed') {
      pushToast('error', 'Proposal is disputed', 'Requires admin/verifier dispute resolution.');
      return false;
    }
    const windowEnded = Date.now() >= Date.parse(target.aiProposal.disputeWindowEndsAt);
    if (!windowEnded && !currentUser.isAdmin) {
      pushToast(
        'info',
        'Dispute window still open',
        'Participants may raise a dispute until the challenge window closes (admins can override in Demo Preview).'
      );
      return false;
    }
    settleEscrowWinnerInternal(
      target,
      target.aiProposal.suggestedWinnerId,
      `Finalized AI Agent proposal (${target.aiProposal.agentName})`,
      'AI_PROPOSAL_FINALIZED'
    );
    pushToast('success', 'AI proposal finalized', 'Escrow pool settled after dispute check.');
    return true;
  };

  const resolveChallenge = async (
    challengeId: string,
    winnerId: string,
    reason: string
  ): Promise<boolean> => {
    if (!currentUser.isAdmin) {
      pushToast('error', 'Unauthorized', 'Only authorized resolution mechanisms can settle escrow.');
      return false;
    }
    const target = challenges.find((c) => c.id === challengeId);
    if (!target || !target.opponentId) return false;
    if (winnerId !== target.creatorId && winnerId !== target.opponentId) {
      pushToast('error', 'Invalid winner', 'Winner must be one of the challenge participants.');
      return false;
    }
    settleEscrowWinnerInternal(target, winnerId, reason, 'CHALLENGE_RESOLVED');
    pushToast('success', 'Challenge resolved', 'Escrow pool settled to verified winner.');
    return true;
  };

  // Autonomous AI Agent Registry Actions
  const registerAiAgent = async (input: RegisterAgentInput): Promise<AiAgentProfile | null> => {
    const ownerWallet =
      currentUser.connectedEvmAddress && isAddress(currentUser.connectedEvmAddress)
        ? currentUser.connectedEvmAddress
        : input.operationalWallet;
    try {
      const res = await fetch('/api/agents/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...input,
          ownerUid: currentUser.uid,
          ownerWallet,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.agent) {
        pushToast('error', 'Agent registration failed', json.error || 'Check inputs.');
        return null;
      }
      const created = json.agent as AiAgentProfile;
      setAgents((prev) => [created, ...prev]);
      pushToast(
        'success',
        'ERC-8004 Agent Registered',
        `${created.name} registered with spending caps & metadata URI.`
      );
      return created;
    } catch (err) {
      pushToast(
        'error',
        'Registration error',
        err instanceof Error ? err.message : 'Network error'
      );
      return null;
    }
  };

  const toggleAiAgent = async (
    agentId: string,
    patch: { active?: boolean; verifierAuthorized?: boolean }
  ): Promise<boolean> => {
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok || !json.agent) return false;
      setAgents((prev) => prev.map((a) => (a.id === agentId ? json.agent : a)));
      pushToast('success', 'Agent configuration updated');
      return true;
    } catch {
      return false;
    }
  };

  // External EVM Wallet (MetaMask / Celo Wallet)
  const connectPrivateWallet = async (provider: EvmWalletProviderName): Promise<boolean> => {
    try {
      const res = await connectEvmWallet(provider);
      setCurrentUser((prev) => ({
        ...prev,
        connectedEvmAddress: res.address,
        walletProvider: res.providerName,
        connectedChainId: res.chainId,
        walletVerified: false,
      }));
      pushToast(
        'success',
        `${res.providerName} connected`,
        `EVM Address: ${res.address.slice(0, 6)}...${res.address.slice(-4)} (Chain ${res.chainId})`
      );
      return true;
    } catch (err) {
      pushToast('error', `${provider} connection failed`, formatWalletExtensionError(err, provider));
      return false;
    }
  };

  const disconnectPrivateWallet = async () => {
    setCurrentUser((prev) => ({
      ...prev,
      connectedEvmAddress: undefined,
      walletProvider: undefined,
      connectedChainId: undefined,
      walletVerified: false,
    }));
    setCeloWalletBalances(null);
    pushToast('info', 'Celo EVM wallet disconnected');
  };

  const switchCeloChain = async (targetChainId: 11142220 | 42220): Promise<boolean> => {
    try {
      const switchedId = await switchToCeloNetwork(targetChainId, currentUser.walletProvider);
      setCurrentUser((prev) => ({ ...prev, connectedChainId: switchedId }));
      pushToast(
        'success',
        switchedId === 42220 ? 'Switched to Celo Mainnet' : 'Switched to Celo Sepolia',
        `Chain ID ${switchedId} active in wallet.`
      );
      return true;
    } catch (err) {
      pushToast(
        'error',
        'Network switch failed',
        err instanceof Error ? err.message : 'Unable to switch Celo network.'
      );
      return false;
    }
  };

  const verifyPrivateWalletOwnership = async (): Promise<boolean> => {
    if (!currentUser.connectedEvmAddress) {
      pushToast('error', 'No EVM wallet connected');
      return false;
    }
    try {
      const message = `Verify Celo EVM wallet ownership for Veri-Fi account ${currentUser.uid} at ${new Date().toISOString()}`;
      const signature = await signEvmOwnershipMessage(
        currentUser.connectedEvmAddress as `0x${string}`,
        message,
        currentUser.walletProvider
      );
      const res = await fetch('/api/celo/verify-wallet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address: currentUser.connectedEvmAddress,
          message,
          signature,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.verified) {
        throw new Error(json.error || 'EIP-191 signature verification failed.');
      }
      setCurrentUser((prev) => ({ ...prev, walletVerified: true }));
      pushToast('success', 'Wallet ownership verified', 'EIP-191 signature validated on backend.');
      return true;
    } catch (err) {
      pushToast(
        'error',
        'Verification failed',
        formatWalletExtensionError(err, currentUser.walletProvider || 'EVM Wallet')
      );
      return false;
    }
  };

  const verifyCeloDeposit = async (txHash: string, amountCelo: number): Promise<boolean> => {
    const cleanHash = txHash.trim();
    if (!cleanHash) {
      pushToast('error', 'Transaction hash required');
      return false;
    }
    if (!celoNetworkInfo.rpcConfigured) {
      pushToast('error', 'Celo RPC unconfigured');
      return false;
    }
    if (cleanHash.startsWith('0xSIM_') || cleanHash.startsWith('sim_')) {
      pushToast(
        'error',
        'Simulated ID rejected',
        'Simulated transaction IDs cannot be verified as confirmed Celo deposits.'
      );
      return false;
    }
    const idempotencyKey = `dep_${cleanHash}`;
    const targetChainId = currentUser.connectedChainId || celoNetworkInfo.chainId;
    try {
      const res = await fetch('/api/celo/verify-transaction', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txHash: cleanHash, chainId: targetChainId, idempotencyKey }),
      });
      const json = await res.json();
      if (!res.ok || !json.verified) {
        pushToast('error', 'Deposit not verified', json.error || 'Transaction not confirmed on Celo.');
        return false;
      }

      const microCelo = celoToMicroCelo(amountCelo);
      const nowIso = new Date().toISOString();
      setWallet((prev) => ({
        ...prev,
        availableMicroCelo: prev.availableMicroCelo + microCelo,
        updatedAt: nowIso,
      }));
      setLedger((prev) => [
        {
          id: `led_${Date.now()}`,
          uid: currentUser.uid,
          type: 'deposit',
          grossMicroCelo: microCelo,
          appFeeMicroCelo: 0,
          netMicroCelo: microCelo,
          status: 'confirmed',
          idempotencyKey,
          txHash: cleanHash,
          chainId: targetChainId,
          explorerUrl: json.explorerUrl || getCeloExplorerTxUrl(cleanHash, targetChainId),
          note: `Verified ${celoNetworkInfo.networkName} deposit`,
          createdAt: nowIso,
        },
        ...prev,
      ]);
      pushToast('success', 'Celo deposit credited', `+${amountCelo.toFixed(4)} CELO added to App Wallet.`);
      return true;
    } catch (err) {
      pushToast('error', 'RPC verification error', err instanceof Error ? err.message : 'Network error');
      return false;
    }
  };

  const requestWithdrawal = async (
    grossCelo: number,
    destinationAddress: string
  ): Promise<boolean> => {
    if (!destinationAddress || !isAddress(destinationAddress.trim())) {
      pushToast('error', 'Valid EVM 0x destination address required');
      return false;
    }
    let breakdown;
    try {
      breakdown = calculateWithdrawalBreakdown(grossCelo, appFeeBps);
    } catch (err) {
      pushToast('error', 'Invalid withdrawal amount', err instanceof Error ? err.message : 'Check amount');
      return false;
    }
    if (breakdown.grossMicroCelo > wallet.availableMicroCelo) {
      pushToast('error', 'Insufficient Available balance');
      return false;
    }

    const nowIso = new Date().toISOString();
    const idempotencyKey = `wd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const isSimExec =
      authMode === 'demo' ||
      celoNetworkInfo.adapterMode === 'simulated' ||
      !celoNetworkInfo.escrowConfigured;

    setWallet((prev) => ({
      ...prev,
      availableMicroCelo: prev.availableMicroCelo - breakdown.grossMicroCelo,
      updatedAt: nowIso,
    }));
    setTreasuryBalanceMicroCelo((prev) => prev + breakdown.appFeeMicroCelo);
    setLedger((prev) => [
      {
        id: `led_${Date.now()}`,
        uid: currentUser.uid,
        type: 'withdrawal',
        grossMicroCelo: breakdown.grossMicroCelo,
        appFeeMicroCelo: breakdown.appFeeMicroCelo,
        netMicroCelo: breakdown.netMicroCelo,
        status: isSimExec ? 'simulated' : 'confirmed',
        isSimulated: isSimExec,
        txHash: isSimExec ? createSimulatedTxId('wd') : undefined,
        chainId: celoNetworkInfo.chainId,
        idempotencyKey,
        counterparty: destinationAddress.trim(),
        note: isSimExec
          ? `[SIMULATED DEMO] App Fee: ${breakdown.appFeePercent}% (${breakdown.appFeeCelo.toFixed(4)} DEMO CELO); Simulated net ${breakdown.netCelo.toFixed(4)} DEMO CELO`
          : `App Fee: ${breakdown.appFeePercent}% (${breakdown.appFeeCelo.toFixed(4)} CELO) -> Admin Celo Treasury; Net ${breakdown.netCelo.toFixed(4)} CELO`,
        createdAt: nowIso,
      },
      ...prev,
    ]);
    pushToast(
      'success',
      isSimExec ? 'Simulated withdrawal recorded (DEMO)' : 'Withdrawal processed',
      `Net ${breakdown.netCelo.toFixed(4)} ${isSimExec ? 'DEMO CELO' : 'CELO'}; App Fee (${breakdown.appFeePercent}%): ${breakdown.appFeeCelo.toFixed(4)}.`
    );
    return true;
  };

  const sendInternalTransfer = async (
    recipientUid: string,
    amountCelo: number,
    note?: string
  ): Promise<boolean> => {
    const check = validateInternalTransfer(
      currentUser.uid,
      recipientUid,
      amountCelo,
      wallet.availableMicroCelo
    );
    if (!check.ok) {
      pushToast('error', 'Transfer rejected', check.error);
      return false;
    }
    const recipient = users.find((u) => u.uid === recipientUid);
    if (!recipient) {
      pushToast('error', 'Recipient not found');
      return false;
    }

    const idempotencyKey = `txf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      const res = await fetch('/api/finance/validate-transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          senderUid: currentUser.uid,
          recipientUid,
          amountCelo,
          availableMicroCelo: wallet.availableMicroCelo,
          idempotencyKey,
        }),
      });
      if (!res.ok) {
        const j = await res.json();
        pushToast('error', 'Transfer rejected', j.error || 'Validation failed');
        return false;
      }
    } catch {
      // offline fallback validated above
    }

    const nowIso = new Date().toISOString();
    const isSimExec =
      authMode === 'demo' ||
      celoNetworkInfo.adapterMode === 'simulated' ||
      !celoNetworkInfo.escrowConfigured;

    setWallet((prev) => ({
      ...prev,
      availableMicroCelo: prev.availableMicroCelo - check.amountMicroCelo,
      updatedAt: nowIso,
    }));
    setLedger((prev) => [
      {
        id: `led_${Date.now()}`,
        uid: currentUser.uid,
        type: 'transfer_out',
        grossMicroCelo: check.amountMicroCelo,
        appFeeMicroCelo: 0,
        netMicroCelo: check.amountMicroCelo,
        status: isSimExec ? 'simulated' : 'confirmed',
        isSimulated: isSimExec,
        txHash: isSimExec ? createSimulatedTxId('txf') : undefined,
        chainId: celoNetworkInfo.chainId,
        idempotencyKey,
        counterparty: `@${recipient.username}`,
        note:
          note?.trim() ||
          (isSimExec
            ? `[SIMULATED DEMO] Internal transfer to @${recipient.username}`
            : `Internal App Wallet transfer to @${recipient.username}`),
        createdAt: nowIso,
      },
      ...prev,
    ]);
    pushToast(
      'success',
      isSimExec ? 'Simulated internal transfer recorded' : 'Internal transfer complete',
      `Sent ${amountCelo.toFixed(4)} ${isSimExec ? 'DEMO CELO' : 'CELO'} to @${recipient.username}.`
    );
    return true;
  };

  // Social & Messaging
  const startConversationWith = (peerUid: string): string => {
    const existing = conversations.find((c) => c.peerUid === peerUid);
    if (existing) return existing.id;
    const peer = users.find((u) => u.uid === peerUid);
    const id = `conv_${currentUser.uid.slice(0, 6)}_${peerUid.slice(0, 6)}`;
    const newConv: Conversation = {
      id,
      participantA: currentUser.uid,
      participantB: peerUid,
      peerUid,
      peerUsername: peer?.username || 'challenger',
      peerDisplayName: peer?.displayName || 'Veri-Fi Member',
      peerAvatarUrl: peer?.avatarUrl || '/src/assets/images/verifi_logo_mark_1795017981359.jpg',
      peerOnline: Boolean(peer?.isOnline),
      lastMessageText: 'Conversation started',
      updatedAt: new Date().toISOString(),
    };
    setConversations((prev) => [newConv, ...prev]);
    return id;
  };

  const sendChatMessage = async (
    conversationId: string,
    input: {
      kind: ChatMessage['kind'];
      body: string;
      mediaUrl?: string;
      challengeId?: string;
      challengeTitle?: string;
      challengeStakeCelo?: number;
      marketId?: string;
      marketTitle?: string;
      predictionId?: string;
      predictionSide?: 'YES' | 'NO';
      predictionConfidence?: number;
    }
  ) => {
    const conv = conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    if (currentUser.blockedUserIds.includes(conv.peerUid)) {
      pushToast('error', 'User blocked', 'Unblock this user in Settings before sending messages.');
      return;
    }

    const nowIso = new Date().toISOString();
    const msgId = `msg_${Date.now().toString(36)}`;
    const msg: ChatMessage = {
      id: msgId,
      conversationId,
      senderId: currentUser.uid,
      recipientId: conv.peerUid,
      kind: input.kind,
      body: input.body.trim(),
      mediaUrl: input.mediaUrl,
      challengeId: input.challengeId,
      challengeTitle: input.challengeTitle,
      challengeStakeCelo: input.challengeStakeCelo,
      marketId: input.marketId,
      marketTitle: input.marketTitle,
      predictionId: input.predictionId,
      predictionSide: input.predictionSide,
      predictionConfidence: input.predictionConfidence,
      readBy: [currentUser.uid],
      reported: false,
      createdAt: nowIso,
    };

    setMessages((prev) => [...prev, msg]);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === conversationId ? { ...c, lastMessageText: msg.body.slice(0, 120), updatedAt: nowIso } : c
      )
    );
  };

  const shareToUserChat = async (
    peerUid: string,
    input: {
      kind: 'prediction_card' | 'market_share';
      body: string;
      marketId: string;
      marketTitle: string;
      predictionId?: string;
      predictionSide?: 'YES' | 'NO';
      predictionConfidence?: number;
    }
  ) => {
    const convId = startConversationWith(peerUid);
    await sendChatMessage(convId, input);
    const peer = users.find((u) => u.uid === peerUid);
    pushToast(
      'success',
      input.kind === 'prediction_card' ? 'Prediction card shared' : 'Market shared',
      `Sent to ${peer?.nickname || `@${peer?.username || 'member'}`} in Messages.`
    );
  };

  const markConversationRead = (conversationId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.conversationId === conversationId && !m.readBy.includes(currentUser.uid)
          ? { ...m, readBy: [...m.readBy, currentUser.uid] }
          : m
      )
    );
  };

  const reportMessage = (messageId: string) => {
    setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reported: true } : m)));
    pushToast('info', 'Message reported', 'Moderators will review this message.');
  };

  const toggleBlockUser = (targetUid: string) => {
    setCurrentUser((prev) => {
      const exists = prev.blockedUserIds.includes(targetUid);
      const next = exists
        ? prev.blockedUserIds.filter((id) => id !== targetUid)
        : [...prev.blockedUserIds, targetUid];
      return { ...prev, blockedUserIds: next };
    });
    pushToast('info', 'Privacy block list updated');
  };

  const toggleFollowUser = async (targetUid: string) => {
    if (targetUid === currentUser.uid) return;
    const targetUser = users.find((u) => u.uid === targetUid);
    const alreadyFollowing = currentUser.followingIds.includes(targetUid);
    const nextFollowing = alreadyFollowing
      ? currentUser.followingIds.filter((id) => id !== targetUid)
      : [...currentUser.followingIds, targetUid];

    setCurrentUser((prev) => ({ ...prev, followingIds: nextFollowing }));
    setUsers((prev) =>
      prev.map((u) => (u.uid === currentUser.uid ? { ...u, followingIds: nextFollowing } : u))
    );

    if (authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          followingIds: nextFollowing,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${firebaseUser.uid}`);
      }
    }

    const label = targetUser?.nickname?.trim() || (targetUser ? `@${targetUser.username}` : 'user');
    pushToast(
      'success',
      alreadyFollowing ? `Unfollowed ${label}` : `Following ${label}`,
      alreadyFollowing ? undefined : 'You can filter Followed users and chat with them directly.'
    );
  };

  // Profile, Referrals & Admin
  const updateUserProfile = async (patch: Partial<UserProfile>) => {
    setCurrentUser((prev) => ({ ...prev, ...patch }));
    setUsers((prev) =>
      prev.map((u) => (u.uid === currentUser.uid ? { ...u, ...patch } : u))
    );
    if (authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
          ...(patch.nickname !== undefined ? { nickname: patch.nickname } : {}),
          ...(patch.bio !== undefined ? { bio: patch.bio } : {}),
          ...(patch.showStats !== undefined ? { showStats: patch.showStats } : {}),
          ...(patch.followingIds !== undefined ? { followingIds: patch.followingIds } : {}),
          updatedAt: serverTimestamp(),
        });
        if (patch.jurisdictionCode !== undefined) {
          await updateDoc(doc(db, 'users', firebaseUser.uid, 'private', 'info'), {
            jurisdictionCode: patch.jurisdictionCode.slice(0, 16),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${firebaseUser.uid}`);
      }
    }
    pushToast('success', 'Profile & settings saved');
  };

  const requestAccountDeletion = async () => {
    setCurrentUser((prev) => ({ ...prev, status: 'deletion_requested' }));
    setAuditLogs((prev) => [
      {
        id: `aud_${Date.now()}`,
        adminUid: currentUser.uid,
        adminEmail: currentUser.email || 'user@verifi.app',
        action: 'ACCOUNT_DELETION_REQUESTED',
        targetId: currentUser.uid,
        details: 'Deletion requested; financial ledger, escrow, and audit records preserved for compliance.',
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    pushToast(
      'info',
      'Account deletion queued',
      'Financial, escrow, and audit records remain preserved for compliance.'
    );
  };

  const redeemReward = async (rewardTitle: string, pointsCost: number): Promise<boolean> => {
    if (currentUser.referralPoints < pointsCost) {
      pushToast('error', 'Insufficient referral points');
      return false;
    }
    const nowIso = new Date().toISOString();
    setCurrentUser((prev) => ({ ...prev, referralPoints: prev.referralPoints - pointsCost }));
    setRedemptions((prev) => [
      {
        id: `red_${Date.now()}`,
        uid: currentUser.uid,
        rewardTitle,
        pointsCost,
        status: 'pending',
        createdAt: nowIso,
      },
      ...prev,
    ]);
    pushToast('success', 'Redemption requested', `${rewardTitle} (-${pointsCost} pts)`);
    return true;
  };

  const adminToggleUserSuspension = (targetUid: string) => {
    if (!currentUser.isAdmin) return;
    setUsers((prev) =>
      prev.map((u) =>
        u.uid === targetUid
          ? { ...u, status: u.status === 'suspended' ? 'active' : 'suspended' }
          : u
      )
    );
    setAuditLogs((prev) => [
      {
        id: `aud_${Date.now()}`,
        adminUid: currentUser.uid,
        adminEmail: currentUser.email || 'admin@verifi.app',
        action: 'USER_STATUS_TOGGLED',
        targetId: targetUid,
        details: `Toggled suspension status for ${targetUid}`,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    pushToast('success', 'User status updated');
  };

  const adminUpdateAppFeeBps = (newFeeBps: number) => {
    if (!currentUser.isAdmin) return;
    if (newFeeBps < 0 || newFeeBps > 500) {
      pushToast('error', 'Fee out of bounds', 'App Fee must be between 0% and 5% (0-500 bps).');
      return;
    }
    setAppFeeBps(newFeeBps);
    setAuditLogs((prev) => [
      {
        id: `aud_${Date.now()}`,
        adminUid: currentUser.uid,
        adminEmail: currentUser.email || 'admin@verifi.app',
        action: 'APP_FEE_UPDATED',
        targetId: 'app_settings/global',
        details: `Updated withdrawal App Fee to ${(newFeeBps / 100).toFixed(2)}% (${newFeeBps} bps)`,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    pushToast('success', 'App Fee updated', `Withdrawal App Fee set to ${(newFeeBps / 100).toFixed(2)}%.`);
  };

  const adminAddSportsFixture = (fixture: Omit<SportsFixture, 'id'>) => {
    if (!currentUser.isAdmin) return;
    const id = `fix_${Date.now().toString(36)}`;
    setSportsFixtures((prev) => [{ id, ...fixture }, ...prev]);
    setAuditLogs((prev) => [
      {
        id: `aud_${Date.now()}`,
        adminUid: currentUser.uid,
        adminEmail: currentUser.email || 'admin@verifi.app',
        action: 'SPORTS_FIXTURE_PUBLISHED',
        targetId: id,
        details: `${fixture.homeTeam} vs ${fixture.awayTeam} (${fixture.league})`,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    pushToast('success', 'Sports fixture published');
  };

  const adminAddMoviePrediction = (movie: Omit<MoviePredictionItem, 'id'>) => {
    if (!currentUser.isAdmin) return;
    const id = `mov_${Date.now().toString(36)}`;
    setMoviePredictions((prev) => [{ id, ...movie }, ...prev]);
    setAuditLogs((prev) => [
      {
        id: `aud_${Date.now()}`,
        adminUid: currentUser.uid,
        adminEmail: currentUser.email || 'admin@verifi.app',
        action: 'MOVIE_PREDICTION_PUBLISHED',
        targetId: id,
        details: `${movie.movieTitle}: ${movie.question}`,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    pushToast('success', 'Movie prediction published');
  };

  const adminSettleMoviePrediction = (movieId: string, officialOutcome: string) => {
    if (!currentUser.isAdmin) return;
    setMoviePredictions((prev) =>
      prev.map((m) => (m.id === movieId ? { ...m, status: 'settled', officialOutcome } : m))
    );
    setAuditLogs((prev) => [
      {
        id: `aud_${Date.now()}`,
        adminUid: currentUser.uid,
        adminEmail: currentUser.email || 'admin@verifi.app',
        action: 'MOVIE_OUTCOME_RECORDED',
        targetId: movieId,
        details: `Official outcome: ${officialOutcome}`,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    pushToast('success', 'Official movie outcome published');
  };

  const adminModerateComment = (
    commentId: string,
    moderationStatus: 'visible' | 'flagged' | 'hidden',
    reportId?: string
  ) => {
    if (!currentUser.isAdmin) return;
    setMarketComments((prev) =>
      prev.map((c) => (c.id === commentId ? { ...c, moderationStatus } : c))
    );
    if (reportId) {
      setCommentReports((prev) =>
        prev.map((r) => (r.id === reportId ? { ...r, status: 'reviewed' } : r))
      );
    }
    setAuditLogs((prev) => [
      {
        id: `aud_${Date.now()}`,
        adminUid: currentUser.uid,
        adminEmail: currentUser.email || 'admin@verifi.app',
        action: 'COMMENT_MODERATED',
        targetId: commentId,
        details: `Set comment visibility to ${moderationStatus}.`,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    pushToast('success', 'Comment moderation saved');
  };

  const adminUpdateMarketSchedule = (
    marketId: string,
    patch: {
      openingTime?: string;
      closingTime?: string;
      resolutionDeadline?: string;
      status?: 'Open' | 'Closed';
      featured?: boolean;
    }
  ) => {
    if (!currentUser.isAdmin) return;
    setFirestoreMarketMeta((prev) => ({
      ...prev,
      [marketId]: {
        ...(prev[marketId] || {}),
        ...(patch.openingTime !== undefined ? { openingTime: patch.openingTime } : {}),
        ...(patch.closingTime !== undefined ? { closingTime: patch.closingTime } : {}),
        ...(patch.resolutionDeadline !== undefined
          ? { resolutionDeadline: patch.resolutionDeadline }
          : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.featured !== undefined ? { featured: patch.featured } : {}),
      },
    }));
    setAuditLogs((prev) => [
      {
        id: `aud_${Date.now()}`,
        adminUid: currentUser.uid,
        adminEmail: currentUser.email || 'admin@verifi.app',
        action: 'MARKET_SCHEDULE_UPDATED',
        targetId: marketId,
        details: `Updated display schedule/visibility (${JSON.stringify(patch)}). On-chain outcome remains locked.`,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    pushToast('success', 'Market schedule updated');
  };

  const adminToggleApprovedSource = (sourceId: string) => {
    if (!currentUser.isAdmin) return;
    setApprovedSources((prev) =>
      prev.map((s) => (s.id === sourceId ? { ...s, active: !s.active } : s))
    );
    pushToast('success', 'Resolution source updated');
  };

  const adminAddApprovedSource = (
    name: string,
    domain: string,
    cats: PredictionCategoryId[]
  ) => {
    if (!currentUser.isAdmin) return;
    if (!name.trim() || !domain.trim()) return;
    const id = `src_${Date.now().toString(36)}`;
    setApprovedSources((prev) => [
      {
        id,
        name: name.trim(),
        domain: domain.trim(),
        categories: cats.length > 0 ? cats : ['community'],
        active: true,
      },
      ...prev,
    ]);
    pushToast('success', 'Approved resolution source added');
  };

  // CrowdCall Actions
  const submitCrowdCallPrediction = async (input: {
    marketId: string;
    side: CrowdCallSide;
    confidence: number;
    rationale?: string;
    visibility?: 'public' | 'group';
    groupId?: string;
  }): Promise<CrowdCallPrediction | null> => {
    const market = markets.find((m) => m.id === input.marketId);
    if (!market) {
      pushToast('error', 'Market not found');
      return null;
    }
    try {
      const res = await fetch('/api/crowdcall/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          marketId: market.id,
          marketTitle: market.title,
          marketCategory: market.category,
          marketClosingTime: market.closingTime,
          marketResolved: market.resolved,
          userId: currentUser.uid,
          username: currentUser.username,
          nickname: currentUser.nickname,
          userAvatarUrl: currentUser.avatarUrl,
          side: input.side,
          confidence: input.confidence,
          rationale: input.rationale,
          visibility: input.visibility || 'public',
          groupId: input.groupId,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        pushToast('error', 'Cannot submit CrowdCall', json.error || 'Validation error');
        return null;
      }
      const created = json.prediction as CrowdCallPrediction;
      setCrowdCallPredictions((prev) => [
        created,
        ...prev.filter((p) => p.id !== created.id),
      ]);

      if (authMode === 'firebase' && firebaseUser?.emailVerified) {
        try {
          await setDoc(doc(db, 'crowdcall_predictions', created.id), {
            ...created,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `crowdcall_predictions/${created.id}`);
        }
      }

      pushToast(
        'success',
        `CrowdCall locked: ${created.originalSide} (${created.originalConfidence}%)`,
        'Crowd consensus is now revealed and compared against pm-AMM odds.'
      );
      return created;
    } catch (err) {
      pushToast(
        'error',
        'CrowdCall submission failed',
        err instanceof Error ? err.message : 'Network error'
      );
      return null;
    }
  };

  const updateCrowdCallStance = async (input: {
    predictionId: string;
    side: CrowdCallSide;
    confidence: number;
    note?: string;
  }): Promise<CrowdCallPrediction | null> => {
    const existing = crowdCallPredictions.find((p) => p.id === input.predictionId);
    const market = existing ? markets.find((m) => m.id === existing.marketId) : undefined;
    try {
      const res = await fetch('/api/crowdcall/predict/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          predictionId: input.predictionId,
          userId: currentUser.uid,
          side: input.side,
          confidence: input.confidence,
          note: input.note,
          marketClosingTime: market?.closingTime,
          marketResolved: market?.resolved,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        pushToast('error', 'Cannot update stance', json.error || 'Update blocked');
        return null;
      }
      const updated = json.prediction as CrowdCallPrediction;
      setCrowdCallPredictions((prev) =>
        prev.map((p) => (p.id === updated.id ? updated : p))
      );

      if (authMode === 'firebase' && firebaseUser?.emailVerified) {
        try {
          await updateDoc(doc(db, 'crowdcall_predictions', updated.id), {
            currentSide: updated.currentSide,
            currentConfidence: updated.currentConfidence,
            versions: updated.versions,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `crowdcall_predictions/${updated.id}`);
        }
      }

      pushToast(
        'success',
        `Recorded Stance Version v${updated.versions.length}`,
        'Your original call and timestamp remain permanently preserved.'
      );
      return updated;
    } catch (err) {
      pushToast(
        'error',
        'Failed to save stance update',
        err instanceof Error ? err.message : 'Network error'
      );
      return null;
    }
  };

  const createPredictionGroup = async (input: {
    name: string;
    description: string;
    category: PredictionCategoryId | 'all';
    privacy: 'public' | 'private';
  }): Promise<PredictionGroup | null> => {
    try {
      const res = await fetch('/api/crowdcall/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...input,
          ownerUid: currentUser.uid,
          ownerUsername: currentUser.username,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        pushToast('error', 'Could not create group', json.error || 'Invalid group details');
        return null;
      }
      const group = json.group as PredictionGroup;
      setPredictionGroups((prev) => [group, ...prev]);

      if (authMode === 'firebase' && firebaseUser?.emailVerified) {
        try {
          await setDoc(doc(db, 'prediction_groups', group.id), {
            id: group.id,
            name: group.name,
            description: group.description,
            category: group.category,
            privacy: group.privacy,
            ownerUid: group.ownerUid,
            ownerUsername: group.ownerUsername,
            memberCount: group.memberCount,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await setDoc(doc(db, 'prediction_groups', group.id, 'members', currentUser.uid), {
            uid: currentUser.uid,
            username: currentUser.username,
            role: 'owner',
            joinedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `prediction_groups/${group.id}`);
        }
      }

      pushToast(
        'success',
        `${group.privacy === 'private' ? 'Private' : 'Public'} prediction group created`,
        group.inviteCode ? `Share invite code: ${group.inviteCode}` : undefined
      );
      return group;
    } catch (err) {
      pushToast(
        'error',
        'Group creation failed',
        err instanceof Error ? err.message : 'Network error'
      );
      return null;
    }
  };

  const joinPredictionGroup = async (input: {
    groupId: string;
    inviteCode?: string;
  }): Promise<boolean> => {
    try {
      const res = await fetch(`/api/crowdcall/groups/${encodeURIComponent(input.groupId)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: currentUser.uid,
          inviteCode: input.inviteCode,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        pushToast('error', 'Cannot join group', json.error || 'Access denied');
        return false;
      }
      const updated = json.group as PredictionGroup;
      setPredictionGroups((prev) =>
        prev.map((g) => (g.id === updated.id ? updated : g))
      );

      if (authMode === 'firebase' && firebaseUser?.emailVerified) {
        try {
          await setDoc(doc(db, 'prediction_groups', updated.id, 'members', currentUser.uid), {
            uid: currentUser.uid,
            username: currentUser.username,
            role: 'member',
            joinedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(
            err,
            OperationType.CREATE,
            `prediction_groups/${updated.id}/members/${currentUser.uid}`
          );
        }
      }

      pushToast('success', `Joined ${updated.name}`);
      return true;
    } catch (err) {
      pushToast(
        'error',
        'Failed to join group',
        err instanceof Error ? err.message : 'Network error'
      );
      return false;
    }
  };

  // Prediction Market Actions (VeriFiPredictionMarket on Celo)
  const openMarketDetail = (marketId: string, tab: NavTab = 'market_detail') => {
    setSelectedMarketId(marketId);
    setActiveTab(tab);
  };

  const appendMarketAudit = async (entry: Omit<MarketAuditEntry, 'id' | 'createdAt'>) => {
    const id = `mal_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const record: MarketAuditEntry = { id, ...entry, createdAt: nowIso };
    setMarketAuditLogs((prev) => [record, ...prev]);

    if (authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await setDoc(doc(db, 'market_audit_logs', id), {
          id,
          marketId: entry.marketId,
          onChainMarketId: entry.onChainMarketId,
          actorUid: currentUser.uid,
          actorLabel: entry.actorLabel.slice(0, 64),
          actorRole: entry.actorRole.slice(0, 64),
          action: entry.action,
          details: entry.details.slice(0, 1200),
          ...(entry.txHash ? { txHash: entry.txHash } : {}),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `market_audit_logs/${id}`);
      }
    }
  };

  const recordVerifiedMarketTrade = async (
    trade: Omit<MarketTradeRecord, 'id' | 'explorerUrl' | 'status' | 'createdAt'> & {
      status?: 'confirmed' | 'simulated';
      isSimulated?: boolean;
      explorerUrl?: string;
    }
  ) => {
    const id = `mtr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const simulated = Boolean(trade.isSimulated || trade.status === 'simulated');
    const rec: MarketTradeRecord = {
      id,
      ...trade,
      explorerUrl: simulated
        ? undefined
        : trade.explorerUrl || getCeloExplorerTxUrl(trade.txHash, trade.chainId),
      status: simulated ? 'simulated' : 'confirmed',
      isSimulated: simulated,
      createdAt: nowIso,
    };
    setMarketTrades((prev) => [rec, ...prev]);

    if (!simulated && authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await setDoc(doc(db, 'market_trades', id), {
          id,
          marketId: trade.marketId,
          onChainMarketId: trade.onChainMarketId,
          marketTitle: trade.marketTitle.slice(0, 128),
          traderUid: currentUser.uid,
          traderUsername: trade.traderUsername.slice(0, 32),
          walletAddress: trade.walletAddress,
          action: trade.action,
          collateralAmountRaw: Math.round(trade.collateralAmountRaw),
          sharesAmountRaw: Math.round(trade.sharesAmountRaw),
          feeAmountRaw: Math.round(trade.feeAmountRaw),
          impliedProbabilityAfter: Math.min(1, Math.max(0, trade.impliedProbabilityAfter)),
          txHash: trade.txHash,
          chainId: trade.chainId,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `market_trades/${id}`);
      }
    }
  };

  const createPredictionMarket = async (input: {
    title: string;
    description: string;
    category: PredictionCategoryId;
    closingTimeIso: string;
    openingTimeIso?: string;
    resolutionDeadlineIso?: string;
    imageUrl?: string;
    resolutionRules: string;
    evidenceSource: string;
    approvedSourceId?: string;
    approvedSourceLabel?: string;
    resolverRole: ResolverRole;
    disputeWindowHours: number;
    initialLiquidityCelo: number;
    initialProbPct: number;
    feeBps: number;
    isDynamic: boolean;
  }): Promise<PredictionMarket | null> => {
    const validation = validatePredictionMarketInput({
      title: input.title,
      description: input.description,
      category: input.category,
      resolutionRules: input.resolutionRules,
      evidenceSource: input.evidenceSource,
      closingTimeIso: input.closingTimeIso,
      openingTimeIso: input.openingTimeIso,
      resolutionDeadlineIso: input.resolutionDeadlineIso,
      imageUrl: input.imageUrl,
      initialLiquidityCelo: input.initialLiquidityCelo,
      initialProbPct: input.initialProbPct,
      feeBps: input.feeBps,
    });
    if (!validation.ok) {
      pushToast('error', 'Invalid market configuration', validation.error);
      return null;
    }

    const useSimulated =
      !celoNetworkInfo.predictionMarketAddress ||
      !celoNetworkInfo.rpcUrl ||
      !currentUser.connectedEvmAddress ||
      !currentUser.walletProvider;

    if (useSimulated) {
      const maxId = markets.reduce((acc, m) => Math.max(acc, m.onChainMarketId || 1000), 1000);
      const simRes = executeSimulatedCreateMarket({
        nextNumId: maxId + 1,
        wallet: simulatedWallet,
        creatorUid: currentUser.uid,
        creatorUsername: currentUser.username,
        title: input.title,
        description: input.description,
        category: input.category,
        closingTimeIso: input.closingTimeIso,
        resolutionRules: input.resolutionRules,
        evidenceSource: input.evidenceSource,
        initialLiquidityCelo: input.initialLiquidityCelo,
        initialProbPct: input.initialProbPct,
        feeBps: input.feeBps,
        isDynamic: input.isDynamic,
        imageUrl: input.imageUrl,
      });
      if (!simRes.ok) {
        pushToast('error', 'Simulated market creation blocked', simRes.error);
        return null;
      }

      setSimulatedWallet(simRes.updatedWallet);
      setMarkets((prev) => [simRes.market, ...prev]);
      setPmAmmMarketCount((c) => c + 1);
      setMarketTrades((prev) => [simRes.trade, ...prev]);
      await appendMarketAudit({
        marketId: simRes.market.id,
        onChainMarketId: simRes.market.onChainMarketId,
        actorUid: currentUser.uid,
        actorLabel: `@${currentUser.username}`,
        actorRole: input.resolverRole,
        action: 'MARKET_CREATED',
        details: `[SIMULATED DEMO] Created simulated Celo market #${simRes.market.onChainMarketId} with ${input.initialLiquidityCelo} DEMO CELO.`,
        txHash: simRes.trade.txHash,
      });
      pushToast(
        'success',
        'DEMO prediction market created (SIMULATED)',
        `Created with ${input.initialLiquidityCelo} DEMO CELO — no live Celo transaction sent.`
      );
      openMarketDetail(simRes.market.id);
      return simRes.market;
    }

    const closingUnix = Math.floor(Date.parse(input.closingTimeIso) / 1000);
    const chainId = currentUser.connectedChainId || celoNetworkInfo.chainId;

    try {
      const txResult = await createCeloMarketTx({
        providerName: currentUser.walletProvider,
        fromAddress: currentUser.connectedEvmAddress as `0x${string}`,
        title: input.title.trim(),
        category: input.category,
        closingTimeUnix: closingUnix,
        initialLiquidityCelo: input.initialLiquidityCelo,
        feeBps: input.feeBps,
        initialProbPct: input.initialProbPct,
        runtimeCfg: pmAmmRuntimeConfig,
      });

      await fetch('/api/markets/verify-tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txHash: txResult.txHash }),
      }).catch(() => {});

      const marketId = `celo_pm_${txResult.onChainMarketId}`;
      const resolverDisclosure = `Disclosed authority ${currentUser.connectedEvmAddress} (@${currentUser.username}) signs on-chain resolution after closing time (${input.disputeWindowHours}h dispute window).`;
      const nowIso = new Date().toISOString();

      if (authMode === 'firebase' && firebaseUser?.emailVerified) {
        try {
          await setDoc(doc(db, 'prediction_markets', marketId), {
            id: marketId,
            onChainMarketId: txResult.onChainMarketId,
            contractAddress: txResult.contractAddress,
            chainId,
            authorityAddress: currentUser.connectedEvmAddress,
            creatorUid: currentUser.uid,
            creatorUsername: currentUser.username,
            title: input.title.trim(),
            description: input.description.trim(),
            category: input.category,
            ...(input.imageUrl?.trim() ? { imageUrl: input.imageUrl.trim() } : {}),
            ...(input.openingTimeIso ? { openingTime: Timestamp.fromDate(new Date(input.openingTimeIso)) } : {}),
            closingTime: Timestamp.fromDate(new Date(input.closingTimeIso)),
            ...(input.resolutionDeadlineIso
              ? { resolutionDeadline: Timestamp.fromDate(new Date(input.resolutionDeadlineIso)) }
              : {}),
            ...(input.approvedSourceId ? { approvedSourceId: input.approvedSourceId } : {}),
            ...(input.approvedSourceLabel ? { approvedSourceLabel: input.approvedSourceLabel } : {}),
            resolutionRules: input.resolutionRules.trim(),
            evidenceSource: input.evidenceSource.trim(),
            resolverRole: input.resolverRole,
            resolverDisclosure,
            disputeWindowHours: input.disputeWindowHours,
            status: 'Open',
            resolved: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `prediction_markets/${marketId}`);
        }
      }

      setFirestoreMarketMeta((prev) => ({
        ...prev,
        [marketId]: {
          description: input.description.trim(),
          category: input.category,
          imageUrl: input.imageUrl?.trim(),
          openingTime: input.openingTimeIso,
          resolutionDeadline: input.resolutionDeadlineIso,
          approvedSourceId: input.approvedSourceId,
          approvedSourceLabel: input.approvedSourceLabel,
          resolutionRules: input.resolutionRules.trim(),
          evidenceSource: input.evidenceSource.trim(),
          resolverRole: input.resolverRole,
          resolverDisclosure,
          disputeWindowHours: input.disputeWindowHours,
          creatorUid: currentUser.uid,
          creatorUsername: currentUser.username,
        },
      }));

      await recordVerifiedMarketTrade({
        marketId,
        onChainMarketId: txResult.onChainMarketId,
        marketTitle: input.title.trim(),
        traderUid: currentUser.uid,
        traderUsername: currentUser.username,
        walletAddress: currentUser.connectedEvmAddress!,
        action: 'create_market',
        collateralAmountRaw: Math.floor(input.initialLiquidityCelo * TOKEN_DECIMALS_FACTOR),
        sharesAmountRaw: 0,
        feeAmountRaw: 0,
        impliedProbabilityAfter: input.initialProbPct / 100,
        txHash: txResult.txHash,
        chainId,
        status: 'confirmed',
        isSimulated: false,
      });

      await appendMarketAudit({
        marketId,
        onChainMarketId: txResult.onChainMarketId,
        actorUid: currentUser.uid,
        actorLabel: `@${currentUser.username}`,
        actorRole: input.resolverRole,
        action: 'MARKET_CREATED',
        details: `Created on-chain Celo market #${txResult.onChainMarketId} with ${input.initialLiquidityCelo} CELO liquidity and evidence source ${input.evidenceSource.trim()}.`,
        txHash: txResult.txHash,
      });

      await refreshOnChainMarkets(true);
      await refreshWalletBalances();

      const created: PredictionMarket = {
        id: marketId,
        onChainMarketId: txResult.onChainMarketId,
        contractAddress: txResult.contractAddress,
        chainId,
        collateralSymbol: 'CELO',
        collateralDecimals: 6,
        authorityAddress: currentUser.connectedEvmAddress!,
        creatorUid: currentUser.uid,
        creatorUsername: currentUser.username,
        title: input.title.trim(),
        description: input.description.trim(),
        category: input.category,
        imageUrl: input.imageUrl?.trim(),
        openingTime: input.openingTimeIso,
        closingTime: input.closingTimeIso,
        resolutionDeadline: input.resolutionDeadlineIso,
        approvedSourceId: input.approvedSourceId,
        approvedSourceLabel: input.approvedSourceLabel,
        resolutionTimeUnix: closingUnix,
        resolutionRules: input.resolutionRules.trim(),
        evidenceSource: input.evidenceSource.trim(),
        resolverRole: input.resolverRole,
        resolverDisclosure,
        disputeWindowHours: input.disputeWindowHours,
        status: 'Open',
        resolved: false,
        winningOutcome: null,
        hasPool: true,
        isDynamic: input.isDynamic,
        feeBps: input.feeBps,
        yesReserveRaw: 0,
        noReserveRaw: 0,
        totalCollateralRaw: Math.floor(input.initialLiquidityCelo * TOKEN_DECIMALS_FACTOR),
        liquidityParamRaw: '0',
        initialLiquidityRaw: '0',
        creationTimeUnix: Math.floor(Date.now() / 1000),
        yesProbability: input.initialProbPct / 100,
        noProbability: 1 - input.initialProbPct / 100,
        createdAt: nowIso,
        updatedAt: nowIso,
        onChainSynced: true,
        isDemoData: false,
        executionMode: chainId === 42220 ? 'celo_mainnet' : 'celo_sepolia',
      };

      pushToast(
        'success',
        'Prediction market deployed on Celo',
        `Market #${txResult.onChainMarketId} live on VeriFiPredictionMarket.`
      );
      openMarketDetail(marketId);
      return created;
    } catch (err) {
      pushToast(
        'error',
        'Market deployment failed',
        err instanceof Error ? err.message : 'Transaction rejected or failed on Celo.'
      );
      return null;
    }
  };

  const tradePredictionMarket = async (input: {
    marketId: string;
    mode: 'buy' | 'sell';
    side: 'yes' | 'no';
    amountUi: number;
  }): Promise<boolean> => {
    const market = markets.find((m) => m.id === input.marketId);
    if (!market) {
      pushToast('error', 'Market not found');
      return false;
    }
    if (market.resolved) {
      pushToast('error', 'Market already resolved', 'Redeem winning shares in Portfolio or Market Details.');
      return false;
    }
    if (!Number.isFinite(input.amountUi) || input.amountUi <= 0) {
      pushToast('error', 'Enter a positive trade amount');
      return false;
    }

    const useSimulated =
      market.executionMode === 'simulated' ||
      market.isDemoData === true ||
      !celoNetworkInfo.predictionMarketAddress ||
      !celoNetworkInfo.rpcUrl ||
      !currentUser.connectedEvmAddress ||
      !currentUser.walletProvider;

    if (useSimulated) {
      const simOut =
        input.mode === 'buy'
          ? executeSimulatedBuy({
              market,
              wallet: simulatedWallet,
              side: input.side,
              collateralUi: input.amountUi,
              traderUid: currentUser.uid,
              traderUsername: currentUser.username,
            })
          : executeSimulatedSell({
              market,
              wallet: simulatedWallet,
              side: input.side,
              sharesUi: input.amountUi,
              traderUid: currentUser.uid,
              traderUsername: currentUser.username,
            });
      if (!simOut.ok) {
        pushToast('error', 'Simulated trade blocked', simOut.error);
        return false;
      }

      setMarkets((prev) => prev.map((m) => (m.id === market.id ? simOut.updatedMarket : m)));
      setSimulatedWallet(simOut.updatedWallet);
      setMarketTrades((prev) => [simOut.trade, ...prev]);
      pushToast(
        'success',
        `Simulated ${input.mode.toUpperCase()} ${input.side.toUpperCase()} (DEMO)`,
        `Updated simulated DEMO CELO position — not an on-chain tx.`
      );
      return true;
    }

    if (input.mode === 'sell') {
      pushToast(
        'info',
        'Hold or Redeem at Settlement',
        'On-chain VeriFiPredictionMarket holds CELO stakes until resolution; use Demo Mode to test pm-AMM early share exits.'
      );
      return false;
    }

    const effL = computeEffectiveLiquidityFloat({
      liquidityParamRaw: market.liquidityParamRaw,
      isDynamic: market.isDynamic,
      creationTimeUnix: market.creationTimeUnix,
      maturityTimeUnix: market.resolutionTimeUnix,
    });

    try {
      const quote = quoteBuyOutcome({
        side: input.side,
        collateralInUi: input.amountUi,
        feeBps: market.feeBps,
        yesReserveRaw: market.yesReserveRaw,
        noReserveRaw: market.noReserveRaw,
        effectiveLiquidityFloat: effL,
      });

      const txHash = await executeCeloMarketBuyTx({
        providerName: currentUser.walletProvider,
        fromAddress: currentUser.connectedEvmAddress as `0x${string}`,
        market,
        side: input.side,
        amountCelo: input.amountUi,
        runtimeCfg: pmAmmRuntimeConfig,
      });

      await fetch('/api/markets/verify-tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txHash }),
      }).catch(() => {});

      const chainId = market.chainId || currentUser.connectedChainId || celoNetworkInfo.chainId;
      await recordVerifiedMarketTrade({
        marketId: market.id,
        onChainMarketId: market.onChainMarketId,
        marketTitle: market.title,
        traderUid: currentUser.uid,
        traderUsername: currentUser.username,
        walletAddress: currentUser.connectedEvmAddress!,
        action: input.side === 'yes' ? 'buy_yes' : 'buy_no',
        collateralAmountRaw: Math.floor(input.amountUi * TOKEN_DECIMALS_FACTOR),
        sharesAmountRaw: quote ? quote.expectedSharesRaw : Math.floor(input.amountUi * TOKEN_DECIMALS_FACTOR),
        feeAmountRaw: quote ? quote.feeRaw : 0,
        impliedProbabilityAfter: quote
          ? input.side === 'yes'
            ? quote.probAfter
            : 1 - quote.probAfter
          : market.yesProbability,
        txHash,
        chainId,
        status: 'confirmed',
        isSimulated: false,
      });

      await refreshOnChainMarkets(true);
      await refreshWalletBalances();
      pushToast(
        'success',
        `Bought ${input.side.toUpperCase()} position on Celo`,
        `Confirmed tx ${txHash.slice(0, 10)}...`
      );
      return true;
    } catch (err) {
      pushToast(
        'error',
        'On-chain trade failed',
        err instanceof Error ? err.message : 'Transaction rejected or failed.'
      );
      return false;
    }
  };

  const redeemPredictionMarket = async (marketId: string): Promise<boolean> => {
    const market = markets.find((m) => m.id === marketId);
    if (!market) return false;
    if (!market.resolved) {
      pushToast('error', 'Market not resolved yet', 'Redemption opens after outcome resolution.');
      return false;
    }

    const useSimulated =
      market.executionMode === 'simulated' ||
      market.isDemoData === true ||
      !celoNetworkInfo.predictionMarketAddress ||
      !celoNetworkInfo.rpcUrl ||
      !currentUser.connectedEvmAddress ||
      !currentUser.walletProvider;

    if (useSimulated) {
      const simOut = executeSimulatedRedeem({
        market,
        wallet: simulatedWallet,
        traderUid: currentUser.uid,
        traderUsername: currentUser.username,
      });
      if (!simOut.ok) {
        pushToast('error', 'Simulated redemption unavailable', simOut.error);
        return false;
      }
      setSimulatedWallet(simOut.updatedWallet);
      setMarketTrades((prev) => [simOut.trade, ...prev]);
      pushToast(
        'success',
        'Simulated winnings redeemed (DEMO)',
        `+${(simOut.redeemedRaw / TOKEN_DECIMALS_FACTOR).toFixed(2)} DEMO CELO credited.`
      );
      return true;
    }

    try {
      const txHash = await executeCeloMarketRedeemTx({
        providerName: currentUser.walletProvider,
        fromAddress: currentUser.connectedEvmAddress as `0x${string}`,
        market,
        runtimeCfg: pmAmmRuntimeConfig,
      });

      await fetch('/api/markets/verify-tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txHash }),
      }).catch(() => {});

      const pos = userPositions[market.id];
      const winningSharesRaw = market.winningOutcome ? pos?.yesRaw ?? 0 : pos?.noRaw ?? 0;
      const chainId = market.chainId || currentUser.connectedChainId || celoNetworkInfo.chainId;

      await recordVerifiedMarketTrade({
        marketId: market.id,
        onChainMarketId: market.onChainMarketId,
        marketTitle: market.title,
        traderUid: currentUser.uid,
        traderUsername: currentUser.username,
        walletAddress: currentUser.connectedEvmAddress!,
        action: 'redeem',
        collateralAmountRaw: winningSharesRaw,
        sharesAmountRaw: winningSharesRaw,
        feeAmountRaw: 0,
        impliedProbabilityAfter: market.winningOutcome ? 1 : 0,
        txHash,
        chainId,
        status: 'confirmed',
        isSimulated: false,
      });

      await refreshOnChainMarkets(true);
      await refreshWalletBalances();
      pushToast('success', 'Winnings redeemed on Celo', `Confirmed tx ${txHash.slice(0, 10)}...`);
      return true;
    } catch (err) {
      pushToast(
        'error',
        'Redemption failed',
        err instanceof Error ? err.message : 'Unable to redeem winning shares.'
      );
      return false;
    }
  };

  const resolvePredictionMarket = async (input: {
    marketId: string;
    winningOutcome: boolean;
    evidenceUrl: string;
    notes?: string;
  }): Promise<boolean> => {
    const market = markets.find((m) => m.id === input.marketId);
    if (!market) return false;

    const isSimMarket = market.executionMode === 'simulated' || market.isDemoData === true;
    if (isSimMarket) {
      if (market.resolved) {
        pushToast('error', 'Market already resolved');
        return false;
      }
      if (!currentUser.isAdmin && market.creatorUid !== currentUser.uid) {
        pushToast('error', 'Unauthorized', 'Only the demo market creator or admin can resolve this demo market.');
        return false;
      }
      if (input.evidenceUrl.trim().length < 8) {
        pushToast('error', 'Evidence URL required', 'Attach a verifiable evidence URL.');
        return false;
      }
      const simSig = createSimulatedTxId('pm_resolve');
      const nowIso = new Date().toISOString();
      setMarkets((prev) =>
        prev.map((m) =>
          m.id === market.id
            ? {
                ...m,
                status: 'Resolved',
                resolved: true,
                winningOutcome: input.winningOutcome,
                yesProbability: input.winningOutcome ? 1 : 0,
                noProbability: input.winningOutcome ? 0 : 1,
                resolvedEvidenceUrl: input.evidenceUrl.trim(),
                resolvedNotes: input.notes?.trim() || '[SIMULATED DEMO] Resolved via demo verifier.',
                resolvedTxHash: simSig,
                updatedAt: nowIso,
              }
            : m
        )
      );
      await appendMarketAudit({
        marketId: market.id,
        onChainMarketId: market.onChainMarketId,
        actorUid: currentUser.uid,
        actorLabel: `@${currentUser.username}`,
        actorRole: market.resolverRole,
        action: 'MARKET_RESOLVED_ONCHAIN',
        details: `[SIMULATED DEMO] Resolved simulated market as ${input.winningOutcome ? 'YES' : 'NO'} with evidence ${input.evidenceUrl.trim()}.`,
        txHash: simSig,
      });
      pushToast(
        'success',
        `DEMO market #${market.onChainMarketId} resolved (SIMULATED)`,
        `Outcome: ${input.winningOutcome ? 'YES' : 'NO'} · Winning SIMULATED shares can now be redeemed.`
      );
      return true;
    }

    const guard = canResolvePredictionMarket({
      resolved: market.resolved,
      resolutionTimeUnix: market.resolutionTimeUnix,
      authorityAddress: market.authorityAddress,
      signerAddress: currentUser.connectedEvmAddress,
      evidenceUrl: input.evidenceUrl,
    });
    if (!guard.ok) {
      pushToast('error', 'Resolution blocked', guard.error);
      return false;
    }
    if (!currentUser.connectedEvmAddress) {
      pushToast('error', 'Connect the disclosed authority EVM wallet to sign resolveMarket');
      return false;
    }

    try {
      const txHash = await executeCeloMarketResolveTx({
        providerName: currentUser.walletProvider,
        fromAddress: currentUser.connectedEvmAddress as `0x${string}`,
        market,
        winningOutcome: input.winningOutcome,
        evidenceUri: input.evidenceUrl.trim(),
        runtimeCfg: pmAmmRuntimeConfig,
      });

      await fetch('/api/markets/verify-tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txHash }),
      }).catch(() => {});

      if (authMode === 'firebase' && firebaseUser?.emailVerified && market.creatorUid === currentUser.uid) {
        try {
          await updateDoc(doc(db, 'prediction_markets', market.id), {
            status: 'Resolved',
            resolved: true,
            winningOutcome: input.winningOutcome,
            resolvedEvidenceUrl: input.evidenceUrl.trim(),
            resolvedNotes: input.notes?.trim() || '',
            resolvedTxHash: txHash,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `prediction_markets/${market.id}`);
        }
      }

      await appendMarketAudit({
        marketId: market.id,
        onChainMarketId: market.onChainMarketId,
        actorUid: currentUser.uid,
        actorLabel: `@${currentUser.username}`,
        actorRole: market.resolverRole,
        action: 'MARKET_RESOLVED_ONCHAIN',
        details: `Resolved on-chain as ${input.winningOutcome ? 'YES' : 'NO'} with evidence ${input.evidenceUrl.trim()}.`,
        txHash,
      });

      await refreshOnChainMarkets(true);
      pushToast(
        'success',
        `Market #${market.onChainMarketId} resolved on Celo`,
        `Outcome: ${input.winningOutcome ? 'YES' : 'NO'} · Holders can now redeem.`
      );
      return true;
    } catch (err) {
      pushToast(
        'error',
        'On-chain resolution failed',
        err instanceof Error ? err.message : 'Transaction rejected or failed.'
      );
      return false;
    }
  };

  const submitMarketDispute = async (input: {
    marketId: string;
    reason: string;
    evidenceUrl: string;
  }): Promise<boolean> => {
    const market = markets.find((m) => m.id === input.marketId);
    if (!market) return false;
    const guard = canDisputePredictionMarket({
      status: market.status,
      resolved: market.resolved,
      reason: input.reason,
      evidenceUrl: input.evidenceUrl,
    });
    if (!guard.ok) {
      pushToast('error', 'Cannot file dispute', guard.error);
      return false;
    }

    const id = `disp_${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    const dispute: MarketDispute = {
      id,
      marketId: market.id,
      onChainMarketId: market.onChainMarketId,
      marketTitle: market.title,
      challengerUid: currentUser.uid,
      challengerUsername: currentUser.username,
      reason: input.reason.trim(),
      evidenceUrl: input.evidenceUrl.trim(),
      status: 'Open',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    setMarketDisputes((prev) => [dispute, ...prev]);
    if (!market.resolved) {
      setMarkets((prev) =>
        prev.map((m) => (m.id === market.id ? { ...m, status: 'Disputed', updatedAt: nowIso } : m))
      );
    }

    if (authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await setDoc(doc(db, 'market_disputes', id), {
          id,
          marketId: market.id,
          onChainMarketId: market.onChainMarketId,
          marketTitle: market.title.slice(0, 128),
          challengerUid: currentUser.uid,
          challengerUsername: currentUser.username,
          reason: input.reason.trim(),
          evidenceUrl: input.evidenceUrl.trim(),
          status: 'Open',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `market_disputes/${id}`);
      }
    }

    await appendMarketAudit({
      marketId: market.id,
      onChainMarketId: market.onChainMarketId,
      actorUid: currentUser.uid,
      actorLabel: `@${currentUser.username}`,
      actorRole: 'market_participant',
      action: 'DISPUTE_FILED',
      details: `Dispute submitted: ${input.reason.trim()} (Evidence: ${input.evidenceUrl.trim()})`,
    });

    pushToast('info', 'Dispute submitted for public verification', 'Recorded in immutable audit trail.');
    return true;
  };

  const reviewMarketDispute = async (
    disputeId: string,
    status: 'Under Review' | 'Upheld' | 'Dismissed',
    note: string
  ): Promise<boolean> => {
    if (!currentUser.isAdmin) {
      pushToast('error', 'Unauthorized', 'Only governance reviewers can update dispute status.');
      return false;
    }
    const target = marketDisputes.find((d) => d.id === disputeId);
    if (!target) return false;
    const nowIso = new Date().toISOString();
    setMarketDisputes((prev) =>
      prev.map((d) =>
        d.id === disputeId
          ? {
              ...d,
              status,
              resolutionNote: note.trim(),
              reviewedBy: currentUser.email || 'ADMIN01',
              updatedAt: nowIso,
            }
          : d
      )
    );

    if (authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await updateDoc(doc(db, 'market_disputes', disputeId), {
          status,
          resolutionNote: note.trim(),
          reviewedBy: currentUser.email || 'ADMIN01',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `market_disputes/${disputeId}`);
      }
    }

    await appendMarketAudit({
      marketId: target.marketId,
      onChainMarketId: target.onChainMarketId,
      actorUid: currentUser.uid,
      actorLabel: currentUser.email || 'ADMIN01',
      actorRole: 'community_dispute_panel',
      action: 'DISPUTE_REVIEWED',
      details: `Dispute ${disputeId} marked ${status}: ${note.trim()}. (On-chain market outcome cannot be silently altered.)`,
    });

    pushToast('success', 'Dispute review logged', `Marked ${status} in public audit log.`);
    return true;
  };

  const addMarketComment = async (
    marketId: string,
    body: string,
    sideStance: 'YES' | 'NO' | 'NEUTRAL' = 'NEUTRAL',
    parentCommentId?: string
  ): Promise<boolean> => {
    const text = body.trim();
    if (text.length < 2) {
      pushToast('error', 'Comment too short');
      return false;
    }
    const id = `mc_${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    const comment: MarketComment = {
      id,
      marketId,
      authorUid: currentUser.uid,
      authorUsername: currentUser.username,
      authorNickname: currentUser.nickname,
      authorAvatarUrl: currentUser.avatarUrl,
      sideStance,
      body: text,
      parentCommentId: parentCommentId || undefined,
      moderationStatus: 'visible',
      createdAt: nowIso,
    };
    setMarketComments((prev) => [comment, ...prev]);

    if (authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await setDoc(doc(db, 'market_comments', id), {
          id,
          marketId,
          authorUid: currentUser.uid,
          authorUsername: currentUser.username,
          authorNickname: currentUser.nickname || '',
          sideStance,
          body: text,
          ...(parentCommentId ? { parentCommentId } : {}),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `market_comments/${id}`);
      }
    }
    return true;
  };

  const reportMarketComment = async (
    commentId: string,
    marketId: string,
    reason: string
  ): Promise<boolean> => {
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      pushToast('error', 'Report reason required', 'Enter at least 3 characters explaining the issue.');
      return false;
    }
    try {
      const res = await fetch(`/api/crowdcall/comments/${encodeURIComponent(commentId)}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          marketId,
          reportedByUid: currentUser.uid,
          reason: cleanReason,
        }),
      });
      const json = await res.json();
      if (res.ok && json.report) {
        setCommentReports((prev) => [json.report, ...prev]);
      }
    } catch {
      // Proceed with local state
    }

    setMarketComments((prev) =>
      prev.map((c) =>
        c.id === commentId
          ? {
              ...c,
              reported: true,
              reportReason: cleanReason,
              reportedByUid: currentUser.uid,
            }
          : c
      )
    );

    if (authMode === 'firebase' && firebaseUser?.emailVerified) {
      try {
        await updateDoc(doc(db, 'market_comments', commentId), {
          reported: true,
          reportReason: cleanReason,
          reportedByUid: currentUser.uid,
        });
      } catch {
        // Non-blocking if local/seed comment
      }
    }

    pushToast('info', 'Comment reported', 'Added to the Admin moderation queue.');
    return true;
  };

  const userStatsByUid = useMemo(() => {
    const result: Record<string, UserPredictionStats> = {};
    const allUsers = new Map<string, UserProfile>();
    allUsers.set(currentUser.uid, currentUser);
    for (const u of users) allUsers.set(u.uid, u);

    for (const uid of allUsers.keys()) {
      result[uid] = computeUserPredictionStats({
        uid,
        predictions: crowdCallPredictions,
        markets,
        comments: marketComments,
      });
    }
    return result;
  }, [currentUser, users, crowdCallPredictions, markets, marketComments]);

  const value = useMemo<VeriFiContextValue>(
    () => ({
      authMode,
      authReady,
      firebaseUser,
      currentUser,
      wallet,
      ledger,
      challenges,
      users,
      categories,
      conversations,
      messages,
      referrals,
      redemptions,
      sportsFixtures,
      moviePredictions,
      locationPrompts,
      todPrompts,
      auditLogs,
      notifications,
      toasts,
      celoNetworkInfo,
      runtimeConfig,
      simulatedWallet,
      isSimulatedMode,
      sportsFixturesNotice,
      appFeeBps,
      treasuryBalanceMicroCelo,
      activeTab,
      setActiveTab,
      sharedChallengeId,
      setSharedChallengeId,
      loadChallengeById,
      veriBotOpen,
      setVeriBotOpen,
      veriBotContextChallenge,
      setVeriBotContextChallenge,
      pushToast,
      dismissToast,
      enterDemoSandbox,
      signInWithGoogle,
      gmailAccessToken,
      gmailAuthError,
      connectGmailAccount,
      disconnectGmailSession,
      loginAdminPortal,
      registerWithEmail,
      loginWithEmail,
      authenticatorEnabled,
      hasAppBearerSession: Boolean(appSessionToken),
      checkAuthenticatorStatus,
      beginAuthenticatorRegistration,
      completeAuthenticatorRegistration,
      loginWithAuthenticator,
      linkPasswordAccountToAuthenticator,
      beginAuthenticatorSetup,
      confirmAuthenticatorSetup,
      disableAuthenticator,
      requestPasswordReset,
      resendVerificationEmail,
      refreshEmailVerificationStatus,
      updateAccountPassword,
      logout,
      createChallenge,
      acceptChallenge,
      rejectChallenge,
      cancelChallenge,
      submitEvidence,
      confirmMutualChallengeWinner,
      evaluateChallengeWithAiAgent,
      finalizeChallengeAiProposal,
      resolveChallenge,
      connectPrivateWallet,
      disconnectPrivateWallet,
      switchCeloChain,
      verifyPrivateWalletOwnership,
      verifyCeloDeposit,
      requestWithdrawal,
      sendInternalTransfer,
      agents,
      verificationLogs,
      agentsLoading,
      selfProtocolStatus,
      refreshAgents,
      registerAiAgent,
      toggleAiAgent,
      startConversationWith,
      sendChatMessage,
      shareToUserChat,
      markConversationRead,
      reportMessage,
      toggleBlockUser,
      toggleFollowUser,
      markets,
      selectedMarketId,
      setSelectedMarketId,
      openMarketDetail,
      marketTrades,
      marketComments,
      marketDisputes,
      marketAuditLogs,
      crowdCallPredictions,
      predictionGroups,
      approvedSources,
      commentReports,
      userStatsByUid,
      celoWalletBalances,
      userPositions,
      pmAmmMarketCount,
      pmAmmSyncLoading,
      pmAmmRpcError,
      refreshOnChainMarkets,
      refreshWalletBalances,
      refreshCrowdCallState,
      submitCrowdCallPrediction,
      updateCrowdCallStance,
      createPredictionGroup,
      joinPredictionGroup,
      createPredictionMarket,
      tradePredictionMarket,
      redeemPredictionMarket,
      resolvePredictionMarket,
      submitMarketDispute,
      reviewMarketDispute,
      addMarketComment,
      reportMarketComment,
      updateUserProfile,
      requestAccountDeletion,
      redeemReward,
      adminToggleUserSuspension,
      adminUpdateAppFeeBps,
      adminAddSportsFixture,
      adminAddMoviePrediction,
      adminSettleMoviePrediction,
      adminModerateComment,
      adminUpdateMarketSchedule,
      adminToggleApprovedSource,
      adminAddApprovedSource,
    }),
    [
      authMode,
      authReady,
      firebaseUser,
      gmailAccessToken,
      gmailAuthError,
      appSessionToken,
      authenticatorEnabled,
      currentUser,
      wallet,
      ledger,
      challenges,
      users,
      categories,
      conversations,
      messages,
      referrals,
      redemptions,
      sportsFixtures,
      moviePredictions,
      locationPrompts,
      todPrompts,
      auditLogs,
      notifications,
      toasts,
      celoNetworkInfo,
      runtimeConfig,
      simulatedWallet,
      isSimulatedMode,
      sportsFixturesNotice,
      appFeeBps,
      treasuryBalanceMicroCelo,
      activeTab,
      sharedChallengeId,
      veriBotOpen,
      veriBotContextChallenge,
      agents,
      verificationLogs,
      agentsLoading,
      selfProtocolStatus,
      markets,
      selectedMarketId,
      marketTrades,
      marketComments,
      marketDisputes,
      marketAuditLogs,
      crowdCallPredictions,
      predictionGroups,
      approvedSources,
      commentReports,
      userStatsByUid,
      celoWalletBalances,
      userPositions,
      pmAmmMarketCount,
      pmAmmSyncLoading,
      pmAmmRpcError,
    ]
  );

  return <VeriFiContext.Provider value={value}>{children}</VeriFiContext.Provider>;
}

export function useVeriFi() {
  const ctx = useContext(VeriFiContext);
  if (!ctx) throw new Error('useVeriFi must be used inside VeriFiProvider');
  return ctx;
}
