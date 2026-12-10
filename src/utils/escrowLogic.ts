import type {
  ActiveCategoryId,
  CategoryId,
  Challenge,
  ChallengeStatus,
} from '../types/verifi';

export const MICRO_CELO_PER_CELO = 1_000_000;
export const WEI_PER_MICRO_CELO = 1_000_000_000_000n; // 10^12
export const DEFAULT_APP_FEE_BPS = 200; // 2.00%
export const MAX_APP_FEE_BPS = 500; // 5.00% hard cap

export const DISABLED_CATEGORIES: ReadonlySet<CategoryId> = new Set(['casino', 'poker']);

export interface WithdrawalBreakdown {
  grossCelo: number;
  grossMicroCelo: number;
  appFeeBps: number;
  appFeePercent: number;
  appFeeMicroCelo: number;
  appFeeCelo: number;
  netMicroCelo: number;
  netCelo: number;
}

export function celoToMicroCelo(celo: number): number {
  if (!Number.isFinite(celo) || celo < 0) {
    throw new Error('CELO amount must be a finite non-negative number.');
  }
  return Math.round(celo * MICRO_CELO_PER_CELO);
}

export function microCeloToCelo(microCelo: number): number {
  if (!Number.isFinite(microCelo)) {
    return 0;
  }
  return microCelo / MICRO_CELO_PER_CELO;
}

export function microCeloToWei(microCelo: number): bigint {
  if (!Number.isFinite(microCelo) || microCelo < 0) {
    throw new Error('microCELO amount must be non-negative.');
  }
  return BigInt(Math.round(microCelo)) * WEI_PER_MICRO_CELO;
}

export function weiToCelo(wei: bigint | string): number {
  const b = typeof wei === 'string' ? BigInt(wei || '0') : wei;
  const micro = Number(b / WEI_PER_MICRO_CELO);
  return micro / MICRO_CELO_PER_CELO;
}

export function formatCelo(microCelo: number, decimals = 4): string {
  return microCeloToCelo(microCelo).toFixed(decimals);
}

const CATEGORY_LABELS: Record<CategoryId, string> = {
  sports: 'Sports Predictions',
  location: 'Location Challenges',
  truth_or_dare: 'Truth or Dare',
  movie_predictions: 'Movie Predictions',
  chess_games: 'Chess & Games',
  coding: 'Coding Competitions',
  skill: 'Skill Competitions',
  fitness: 'Fitness Goals',
  general_knowledge: 'General Knowledge',
  other: 'Custom Challenges',
  casino: 'Casino',
  poker: 'Poker',
};

const CATEGORY_TO_CONTRACT_ID: Record<ActiveCategoryId, number> = {
  sports: 0,
  location: 1,
  truth_or_dare: 2,
  movie_predictions: 3,
  chess_games: 4,
  coding: 5,
  skill: 6,
  fitness: 7,
  general_knowledge: 8,
  other: 9,
};

export function getContractCategoryId(category: ActiveCategoryId): number {
  return CATEGORY_TO_CONTRACT_ID[category] ?? 9;
}

export function formatCategoryLabel(categoryId: CategoryId | string): string {
  if (categoryId in CATEGORY_LABELS) {
    return CATEGORY_LABELS[categoryId as CategoryId];
  }
  return categoryId.replace(/_/g, ' ');
}

export function formatSnakeLabel(value: string): string {
  return value.replace(/_/g, ' ');
}

/**
 * Calculates the exact App Fee and net withdrawal amount using integer microCELO arithmetic.
 * Separate from Celo EVM network gas fees.
 */
export function calculateWithdrawalBreakdown(
  grossCelo: number,
  appFeeBps = DEFAULT_APP_FEE_BPS
): WithdrawalBreakdown {
  if (!Number.isFinite(grossCelo) || grossCelo <= 0) {
    throw new Error('Withdrawal amount must be greater than zero.');
  }
  if (!Number.isInteger(appFeeBps) || appFeeBps < 0 || appFeeBps > MAX_APP_FEE_BPS) {
    throw new Error(`App Fee must be between 0 and ${MAX_APP_FEE_BPS} bps.`);
  }

  const grossMicroCelo = celoToMicroCelo(grossCelo);
  if (grossMicroCelo <= 0) {
    throw new Error('Withdrawal amount is too small.');
  }

  const appFeeMicroCelo = Math.floor((grossMicroCelo * appFeeBps) / 10_000);
  const netMicroCelo = grossMicroCelo - appFeeMicroCelo;

  return {
    grossCelo: microCeloToCelo(grossMicroCelo),
    grossMicroCelo,
    appFeeBps,
    appFeePercent: appFeeBps / 100,
    appFeeMicroCelo,
    appFeeCelo: microCeloToCelo(appFeeMicroCelo),
    netMicroCelo,
    netCelo: microCeloToCelo(netMicroCelo),
  };
}

