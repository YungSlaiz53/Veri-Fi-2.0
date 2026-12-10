import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { network } from 'hardhat';
import { keccak256, parseEther, stringToBytes } from 'viem';

async function deployVeriFiSuite() {
  const connection = await network.connect();
  const { viem, networkHelpers } = connection;
  const walletClients = await viem.getWalletClients();
  const [owner, treasury, alice, bob, carol, verifier, agentOwner, agentWallet] = walletClients;
  const publicClient = await viem.getPublicClient();

  const agentRegistry = await viem.deployContract('VeriFiAgentRegistry', [owner.account.address]);
  const escrow = await viem.deployContract('VeriFiEscrow', [
    owner.account.address,
    treasury.account.address,
  ]);
  const manager = await viem.deployContract('VeriFiChallengeManager', [
    owner.account.address,
    escrow.address,
    agentRegistry.address,
  ]);
  const predictionMarket = await viem.deployContract('VeriFiPredictionMarket', [
    owner.account.address,
    treasury.account.address,
  ]);

  await escrow.write.bindChallengeManager([manager.address], { account: owner.account });
  await agentRegistry.write.setChallengeManager([manager.address], { account: owner.account });
  await manager.write.setVerifier([verifier.account.address, true], { account: owner.account });

  return {
    viem,
    networkHelpers,
    publicClient,
    owner,
    treasury,
    alice,
    bob,
    carol,
    verifier,
    agentOwner,
    agentWallet,
    agentRegistry,
    escrow,
    manager,
    predictionMarket,
  };
}

