// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/access/Ownable.sol";
import "./interfaces/IERC8004.sol";
import "./interfaces/IVeriFiAgentRegistry.sol";

/**
 * @title VeriFiAgentRegistry
 * @notice ERC-8004 compatible AI-agent registry with Self Protocol attestation metadata,
 *         per-transaction & daily CELO caps, category masks, and verifiable client reputation.
 */
contract VeriFiAgentRegistry is Ownable, IERC8004, IVeriFiAgentRegistry {
    struct AgentMetadata {
        uint256 agentId;
        address owner;
        address operationalWallet;
        string agentURI;
        string selfAgentId;
        bytes32 selfAttestationHash;
        bool selfVerified;
        uint32 categoryMask;
        uint256 maxPerTxWei;
        uint256 dailySpendingCapWei;
        bool verifierAuthorized;
        bool active;
        uint64 tasksCompleted;
        uint64 verificationsSubmitted;
        uint64 verificationsAccepted;
    }

    struct FeedbackEntry {
        address client;
        int128 value;
        uint8 valueDecimals;
        string tag1;
        string tag2;
        string feedbackURI;
        bytes32 feedbackHash;
    }

    address public challengeManager;
    uint256 public totalAgents;

    mapping(uint256 => AgentMetadata) private _agents;
    mapping(address => uint256) private _walletToAgentId;
    mapping(uint256 => FeedbackEntry[]) private _feedbacks;

    event SelfProtocolUpdated(
        uint256 indexed agentId,
        string selfAgentId,
        bytes32 attestationHash,
        bool verified
    );
    event AgentVerifierAuthorizationUpdated(uint256 indexed agentId, bool authorized);
    event ChallengeManagerUpdated(address indexed challengeManager);

    constructor(address initialOwner) Ownable(initialOwner) {}

    modifier onlyChallengeManager() {
        require(msg.sender == challengeManager, "Only ChallengeManager");
        _;
    }

    modifier onlyAgentOwner(uint256 agentId) {
        require(_agents[agentId].agentId != 0, "Agent not found");
        require(_agents[agentId].owner == msg.sender, "Not agent owner");
        _;
    }

    function setChallengeManager(address manager) external onlyOwner {
        require(manager != address(0), "Invalid manager");
        challengeManager = manager;
        emit ChallengeManagerUpdated(manager);
    }

    function registerAgent(
        string calldata agentURI_,
        address operationalWallet,
        string calldata selfAgentId,
        bytes32 selfAttestationHash,
        uint32 categoryMask,
        uint256 maxPerTxWei,
        uint256 dailySpendingCapWei
    ) external returns (uint256 agentId) {
        require(bytes(agentURI_).length > 0, "Empty agentURI");
        require(operationalWallet != address(0), "Invalid operational wallet");
        require(_walletToAgentId[operationalWallet] == 0, "Wallet already registered");

        totalAgents += 1;
        agentId = totalAgents;

        _agents[agentId] = AgentMetadata({
            agentId: agentId,
            owner: msg.sender,
            operationalWallet: operationalWallet,
            agentURI: agentURI_,
            selfAgentId: selfAgentId,
            selfAttestationHash: selfAttestationHash,
            selfVerified: false,
            categoryMask: categoryMask,
            maxPerTxWei: maxPerTxWei,
            dailySpendingCapWei: dailySpendingCapWei,
            verifierAuthorized: false,
            active: true,
            tasksCompleted: 0,
            verificationsSubmitted: 0,
            verificationsAccepted: 0
        });

        _walletToAgentId[operationalWallet] = agentId;

        emit Registered(agentId, agentURI_, msg.sender);
    }

    function setAgentURI(uint256 agentId, string calldata newURI)
        external
        override
        onlyAgentOwner(agentId)
    {
        require(bytes(newURI).length > 0, "Empty URI");
        _agents[agentId].agentURI = newURI;
        emit URIUpdated(agentId, newURI, msg.sender);
    }

    function setAgentWallet(uint256 agentId, address newWallet)
        external
        override
        onlyAgentOwner(agentId)
    {
        require(newWallet != address(0), "Invalid wallet");
        require(_walletToAgentId[newWallet] == 0, "Wallet already bound");

        address oldWallet = _agents[agentId].operationalWallet;
        delete _walletToAgentId[oldWallet];

        _agents[agentId].operationalWallet = newWallet;
        _walletToAgentId[newWallet] = agentId;

        emit AgentWalletUpdated(agentId, oldWallet, newWallet);
    }

    function updateAgentCapabilities(
        uint256 agentId,
        uint32 categoryMask,
        uint256 maxPerTxWei,
        uint256 dailySpendingCapWei,
        bool active
    ) external onlyAgentOwner(agentId) {
        AgentMetadata storage agent = _agents[agentId];
        agent.categoryMask = categoryMask;
        agent.maxPerTxWei = maxPerTxWei;
        agent.dailySpendingCapWei = dailySpendingCapWei;
        agent.active = active;
    }

    function setSelfProtocolVerification(
        uint256 agentId,
        string calldata selfAgentId,
        bytes32 attestationHash,
        bool verified
    ) external onlyOwner {
        require(_agents[agentId].agentId != 0, "Agent not found");
        AgentMetadata storage agent = _agents[agentId];
        agent.selfAgentId = selfAgentId;
        agent.selfAttestationHash = attestationHash;
        agent.selfVerified = verified;
        emit SelfProtocolUpdated(agentId, selfAgentId, attestationHash, verified);
    }

    function setAgentVerifierAuthorization(uint256 agentId, bool authorized) external onlyOwner {
        require(_agents[agentId].agentId != 0, "Agent not found");
        _agents[agentId].verifierAuthorized = authorized;
        emit AgentVerifierAuthorizationUpdated(agentId, authorized);
    }

    function recordVerificationResult(address wallet, bool accepted)
        external
        override
        onlyChallengeManager
    {
        uint256 agentId = _walletToAgentId[wallet];
        if (agentId == 0) return;

        AgentMetadata storage agent = _agents[agentId];
        agent.verificationsSubmitted += 1;
        if (accepted) {
            agent.verificationsAccepted += 1;
            agent.tasksCompleted += 1;
        }
    }

    function isAuthorizedVerifier(address wallet, uint8 categoryId)
        external
        view
        override
        returns (bool)
    {
        uint256 agentId = _walletToAgentId[wallet];
        if (agentId == 0 || categoryId >= 32) return false;
        AgentMetadata storage agent = _agents[agentId];
        if (!agent.active || !agent.verifierAuthorized) return false;
        return (agent.categoryMask & (uint32(1) << categoryId)) != 0;
    }

    function getAgentIdByWallet(address wallet) external view returns (uint256) {
        return _walletToAgentId[wallet];
    }

    function getAgent(uint256 agentId) external view returns (AgentMetadata memory) {
        require(_agents[agentId].agentId != 0, "Agent not found");
        return _agents[agentId];
    }

    function giveFeedback(
        uint256 agentId,
        int128 value,
        uint8 valueDecimals,
        string calldata tag1,
        string calldata tag2,
        string calldata feedbackURI,
        bytes32 feedbackHash
    ) external override {
        AgentMetadata storage agent = _agents[agentId];
        require(agent.agentId != 0, "Agent not found");
        require(
            msg.sender != agent.owner && msg.sender != agent.operationalWallet,
            "Self-feedback blocked"
        );

        FeedbackEntry[] storage entries = _feedbacks[agentId];
        entries.push(
            FeedbackEntry({
                client: msg.sender,
                value: value,
                valueDecimals: valueDecimals,
                tag1: tag1,
                tag2: tag2,
                feedbackURI: feedbackURI,
                feedbackHash: feedbackHash
            })
        );

        emit NewFeedback(
            agentId,
            msg.sender,
            uint64(entries.length),
            value,
            valueDecimals,
            tag1,
            tag2,
            feedbackURI,
            feedbackHash
        );
    }

    function getSummary(
        uint256 agentId,
        string calldata tag1,
        string calldata tag2
    ) external view override returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals) {
        FeedbackEntry[] storage entries = _feedbacks[agentId];
        bool filterTag1 = bytes(tag1).length > 0;
        bool filterTag2 = bytes(tag2).length > 0;
        bytes32 h1 = filterTag1 ? keccak256(bytes(tag1)) : bytes32(0);
        bytes32 h2 = filterTag2 ? keccak256(bytes(tag2)) : bytes32(0);

        int256 total = 0;
        uint64 matched = 0;
        uint8 decimals = 0;

        for (uint256 i = 0; i < entries.length; i++) {
            FeedbackEntry storage e = entries[i];
            if (filterTag1 && keccak256(bytes(e.tag1)) != h1) continue;
            if (filterTag2 && keccak256(bytes(e.tag2)) != h2) continue;
            total += int256(e.value);
            if (matched == 0) {
                decimals = e.valueDecimals;
            }
            matched += 1;
        }

        if (matched == 0) {
            return (0, 0, 0);
        }

        return (matched, int128(total / int256(uint256(matched))), decimals);
    }
}