export function isCategoryPlayable(
  categoryId: CategoryId,
  availabilityMap?: Partial<Record<CategoryId, boolean>>
): boolean {
  if (DISABLED_CATEGORIES.has(categoryId)) {
    return false;
  }
  if (availabilityMap && categoryId in availabilityMap) {
    return Boolean(availabilityMap[categoryId]);
  }
  return true;
}

export const NO_DEADLINE_SENTINEL_ISO = '2099-01-01T00:00:00.000Z';

export interface ChallengeValidationInput {
  category: CategoryId;
  title: string;
  description: string;
  rules: string;
  stakeCelo: number;
  availableMicroCelo: number;
  expiresAtIso?: string;
  hasDeadline?: boolean;
  invitedUid?: string;
  creatorUid?: string;
  nowMs?: number;
}

export function validateChallengeCreation(
  input: ChallengeValidationInput
):
  | {
      ok: true;
      stakeMicroCelo: number;
      category: ActiveCategoryId;
      expiresAtIso: string;
      hasDeadline: boolean;
    }
  | { ok: false; error: string } {
  if (!isCategoryPlayable(input.category)) {
    return {
      ok: false,
      error: `${input.category === 'casino' ? 'Casino' : 'Poker'} is currently Coming Soon and disabled.`,
    };
  }
  const title = input.title.trim();
  if (title.length < 3 || title.length > 140) {
    return { ok: false, error: 'Title must be between 3 and 140 characters.' };
  }
  const description = input.description.trim();
  if (description.length < 5 || description.length > 1200) {
    return { ok: false, error: 'Description must be between 5 and 1200 characters.' };
  }
  const rules = input.rules.trim();
  if (rules.length < 3 || rules.length > 1200) {
    return { ok: false, error: 'Rules must be between 3 and 1200 characters.' };
  }
  if (input.invitedUid && input.creatorUid && input.invitedUid === input.creatorUid) {
    return { ok: false, error: 'You cannot invite yourself to a head-to-head challenge.' };
  }
  if (!Number.isFinite(input.stakeCelo) || input.stakeCelo <= 0 || input.stakeCelo > 1000) {
    return { ok: false, error: 'Stake must be greater than 0 and at most 1000 CELO.' };
  }
  const stakeMicroCelo = celoToMicroCelo(input.stakeCelo);
  if (stakeMicroCelo > input.availableMicroCelo) {
    return { ok: false, error: 'Insufficient Available App Wallet balance for this stake.' };
  }

  const hasDeadline = input.hasDeadline !== false;
  if (!hasDeadline) {
    return {
      ok: true,
      stakeMicroCelo,
      category: input.category as ActiveCategoryId,
      expiresAtIso: NO_DEADLINE_SENTINEL_ISO,
      hasDeadline: false,
    };
  }

  const expiresMs = Date.parse(input.expiresAtIso || '');
  const nowMs = input.nowMs ?? Date.now();
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs + 60_000) {
    return {
      ok: false,
      error: 'Deadline must be at least 1 minute in the future (or toggle No fixed deadline).',
    };
  }

  return {
    ok: true,
    stakeMicroCelo,
    category: input.category as ActiveCategoryId,
    expiresAtIso: new Date(expiresMs).toISOString(),
    hasDeadline: true,
  };
}

export function canAcceptChallenge(
  challenge: Pick<
    Challenge,
    'status' | 'creatorId' | 'opponentId' | 'invitedUid' | 'stakeMicroCelo' | 'expiresAt' | 'hasDeadline'
  >,
  acceptorUid: string,
  availableMicroCelo: number,
  nowMs = Date.now()
): { ok: true } | { ok: false; error: string } {
  if (challenge.status !== 'Open' && challenge.status !== 'Awaiting Acceptance') {
    return { ok: false, error: 'Challenge is no longer open for acceptance.' };
  }
  if (challenge.opponentId) {
    return { ok: false, error: 'Another participant has already accepted this challenge.' };
  }
  if (challenge.creatorId === acceptorUid) {
    return { ok: false, error: 'You cannot accept your own challenge.' };
  }
  if (challenge.invitedUid && challenge.invitedUid !== acceptorUid) {
    return { ok: false, error: 'This direct challenge invite is reserved for the invited participant.' };
  }
  if (challenge.hasDeadline !== false && Date.parse(challenge.expiresAt) <= nowMs) {
    return { ok: false, error: 'This challenge has expired.' };
  }
  if (availableMicroCelo < challenge.stakeMicroCelo) {
    return { ok: false, error: 'Insufficient Available App Wallet balance to match the stake.' };
  }
  return { ok: true };
}