describe('VERI-FI — Celo Smart Contracts', () => {
  it('locks stakes on challenge create & accept, computes exact 2% fee & payout on mutual win, and protects locked funds', async () => {
    const { publicClient, owner, treasury, alice, bob, escrow, manager } = await deployVeriFiSuite();
    const key1 = keccak256(stringToBytes('challenge-001'));
    const key2 = keccak256(stringToBytes('challenge-002'));
    const rulesHash = keccak256(stringToBytes('Best of 3 coding duel'));
    const now = await publicClient.getBlock().then((b) => Number(b.timestamp));
    const deadline = BigInt(now + 3600);
    const stake = parseEther('2');

    // Alice creates challenge #1
    await manager.write.createChallenge(
      [key1, bob.account.address, 5, 'coding', 'TypeScript Speedrun', rulesHash, deadline, 0],
      { account: alice.account, value: stake }
    );
    assert.equal(await escrow.read.totalLockedEscrowWei(), stake);

    // Alice also opens challenge #2 so we verify withdrawTreasuryFees cannot touch active locked escrow
    await manager.write.createChallenge(
      [key2, '0x0000000000000000000000000000000000000000', 0, 'sports', '10k Run', rulesHash, deadline, 0],
      { account: alice.account, value: parseEther('5') }
    );
    assert.equal(await escrow.read.totalLockedEscrowWei(), parseEther('7'));

    // Bob accepts challenge #1 with matching 2 CELO stake
    await manager.write.acceptChallenge([key1], { account: bob.account, value: stake });
    assert.equal(await escrow.read.totalLockedEscrowWei(), parseEther('9'));

    // Submit evidence
    await manager.write.submitEvidence([key1, 'ipfs://evidence-alice', keccak256(stringToBytes('proof-1'))], {
      account: alice.account,
    });

    const bobBalBefore = await publicClient.getBalance({ address: bob.account.address });

    // Alice picks Bob -> still Active until Bob also confirms
    await manager.write.confirmMutualWinner([key1, bob.account.address], { account: alice.account });
    const midState = await manager.read.getChallenge([key1]);
    assert.equal(midState.status, 1); // Active

    // Bob confirms Bob -> settles immediately (pool = 4 CELO, 2% fee = 0.08 CELO, payout = 3.92 CELO)
    const txHash = await manager.write.confirmMutualWinner([key1, bob.account.address], {
      account: bob.account,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    const gasCost = receipt.gasUsed * receipt.effectiveGasPrice;
    const bobBalAfter = await publicClient.getBalance({ address: bob.account.address });

    const expectedPayout = parseEther('3.92');
    const expectedFee = parseEther('0.08');
    assert.equal(bobBalAfter - bobBalBefore + gasCost, expectedPayout);
    assert.equal(await escrow.read.accruedTreasuryFeesWei(), expectedFee);
    assert.equal(await escrow.read.totalLockedEscrowWei(), parseEther('5'));

    // Treasury fee withdrawal only moves 0.08 CELO; 5 CELO of challenge #2 remains safely locked
    const treasuryBefore = await publicClient.getBalance({ address: treasury.account.address });
    await escrow.write.withdrawTreasuryFees({ account: owner.account });
    const treasuryAfter = await publicClient.getBalance({ address: treasury.account.address });
    assert.equal(treasuryAfter - treasuryBefore, expectedFee);
    assert.equal(await escrow.read.accruedTreasuryFeesWei(), 0n);
    assert.equal(await publicClient.getBalance({ address: escrow.address }), parseEther('5'));

    // Duplicate settlement must revert
    await assert.rejects(
      manager.write.confirmMutualWinner([key1, alice.account.address], { account: alice.account })
    );
  });

  it('rejects blocked categories (casino/poker), self-acceptance, wrong stake, unauthorized cancel/resolve, and re-binding manager', async () => {
    const { publicClient, owner, alice, bob, carol, escrow, manager } = await deployVeriFiSuite();
    const now = await publicClient.getBlock().then((b) => Number(b.timestamp));
    const deadline = BigInt(now + 3600);
    const rulesHash = keccak256(stringToBytes('rules'));

    // Re-binding escrow manager must revert even from owner
    await assert.rejects(
      escrow.write.bindChallengeManager([carol.account.address], { account: owner.account })
    );

    // Direct call to escrow from non-manager must revert
    await assert.rejects(
      escrow.write.settleWinner([keccak256(stringToBytes('fake')), alice.account.address, 200], {
        account: owner.account,
      })
    );

    // Casino and Poker strictly blocked
    await assert.rejects(
      manager.write.createChallenge(
        [keccak256(stringToBytes('c-casino')), bob.account.address, 0, 'Casino Night', 'Poker Show', rulesHash, deadline, 0],
        { account: alice.account, value: parseEther('1') }
      )
    );
    await assert.rejects(
      manager.write.createChallenge(
        [keccak256(stringToBytes('c-poker')), bob.account.address, 0, 'poker', 'Texas Holdem', rulesHash, deadline, 0],
        { account: alice.account, value: parseEther('1') }
      )
    );

    // Zero stake rejected
    await assert.rejects(
      manager.write.createChallenge(
        [keccak256(stringToBytes('c-zero')), bob.account.address, 0, 'sports', 'Zero Stake', rulesHash, deadline, 0],
        { account: alice.account, value: 0n }
      )
    );

    const openKey = keccak256(stringToBytes('c-open'));
    await manager.write.createChallenge(
      [openKey, bob.account.address, 4, 'chess_games', 'Chess Blitz', rulesHash, deadline, 0],
      { account: alice.account, value: parseEther('1') }
    );

    // Creator self-accept rejected
    await assert.rejects(
      manager.write.acceptChallenge([openKey], { account: alice.account, value: parseEther('1') })
    );

    // Non-invited user rejected
    await assert.rejects(
      manager.write.acceptChallenge([openKey], { account: carol.account, value: parseEther('1') })
    );

    // Wrong stake rejected
    await assert.rejects(
      manager.write.acceptChallenge([openKey], { account: bob.account, value: parseEther('0.5') })
    );

    // Bob accepts -> double accept rejected, cancel after accept rejected, unauthorized resolve rejected
    await manager.write.acceptChallenge([openKey], { account: bob.account, value: parseEther('1') });
    await assert.rejects(
      manager.write.acceptChallenge([openKey], { account: carol.account, value: parseEther('1') })
    );
    await assert.rejects(
      manager.write.cancelOpenChallenge([openKey], { account: alice.account })
    );
    await assert.rejects(
      manager.write.resolveByVerifier([openKey, alice.account.address, 'ipfs://unauth'], {
        account: carol.account,
      })
    );
  });

  it('handles open cancellations, disputes, verifier resolution, and expired refunds', async () => {
    const { publicClient, networkHelpers, alice, bob, verifier, escrow, manager } =
      await deployVeriFiSuite();
    const now = await publicClient.getBlock().then((b) => Number(b.timestamp));
    const rulesHash = keccak256(stringToBytes('rules'));

    // 1. Open cancellation
    const cancelKey = keccak256(stringToBytes('c-cancel'));
    await manager.write.createChallenge(
      [cancelKey, '0x0000000000000000000000000000000000000000', 6, 'fitness', 'Plank Hold', rulesHash, BigInt(now + 1800), 0],
      { account: alice.account, value: parseEther('1.5') }
    );
    await manager.write.cancelOpenChallenge([cancelKey], { account: alice.account });
    const cancelled = await manager.read.getChallenge([cancelKey]);
    assert.equal(cancelled.status, 5); // Cancelled
    assert.equal(await escrow.read.totalLockedEscrowWei(), 0n);

    // 2. Dispute + Authorized verifier resolution
    const disputeKey = keccak256(stringToBytes('c-dispute'));
    await manager.write.createChallenge(
      [disputeKey, bob.account.address, 0, 'sports', 'Penalty Shootout', rulesHash, BigInt(now + 3600), 1],
      { account: alice.account, value: parseEther('1') }
    );
    await manager.write.acceptChallenge([disputeKey], { account: bob.account, value: parseEther('1') });
    await manager.write.raiseDispute([disputeKey, 'ipfs://dispute-video'], { account: bob.account });
    assert.equal((await manager.read.getChallenge([disputeKey])).status, 2); // Disputed

    await manager.write.resolveByVerifier([disputeKey, alice.account.address, 'ipfs://official-score'], {
      account: verifier.account,
    });
    const resolved = await manager.read.getChallenge([disputeKey]);
    assert.equal(resolved.status, 4); // Resolved
    assert.equal(resolved.winner.toLowerCase(), alice.account.address.toLowerCase());

    // 3. Expired open challenge refund
    const expiredKey = keccak256(stringToBytes('c-expired'));
    await manager.write.createChallenge(
      [expiredKey, '0x0000000000000000000000000000000000000000', 7, 'general_knowledge', 'Trivia', rulesHash, BigInt(now + 100), 0],
      { account: alice.account, value: parseEther('1') }
    );
    await assert.rejects(manager.write.claimExpiredRefund([expiredKey], { account: alice.account }));
    await networkHelpers.time.increase(120);
    await manager.write.claimExpiredRefund([expiredKey], { account: alice.account });
    assert.equal((await manager.read.getChallenge([expiredKey])).status, 6); // Refunded
  });

  it('registers ERC-8004 AI agents, enforces Self/verifier permissions, respects proposal dispute window, and tracks reputation', async () => {
    const {
      publicClient,
      networkHelpers,
      owner,
      alice,
      bob,
      carol,
      agentOwner,
      agentWallet,
      agentRegistry,
      manager,
    } = await deployVeriFiSuite();

    const categoryMask = (1 << 5) | (1 << 0); // coding (5) + sports (0)
    await agentRegistry.write.registerAgent(
      [
        'https://verifi.celo/agents/code-judge.json',
        agentWallet.account.address,
        'self-agent-001',
        keccak256(stringToBytes('self-attestation')),
        categoryMask,
        parseEther('5'),
        parseEther('25'),
      ],
      { account: agentOwner.account }
    );

    const agentId = await agentRegistry.read.getAgentIdByWallet([agentWallet.account.address]);
    assert.equal(agentId, 1n);

    // Link Self Protocol verification and authorize agent as challenge verifier
    await agentRegistry.write.setSelfProtocolVerification(
      [agentId, 'self-agent-001', keccak256(stringToBytes('self-proof-verified')), true],
      { account: owner.account }
    );
    await agentRegistry.write.setAgentVerifierAuthorization([agentId, true], {
      account: owner.account,
    });

    assert.equal(await agentRegistry.read.isAuthorizedVerifier([agentWallet.account.address, 5]), true);
    assert.equal(await agentRegistry.read.isAuthorizedVerifier([agentWallet.account.address, 4]), false);

    // Create a coding challenge in AiAgentOracle mode (2)
    const now = await publicClient.getBlock().then((b) => Number(b.timestamp));
    const aiKey = keccak256(stringToBytes('c-ai-oracle'));
    await manager.write.createChallenge(
      [aiKey, bob.account.address, 5, 'coding', 'Rust Parser Challenge', keccak256(stringToBytes('tests')), BigInt(now + 7200), 2],
      { account: alice.account, value: parseEther('1') }
    );
    await manager.write.acceptChallenge([aiKey], { account: bob.account, value: parseEther('1') });

    // Unauthorized wallet (carol) cannot propose AI verdict
    await assert.rejects(
      manager.write.proposeAiVerification([aiKey, alice.account.address, 'ipfs://bad'], {
        account: carol.account,
      })
    );

    // Authorized AI agent proposes Alice -> cannot finalize until dispute window passes
    await manager.write.proposeAiVerification([aiKey, alice.account.address, 'ipfs://agent-verdict'], {
      account: agentWallet.account,
    });
    await assert.rejects(manager.write.finalizeAiProposal([aiKey], { account: alice.account }));

    // Fast-forward past 1-hour dispute window -> finalizes cleanly & updates agent metrics
    await networkHelpers.time.increase(3605);
    await manager.write.finalizeAiProposal([aiKey], { account: alice.account });

    const finalChallenge = await manager.read.getChallenge([aiKey]);
    assert.equal(finalChallenge.status, 4); // Resolved
    assert.equal(finalChallenge.winner.toLowerCase(), alice.account.address.toLowerCase());

    const meta = await agentRegistry.read.getAgent([agentId]);
    assert.equal(meta.tasksCompleted, 1n);
    assert.equal(meta.verificationsSubmitted, 1n);
    assert.equal(meta.verificationsAccepted, 1n);

    // ERC-8004 feedback: self-review blocked, client feedback allowed & aggregated
    await assert.rejects(
      agentRegistry.write.giveFeedback([agentId, 95n, 0, 'coding', 'accuracy', '', keccak256(stringToBytes('r'))], {
        account: agentWallet.account,
      })
    );
    await agentRegistry.write.giveFeedback(
      [agentId, 96n, 0, 'coding', 'accuracy', 'ipfs://fb1', keccak256(stringToBytes('fb1'))],
      { account: alice.account }
    );
    const summary = await agentRegistry.read.getSummary([agentId, 'coding', '']);
    assert.equal(summary[0], 1n);
    assert.equal(summary[1], 96n);
  });

  it('blocks reentrancy attacks on Escrow and PredictionMarket and verifies prediction market settlement', async () => {
    const { viem, publicClient, networkHelpers, alice, bob, manager, predictionMarket } =
      await deployVeriFiSuite();

    const attacker = await viem.deployContract('ReentrancyAttacker', [
      manager.address,
      predictionMarket.address,
    ]);

    const now = await publicClient.getBlock().then((b) => Number(b.timestamp));
    const cancelKey = keccak256(stringToBytes('c-reenter-cancel'));
    await attacker.write.createSelfChallenge([cancelKey, BigInt(now + 1000)], {
      account: bob.account,
      value: parseEther('1'),
    });
    await attacker.write.armCancelAttack([cancelKey], { account: bob.account });
    assert.equal(await attacker.read.attemptedReentry(), true);
    assert.equal(await attacker.read.reentrySucceeded(), false);

    // Prediction market flow + reentrancy defense
    const closeAt = BigInt(now + 600);
    await assert.rejects(
      predictionMarket.write.createMarket(['Invalid Casino', 'casino', closeAt, 100, 50], {
        account: alice.account,
        value: parseEther('2'),
      })
    );

    await predictionMarket.write.createMarket(
      ['Will Celo TVL grow this quarter?', 'crypto', closeAt, 100, 50],
      { account: alice.account, value: parseEther('2') }
    );
    await attacker.write.buyMarketYes([1n], { account: bob.account, value: parseEther('1') });

    // Non-authority resolve & pre-close resolve must fail
    await assert.rejects(
      predictionMarket.write.resolveMarket([1n, true, 'ipfs://early'], { account: alice.account })
    );
    await networkHelpers.time.increase(650);
    await assert.rejects(
      predictionMarket.write.resolveMarket([1n, true, 'ipfs://unauth'], { account: bob.account })
    );

    await predictionMarket.write.resolveMarket([1n, true, 'ipfs://verified-tvl'], {
      account: alice.account,
    });
    await attacker.write.armMarketRedeemAttack([1n], { account: bob.account });
    assert.equal(await attacker.read.attemptedReentry(), true);
    assert.equal(await attacker.read.reentrySucceeded(), false);

    // Duplicate redeem reverts
    await assert.rejects(attacker.write.armMarketRedeemAttack([1n], { account: bob.account }));
  });
});
