// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title IERC8004
 * @notice Minimal ERC-8004 Trustless Agents identity & reputation interface for VERI-FI on Celo.
 */
interface IERC8004 {
    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);
    event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy);
    event AgentWalletUpdated(
        uint256 indexed agentId,
        address indexed oldWallet,
        address indexed newWallet
    );
    event NewFeedback(
        uint256 indexed agentId,
        address indexed clientAddress,
        uint64 feedbackIndex,
        int128 value,
        uint8 valueDecimals,
        string tag1,
        string tag2,
        string feedbackURI,
        bytes32 feedbackHash
    );

    function setAgentURI(uint256 agentId, string calldata newURI) external;

    function setAgentWallet(uint256 agentId, address newWallet) external;

    function giveFeedback(
        uint256 agentId,
        int128 value,
        uint8 valueDecimals,
        string calldata tag1,
        string calldata tag2,
        string calldata feedbackURI,
        bytes32 feedbackHash
    ) external;

    function getSummary(
        uint256 agentId,
        string calldata tag1,
        string calldata tag2
    ) external view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals);
}