export function canRejectChallenge(
  challenge: Pick<Challenge, 'status' | 'creatorId' | 'opponentId' | 'invitedUid'>,
  requesterUid: string
): { ok: true } | { ok: false; error: string } {
  if (challenge.status !== 'Awaiting Acceptance') {
    return { ok: false, error: 'Only direct challenges awaiting your acceptance can be declined.' };
  }
  if (challenge.opponentId) {
    return { ok: false, error: 'Challenge has already been accepted.' };
  }
  if (challenge.creatorId === requesterUid) {
    return { ok: false, error: 'Creators should cancel rather than decline their own challenge.' };
  }
  if (challenge.invitedUid && challenge.invitedUid !== requesterUid) {
    return { ok: false, error: 'Only the invited participant can decline this challenge.' };
  }
  return { ok: true };
}

export function canCancelChallenge(
  challenge: Pick<Challenge, 'status' | 'creatorId' | 'opponentId'>,
  requesterUid: string
): { ok: true } | { ok: false; error: string } {
  if (challenge.creatorId !== requesterUid) {
    return { ok: false, error: 'Only the challenge creator can cancel an open challenge.' };
  }
  if (challenge.opponentId) {
    return { ok: false, error: 'Cannot cancel after an opponent has matched the stake.' };
  }
  if (challenge.status !== 'Open' && challenge.status !== 'Awaiting Acceptance') {
    return { ok: false, error: 'Only Open or Awaiting Acceptance challenges can be cancelled.' };
  }
  return { ok: true };
}

const VALID_TRANSITIONS: Record<ChallengeStatus, ReadonlySet<ChallengeStatus>> = {
  Open: new Set(['Awaiting Acceptance', 'Pending Deposit', 'Active', 'Cancelled', 'Refunded']),
  'Awaiting Acceptance': new Set(['Pending Deposit', 'Active', 'Cancelled', 'Refunded']),
  'Pending Deposit': new Set(['Active', 'Cancelled', 'Refunded']),
  Active: new Set(['Awaiting Evidence', 'ProposalPending', 'Under Review', 'Disputed', 'Completed', 'Refunded']),
  'Awaiting Evidence': new Set(['ProposalPending', 'Under Review', 'Disputed', 'Completed', 'Refunded']),
  ProposalPending: new Set(['Under Review', 'Disputed', 'Completed', 'Refunded']),
  'Under Review': new Set(['Disputed', 'Completed', 'Won', 'Lost', 'Refunded']),
  Disputed: new Set(['Under Review', 'Completed', 'Refunded']),
  Completed: new Set(),
  Won: new Set(),
  Lost: new Set(),
  Cancelled: new Set(),
  Refunded: new Set(),
};

export function canTransitionChallengeStatus(from: ChallengeStatus, to: ChallengeStatus): boolean {
  return VALID_TRANSITIONS[from]?.has(to) ?? false;
}

export function computeChallengePoolMicroCelo(stakeMicroCelo: number): number {
  if (!Number.isInteger(stakeMicroCelo) || stakeMicroCelo <= 0) {
    throw new Error('Stake microCELO must be a positive integer.');
  }
  return stakeMicroCelo * 2;
}

export function validateInternalTransfer(
  senderUid: string,
  recipientUid: string,
  amountCelo: number,
  availableMicroCelo: number
): { ok: true; amountMicroCelo: number } | { ok: false; error: string } {
  if (!recipientUid || senderUid === recipientUid) {
    return { ok: false, error: 'Select a valid recipient different from your own account.' };
  }
  if (!Number.isFinite(amountCelo) || amountCelo <= 0) {
    return { ok: false, error: 'Transfer amount must be greater than 0 CELO.' };
  }
  const amountMicroCelo = celoToMicroCelo(amountCelo);
  if (amountMicroCelo <= 0) {
    return { ok: false, error: 'Transfer amount is too small.' };
  }
  if (amountMicroCelo > availableMicroCelo) {
    return { ok: false, error: 'Insufficient Available App Wallet balance.' };
  }
  return { ok: true, amountMicroCelo };
}

export function calculateReferralPoints(
  milestone: 'registered' | 'verified' | 'first_challenge',
  referrerUid: string,
  referredUid: string,
  alreadyClaimed: boolean
): { ok: true; points: number } | { ok: false; error: string } {
  if (!referrerUid || !referredUid || referrerUid === referredUid) {
    return { ok: false, error: 'Self-referrals are not permitted.' };
  }
  if (alreadyClaimed) {
    return { ok: false, error: 'Referral milestone reward already claimed.' };
  }
  const pointsByMilestone = {
    registered: 50,
    verified: 100,
    first_challenge: 250,
  } as const;
  return { ok: true, points: pointsByMilestone[milestone] };
}
