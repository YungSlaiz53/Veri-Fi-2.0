// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "../VeriFiChallengeManager.sol";
import "../VeriFiPredictionMarket.sol";

/**
 * @title ReentrancyAttacker
 * @notice Security test harness verifying ReentrancyGuard & checks-effects-interactions on
 *         VeriFiEscrow / VeriFiChallengeManager and VeriFiPredictionMarket.
 */
contract ReentrancyAttacker {
    enum AttackMode {
        None,
        CancelChallenge,
        RedeemMarket
    }

    VeriFiChallengeManager public immutable manager;
    VeriFiPredictionMarket public immutable market;

    AttackMode public mode;
    bytes32 public targetChallengeKey;
    uint256 public targetMarketId;

    bool public attemptedReentry;
    bool public reentrySucceeded;

    constructor(address manager_, address market_) {
        manager = VeriFiChallengeManager(manager_);
        market = VeriFiPredictionMarket(market_);
    }

    function createSelfChallenge(bytes32 challengeKey, uint64 deadline) external payable {
        manager.createChallenge{value: msg.value}(
            challengeKey,
            address(0),
            5,
            "coding",
            "Reentrancy Guard Test",
            keccak256("rules"),
            deadline,
            0
        );
    }

    function armCancelAttack(bytes32 challengeKey) external {
        mode = AttackMode.CancelChallenge;
        targetChallengeKey = challengeKey;
        attemptedReentry = false;
        reentrySucceeded = false;
        manager.cancelOpenChallenge(challengeKey);
        mode = AttackMode.None;
    }

    function buyMarketYes(uint256 marketId) external payable {
        market.buySide{value: msg.value}(marketId, true);
    }

    function armMarketRedeemAttack(uint256 marketId) external {
        mode = AttackMode.RedeemMarket;
        targetMarketId = marketId;
        attemptedReentry = false;
        reentrySucceeded = false;
        market.redeem(marketId);
        mode = AttackMode.None;
    }

    receive() external payable {
        if (mode == AttackMode.CancelChallenge && !attemptedReentry) {
            attemptedReentry = true;
            (bool ok, ) = address(manager).call(
                abi.encodeWithSelector(
                    VeriFiChallengeManager.cancelOpenChallenge.selector,
                    targetChallengeKey
                )
            );
            reentrySucceeded = ok;
        } else if (mode == AttackMode.RedeemMarket && !attemptedReentry) {
            attemptedReentry = true;
            (bool ok, ) = address(market).call(
                abi.encodeWithSelector(VeriFiPredictionMarket.redeem.selector, targetMarketId)
            );
            reentrySucceeded = ok;
        }
    }
}
