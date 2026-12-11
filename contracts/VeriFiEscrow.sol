// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "./interfaces/IVeriFiEscrow.sol";

/**
 * @title VeriFiEscrow
 * @notice Non-custodial native CELO escrow vault isolating active challenge stakes
 *         from accrued protocol fees. Only the bound ChallengeManager can instruct releases.
 */
contract VeriFiEscrow is Ownable, ReentrancyGuard, Pausable, IVeriFiEscrow {
    struct ChallengeEscrow {
        address creator;
        address opponent;
        uint256 creatorStakeWei;
        uint256 opponentStakeWei;
        bool settled;
    }

    uint16 public constant MAX_FEE_BPS = 500; // Hard cap 5.00%

    address public challengeManager;
    address public treasury;
    uint256 public totalLockedEscrowWei;
    uint256 public accruedTreasuryFeesWei;

    mapping(bytes32 => ChallengeEscrow) private _escrows;

    event ChallengeManagerBound(address indexed manager);
    event StakeLocked(bytes32 indexed challengeKey, address indexed participant, uint256 amountWei);
    event ChallengeSettled(
        bytes32 indexed challengeKey,
        address indexed winner,
        uint256 payoutWei,
        uint256 feeWei
    );
    event ParticipantRefunded(
        bytes32 indexed challengeKey,
        address indexed recipient,
        uint256 amountWei
    );
    event TreasuryUpdated(address indexed treasury);
    event TreasuryFeesWithdrawn(address indexed treasury, uint256 amountWei);

    constructor(address initialOwner, address treasury_) Ownable(initialOwner) {
        require(treasury_ != address(0), "Invalid treasury");
        treasury = treasury_;
    }

    modifier onlyManager() {
        require(msg.sender == challengeManager, "Only ChallengeManager");
        _;
    }

    function bindChallengeManager(address manager) external onlyOwner {
        require(challengeManager == address(0), "Manager already bound");
        require(manager != address(0), "Invalid manager");
        challengeManager = manager;
        emit ChallengeManagerBound(manager);
    }

    function setTreasury(address newTreasury) external onlyOwner {
        require(newTreasury != address(0), "Invalid treasury");
        treasury = newTreasury;
        emit TreasuryUpdated(newTreasury);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function lockCreatorStake(bytes32 challengeKey, address creator)
        external
        payable
        override
        onlyManager
        nonReentrant
        whenNotPaused
    {
        require(creator != address(0), "Invalid creator");
        require(msg.value > 0, "Stake must be positive");
        ChallengeEscrow storage e = _escrows[challengeKey];
        require(e.creator == address(0), "Escrow exists");

        e.creator = creator;
        e.creatorStakeWei = msg.value;
        totalLockedEscrowWei += msg.value;

        emit StakeLocked(challengeKey, creator, msg.value);
    }

    function lockOpponentStake(bytes32 challengeKey, address opponent)
        external
        payable
        override
        onlyManager
        nonReentrant
        whenNotPaused
    {
        require(opponent != address(0), "Invalid opponent");
        ChallengeEscrow storage e = _escrows[challengeKey];
        require(e.creator != address(0) && !e.settled, "Invalid escrow state");
        require(e.opponent == address(0), "Opponent already locked");
        require(msg.value == e.creatorStakeWei, "Stake mismatch");

        e.opponent = opponent;
        e.opponentStakeWei = msg.value;
        totalLockedEscrowWei += msg.value;

        emit StakeLocked(challengeKey, opponent, msg.value);
    }

    function settleWinner(bytes32 challengeKey, address winner, uint16 feeBps)
        external
        override
        onlyManager
        nonReentrant
    {
        require(feeBps <= MAX_FEE_BPS, "Fee exceeds cap");
        ChallengeEscrow storage e = _escrows[challengeKey];
        require(!e.settled, "Already settled");
        require(winner == e.creator || winner == e.opponent, "Invalid winner");

        uint256 pool = e.creatorStakeWei + e.opponentStakeWei;
        require(pool > 0, "Empty escrow");

        e.settled = true;
        e.creatorStakeWei = 0;
        e.opponentStakeWei = 0;
        totalLockedEscrowWei -= pool;

        uint256 fee = (pool * feeBps) / 10_000;
        uint256 payout = pool - fee;
        accruedTreasuryFeesWei += fee;

        emit ChallengeSettled(challengeKey, winner, payout, fee);

        (bool sent, ) = payable(winner).call{value: payout}("");
        require(sent, "Winner payout failed");
    }

    function refundParticipant(
        bytes32 challengeKey,
        address recipient,
        uint256 amountWei
    ) external override onlyManager nonReentrant {
        ChallengeEscrow storage e = _escrows[challengeKey];
        require(!e.settled, "Already settled");
        require(amountWei > 0, "Zero refund");

        if (recipient == e.creator && e.creatorStakeWei == amountWei) {
            e.creatorStakeWei = 0;
        } else if (recipient == e.opponent && e.opponentStakeWei == amountWei) {
            e.opponentStakeWei = 0;
        } else {
            revert("Invalid refund target");
        }

        totalLockedEscrowWei -= amountWei;
        if (e.creatorStakeWei == 0 && e.opponentStakeWei == 0) {
            e.settled = true;
        }

        emit ParticipantRefunded(challengeKey, recipient, amountWei);

        (bool sent, ) = payable(recipient).call{value: amountWei}("");
        require(sent, "Refund failed");
    }

    function withdrawTreasuryFees() external onlyOwner nonReentrant {
        uint256 amount = accruedTreasuryFeesWei;
        require(amount > 0, "No accrued fees");
        accruedTreasuryFeesWei = 0;

        emit TreasuryFeesWithdrawn(treasury, amount);

        (bool sent, ) = payable(treasury).call{value: amount}("");
        require(sent, "Treasury transfer failed");
    }

    function getChallengeEscrow(bytes32 challengeKey)
        external
        view
        override
        returns (
            address creator,
            address opponent,
            uint256 creatorStakeWei,
            uint256 opponentStakeWei,
            bool settled
        )
    {
        ChallengeEscrow storage e = _escrows[challengeKey];
        return (e.creator, e.opponent, e.creatorStakeWei, e.opponentStakeWei, e.settled);
    }
}
