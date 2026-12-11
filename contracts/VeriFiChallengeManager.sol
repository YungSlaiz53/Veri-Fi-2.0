// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "./interfaces/IVeriFiAgentRegistry.sol";
import "./interfaces/IVeriFiEscrow.sol";

/**
 * @title VeriFiChallengeManager
 * @notice Manages P2P Celo challenge lifecycles, category safety guards (blocking Casino/Poker),
 *         mutual consensus, AI-agent verification proposals with dispute windows, and refunds.
 */
contract VeriFiChallengeManager is Ownable, ReentrancyGuard, Pausable {
    enum ChallengeStatus {
        Open,
        Active,
        Disputed,
        ProposalPending,
        Resolved,
        Cancelled,
        Refunded
    }

    struct ChallengeRecord {
        bytes32 challengeKey;
        address creator;
        address invitedOpponent;
        address opponent;
        uint8 categoryId;
        string categoryLabel;
        string title;
        bytes32 rulesHash;
        uint256 stakeWei;
        uint64 deadline;
        uint8 verificationMode;
        ChallengeStatus status;
        address creatorPick;
        address opponentPick;
        address proposedAiAgent;
        address proposedWinner;
        uint64 proposalExecutableAt;
        address winner;
    }

    uint16 public constant MAX_FEE_BPS = 500;
    uint64 public constant AI_DISPUTE_WINDOW_SECONDS = 3600;

    IVeriFiEscrow public immutable escrow;
    IVeriFiAgentRegistry public immutable agentRegistry;

    uint16 public feeBps = 200;
    uint256 public challengeCount;

    mapping(bytes32 => ChallengeRecord) private _challenges;
    mapping(address => bool) public authorizedVerifiers;

    event ChallengeCreated(
        bytes32 indexed challengeKey,
        address indexed creator,
        address indexed invitedOpponent,
        uint8 categoryId,
        uint256 stakeWei,
        uint64 deadline
    );
    event ChallengeAccepted(bytes32 indexed challengeKey, address indexed opponent);
    event EvidenceSubmitted(
        bytes32 indexed challengeKey,
        address indexed submitter,
        string evidenceUri,
        bytes32 evidenceHash
    );
    event MutualPickRecorded(
        bytes32 indexed challengeKey,
        address indexed participant,
        address selectedWinner
    );
    event AiVerificationProposed(
        bytes32 indexed challengeKey,
        address indexed agentWallet,
        address proposedWinner,
        uint64 executableAt,
        string evidenceUri
    );
    event ChallengeDisputed(bytes32 indexed challengeKey, address indexed raisedBy, string reasonUri);
    event ChallengeResolved(bytes32 indexed challengeKey, address indexed winner, string evidenceUri);
    event ChallengeCancelled(bytes32 indexed challengeKey, address indexed creator);
    event ChallengeRefunded(bytes32 indexed challengeKey);
    event FeeBpsUpdated(uint16 newFeeBps);
    event VerifierUpdated(address indexed verifier, bool authorized);

    constructor(
        address initialOwner,
        address escrow_,
        address agentRegistry_
    ) Ownable(initialOwner) {
        require(escrow_ != address(0), "Invalid escrow");
        require(agentRegistry_ != address(0), "Invalid registry");
        escrow = IVeriFiEscrow(escrow_);
        agentRegistry = IVeriFiAgentRegistry(agentRegistry_);
    }

    function setFeeBps(uint16 newFeeBps) external onlyOwner {
        require(newFeeBps <= MAX_FEE_BPS, "Fee exceeds cap");
        feeBps = newFeeBps;
        emit FeeBpsUpdated(newFeeBps);
    }

    function setVerifier(address verifier, bool authorized) external onlyOwner {
        require(verifier != address(0), "Invalid verifier");
        authorizedVerifiers[verifier] = authorized;
        emit VerifierUpdated(verifier, authorized);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function createChallenge(
        bytes32 challengeKey,
        address invitedOpponent,
        uint8 categoryId,
        string calldata categoryLabel,
        string calldata title,
        bytes32 rulesHash,
        uint64 deadline,
        uint8 verificationMode
    ) external payable nonReentrant whenNotPaused {
        require(msg.value > 0, "Stake must be positive");
        require(deadline > block.timestamp, "Deadline must be future");
        require(bytes(title).length >= 2 && bytes(title).length <= 160, "Invalid title");
        require(categoryId <= 9, "Category disabled");
        require(
            !_containsBlockedCategory(categoryLabel) && !_containsBlockedCategory(title),
            "Casino & Poker are disabled"
        );
        require(_challenges[challengeKey].creator == address(0), "Challenge exists");
        require(invitedOpponent != msg.sender, "Cannot invite self");

        _challenges[challengeKey] = ChallengeRecord({
            challengeKey: challengeKey,
            creator: msg.sender,
            invitedOpponent: invitedOpponent,
            opponent: address(0),
            categoryId: categoryId,
            categoryLabel: categoryLabel,
            title: title,
            rulesHash: rulesHash,
            stakeWei: msg.value,
            deadline: deadline,
            verificationMode: verificationMode,
            status: ChallengeStatus.Open,
            creatorPick: address(0),
            opponentPick: address(0),
            proposedAiAgent: address(0),
            proposedWinner: address(0),
            proposalExecutableAt: 0,
            winner: address(0)
        });

        challengeCount += 1;
        escrow.lockCreatorStake{value: msg.value}(challengeKey, msg.sender);

        emit ChallengeCreated(
            challengeKey,
            msg.sender,
            invitedOpponent,
            categoryId,
            msg.value,
            deadline
        );
    }

    function acceptChallenge(bytes32 challengeKey) external payable nonReentrant whenNotPaused {
        ChallengeRecord storage c = _challenges[challengeKey];
        require(c.creator != address(0), "Challenge not found");
        require(c.status == ChallengeStatus.Open, "Challenge not open");
        require(block.timestamp < c.deadline, "Challenge expired");
        require(msg.sender != c.creator, "Creator cannot accept own challenge");
        if (c.invitedOpponent != address(0)) {
            require(msg.sender == c.invitedOpponent, "Not invited opponent");
        }
        require(msg.value == c.stakeWei, "Stake mismatch");

        c.opponent = msg.sender;
        c.status = ChallengeStatus.Active;

        escrow.lockOpponentStake{value: msg.value}(challengeKey, msg.sender);

        emit ChallengeAccepted(challengeKey, msg.sender);
    }

    function submitEvidence(
        bytes32 challengeKey,
        string calldata evidenceUri,
        bytes32 evidenceHash
    ) external {
        ChallengeRecord storage c = _challenges[challengeKey];
        require(c.creator != address(0), "Challenge not found");
        require(msg.sender == c.creator || msg.sender == c.opponent, "Not participant");
        require(
            c.status == ChallengeStatus.Active ||
                c.status == ChallengeStatus.Disputed ||
                c.status == ChallengeStatus.ProposalPending,
            "Cannot submit evidence"
        );
        emit EvidenceSubmitted(challengeKey, msg.sender, evidenceUri, evidenceHash);
    }

    function confirmMutualWinner(bytes32 challengeKey, address selectedWinner)
        external
        nonReentrant
    {
        ChallengeRecord storage c = _challenges[challengeKey];
        require(c.creator != address(0), "Challenge not found");
        require(c.status == ChallengeStatus.Active, "Challenge not active");
        require(msg.sender == c.creator || msg.sender == c.opponent, "Not participant");
        require(selectedWinner == c.creator || selectedWinner == c.opponent, "Invalid winner");

        if (msg.sender == c.creator) {
            c.creatorPick = selectedWinner;
        } else {
            c.opponentPick = selectedWinner;
        }

        emit MutualPickRecorded(challengeKey, msg.sender, selectedWinner);

        if (c.creatorPick != address(0) && c.opponentPick != address(0)) {
            if (c.creatorPick == c.opponentPick) {
                c.status = ChallengeStatus.Resolved;
                c.winner = selectedWinner;
                escrow.settleWinner(challengeKey, selectedWinner, feeBps);
                emit ChallengeResolved(challengeKey, selectedWinner, "mutual_consensus");
            } else {
                c.status = ChallengeStatus.Disputed;
                emit ChallengeDisputed(challengeKey, msg.sender, "conflicting_mutual_picks");
            }
        }
    }

    function proposeAiVerification(
        bytes32 challengeKey,
        address proposedWinner,
        string calldata evidenceUri
    ) external {
        ChallengeRecord storage c = _challenges[challengeKey];
        require(c.creator != address(0), "Challenge not found");
        require(
            c.status == ChallengeStatus.Active || c.status == ChallengeStatus.Disputed,
            "Invalid state for AI proposal"
        );
        require(
            agentRegistry.isAuthorizedVerifier(msg.sender, c.categoryId),
            "Unauthorized AI agent verifier"
        );
        require(proposedWinner == c.creator || proposedWinner == c.opponent, "Invalid winner");

        c.status = ChallengeStatus.ProposalPending;
        c.proposedAiAgent = msg.sender;
        c.proposedWinner = proposedWinner;
        c.proposalExecutableAt = uint64(block.timestamp) + AI_DISPUTE_WINDOW_SECONDS;

        emit AiVerificationProposed(
            challengeKey,
            msg.sender,
            proposedWinner,
            c.proposalExecutableAt,
            evidenceUri
        );
    }

    function finalizeAiProposal(bytes32 challengeKey) external nonReentrant {
        ChallengeRecord storage c = _challenges[challengeKey];
        require(c.status == ChallengeStatus.ProposalPending, "No pending proposal");
        require(block.timestamp >= c.proposalExecutableAt, "Dispute window open");
        require(c.proposedWinner != address(0), "Missing proposed winner");

        address finalWinner = c.proposedWinner;
        address agentWallet = c.proposedAiAgent;

        c.status = ChallengeStatus.Resolved;
        c.winner = finalWinner;

        escrow.settleWinner(challengeKey, finalWinner, feeBps);
        agentRegistry.recordVerificationResult(agentWallet, true);

        emit ChallengeResolved(challengeKey, finalWinner, "ai_proposal_finalized");
    }

    function raiseDispute(bytes32 challengeKey, string calldata reasonUri) external {
        ChallengeRecord storage c = _challenges[challengeKey];
        require(c.creator != address(0), "Challenge not found");
        require(msg.sender == c.creator || msg.sender == c.opponent, "Not participant");
        require(
            c.status == ChallengeStatus.Active || c.status == ChallengeStatus.ProposalPending,
            "Cannot dispute"
        );

        if (c.status == ChallengeStatus.ProposalPending && c.proposedAiAgent != address(0)) {
            agentRegistry.recordVerificationResult(c.proposedAiAgent, false);
        }

        c.status = ChallengeStatus.Disputed;
        emit ChallengeDisputed(challengeKey, msg.sender, reasonUri);
    }

    function resolveByVerifier(
        bytes32 challengeKey,
        address winner_,
        string calldata evidenceUri
    ) external nonReentrant {
        require(
            authorizedVerifiers[msg.sender] || msg.sender == owner(),
            "Unauthorized verifier"
        );
        ChallengeRecord storage c = _challenges[challengeKey];
        require(c.creator != address(0), "Challenge not found");
        require(
            c.status == ChallengeStatus.Active ||
                c.status == ChallengeStatus.Disputed ||
                c.status == ChallengeStatus.ProposalPending,
            "Already finalized"
        );
        require(winner_ == c.creator || winner_ == c.opponent, "Invalid winner");

        c.status = ChallengeStatus.Resolved;
        c.winner = winner_;

        escrow.settleWinner(challengeKey, winner_, feeBps);
        emit ChallengeResolved(challengeKey, winner_, evidenceUri);
    }

    function cancelOpenChallenge(bytes32 challengeKey) external nonReentrant {
        ChallengeRecord storage c = _challenges[challengeKey];
        require(c.creator != address(0), "Challenge not found");
        require(msg.sender == c.creator, "Only creator");
        require(c.status == ChallengeStatus.Open && c.opponent == address(0), "Cannot cancel");

        c.status = ChallengeStatus.Cancelled;
        escrow.refundParticipant(challengeKey, c.creator, c.stakeWei);

        emit ChallengeCancelled(challengeKey, c.creator);
    }

    function claimExpiredRefund(bytes32 challengeKey) external nonReentrant {
        ChallengeRecord storage c = _challenges[challengeKey];
        require(c.creator != address(0), "Challenge not found");
        require(block.timestamp >= c.deadline, "Not expired");
        require(
            c.status == ChallengeStatus.Open ||
                c.status == ChallengeStatus.Active ||
                c.status == ChallengeStatus.Disputed ||
                c.status == ChallengeStatus.ProposalPending,
            "Not refundable"
        );

        c.status = ChallengeStatus.Refunded;
        escrow.refundParticipant(challengeKey, c.creator, c.stakeWei);
        if (c.opponent != address(0)) {
            escrow.refundParticipant(challengeKey, c.opponent, c.stakeWei);
        }

        emit ChallengeRefunded(challengeKey);
    }

    function getChallenge(bytes32 challengeKey) external view returns (ChallengeRecord memory) {
        return _challenges[challengeKey];
    }

    function _containsBlockedCategory(string memory text) internal pure returns (bool) {
        bytes memory b = bytes(text);
        if (b.length < 5) return false;

        for (uint256 i = 0; i < b.length; i++) {
            // Check "poker" (5 chars)
            if (
                i + 5 <= b.length &&
                _lower(b[i]) == "p" &&
                _lower(b[i + 1]) == "o" &&
                _lower(b[i + 2]) == "k" &&
                _lower(b[i + 3]) == "e" &&
                _lower(b[i + 4]) == "r"
            ) {
                return true;
            }
            // Check "casino" (6 chars)
            if (
                i + 6 <= b.length &&
                _lower(b[i]) == "c" &&
                _lower(b[i + 1]) == "a" &&
                _lower(b[i + 2]) == "s" &&
                _lower(b[i + 3]) == "i" &&
                _lower(b[i + 4]) == "n" &&
                _lower(b[i + 5]) == "o"
            ) {
                return true;
            }
        }
        return false;
    }

    function _lower(bytes1 c) internal pure returns (bytes1) {
        if (c >= 0x41 && c <= 0x5A) {
            return bytes1(uint8(c) + 32);
        }
        return c;
    }
}
