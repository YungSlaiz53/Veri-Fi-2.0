import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateReferralPoints,
  calculateWithdrawalBreakdown,
  canAcceptChallenge,
  canCancelChallenge,
  canRejectChallenge,
  canTransitionChallengeStatus,
  celoToMicroCelo,
  computeChallengePoolMicroCelo,
  DEFAULT_APP_FEE_BPS,
  isCategoryPlayable,
  MAX_APP_FEE_BPS,
  microCeloToCelo,
  microCeloToWei,
  NO_DEADLINE_SENTINEL_ISO,
  validateChallengeCreation,
  validateInternalTransfer,
} from './escrowLogic';

describe('Veri-Fi Escrow & Ledger Math (Celo microCELO)', () => {
  it('calculates exact 2% App Fee on withdrawals using integer microCELO arithmetic', () => {
    const res = calculateWithdrawalBreakdown(1.5, DEFAULT_APP_FEE_BPS);
    assert.equal(res.grossMicroCelo, 1_500_000);
    assert.equal(res.appFeeBps, 200);
    assert.equal(res.appFeePercent, 2);
    assert.equal(res.appFeeMicroCelo, 30_000);
    assert.equal(res.netMicroCelo, 1_470_000);
    assert.equal(res.netCelo, 1.47);
    assert.equal(microCeloToWei(res.netMicroCelo), 1_470_000_000_000_000_000n);
  });

  it('rejects negative, zero, or out-of-range fee bps withdrawals', () => {
    assert.throws(() => calculateWithdrawalBreakdown(0));
    assert.throws(() => calculateWithdrawalBreakdown(-2));
    assert.throws(() => calculateWithdrawalBreakdown(1, MAX_APP_FEE_BPS + 1));
  });

  it('enforces Casino and Poker disabled guardrails', () => {
    assert.equal(isCategoryPlayable('casino'), false);
    assert.equal(isCategoryPlayable('poker'), false);
    assert.equal(isCategoryPlayable('sports'), true);
    assert.equal(isCategoryPlayable('coding'), true);

    const res = validateChallengeCreation({
      category: 'poker',
      title: 'Friday Poker',
      description: 'Holdem game',
      rules: 'Best hand wins',
      stakeCelo: 1,
      availableMicroCelo: celoToMicroCelo(5),
      expiresAtIso: new Date(Date.now() + 3600_000).toISOString(),
    });
    assert.equal(res.ok, false);
  });

  it('prevents insufficient balance challenges and enforces future deadline or no-deadline', () => {
    const lowBal = validateChallengeCreation({
      category: 'sports',
      title: 'Weekend Derby',
      description: 'Winner takes all',
      rules: 'Official full-time score counts.',
      stakeCelo: 3,
      availableMicroCelo: celoToMicroCelo(2),
      expiresAtIso: new Date(Date.now() + 3600_000).toISOString(),
    });
    assert.equal(lowBal.ok, false);

    const pastDeadline = validateChallengeCreation({
      category: 'coding',
      title: 'Binary Tree Golf',
      description: 'Fastest clean TypeScript pass',
      rules: 'All unit tests green under 10 mins.',
      stakeCelo: 1,
      availableMicroCelo: celoToMicroCelo(5),
      expiresAtIso: new Date(Date.now() - 10_000).toISOString(),
    });
    assert.equal(pastDeadline.ok, false);

    const noDeadline = validateChallengeCreation({
      category: 'fitness',
      title: '100 Pushup Streak',
      description: 'Daily challenge between friends',
      rules: 'Submit verified workout log.',
      stakeCelo: 0.5,
      availableMicroCelo: celoToMicroCelo(5),
      hasDeadline: false,
    });
    assert.equal(noDeadline.ok, true);
    if (noDeadline.ok) {
      assert.equal(noDeadline.hasDeadline, false);
      assert.equal(noDeadline.expiresAtIso, NO_DEADLINE_SENTINEL_ISO);
    }
  });

  it('prevents self-acceptance, wrong invitee, duplicate accept, and post-accept cancellation', () => {
    const baseChallenge = {
      status: 'Open' as const,
      creatorId: 'user_a',
      opponentId: undefined,
      invitedUid: undefined,
      stakeMicroCelo: celoToMicroCelo(1),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    };

    const selfAttempt = canAcceptChallenge(baseChallenge, 'user_a', celoToMicroCelo(5));
    assert.equal(selfAttempt.ok, false);

    const invitedChallenge = {
      ...baseChallenge,
      status: 'Awaiting Acceptance' as const,
      invitedUid: 'user_b',
    };
    assert.equal(canAcceptChallenge(invitedChallenge, 'user_c', celoToMicroCelo(5)).ok, false);
    assert.equal(canAcceptChallenge(invitedChallenge, 'user_b', celoToMicroCelo(5)).ok, true);
    assert.equal(canRejectChallenge(invitedChallenge, 'user_c').ok, false);
    assert.equal(canRejectChallenge(invitedChallenge, 'user_b').ok, true);

    assert.equal(canCancelChallenge(baseChallenge, 'user_b').ok, false);
    assert.equal(canCancelChallenge(baseChallenge, 'user_a').ok, true);
    assert.equal(
      canCancelChallenge({ ...baseChallenge, status: 'Active', opponentId: 'user_b' }, 'user_a').ok,
      false
    );
  });

  it('validates challenge transitions, double pool computation, internal transfers, and referral points', () => {
    assert.equal(canTransitionChallengeStatus('Open', 'Active'), true);
    assert.equal(canTransitionChallengeStatus('Completed', 'Cancelled'), false);
    assert.equal(microCeloToCelo(computeChallengePoolMicroCelo(celoToMicroCelo(1.25))), 2.5);

    const selfTx = validateInternalTransfer('u1', 'u1', 1, celoToMicroCelo(5));
    assert.equal(selfTx.ok, false);

    const validTx = validateInternalTransfer('u1', 'u2', 1.5, celoToMicroCelo(5));
    assert.equal(validTx.ok, true);

    assert.equal(calculateReferralPoints('registered', 'u1', 'u1', false).ok, false);
    assert.equal(calculateReferralPoints('verified', 'u1', 'u2', true).ok, false);
    const refOk = calculateReferralPoints('first_challenge', 'u1', 'u2', false);
    assert.equal(refOk.ok, true);
    if (refOk.ok) assert.equal(refOk.points, 250);
  });
});
