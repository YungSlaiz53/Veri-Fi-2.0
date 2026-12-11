// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IVeriFiEscrow {
    function lockCreatorStake(bytes32 challengeKey, address creator) external payable;

    function lockOpponentStake(bytes32 challengeKey, address opponent) external payable;

    function settleWinner(bytes32 challengeKey, address winner, uint16 feeBps) external;

    function refundParticipant(
        bytes32 challengeKey,
        address recipient,
        uint256 amountWei
    ) external;

    function getChallengeEscrow(bytes32 challengeKey)
        external
        view
        returns (
            address creator,
            address opponent,
            uint256 creatorStakeWei,
            uint256 opponentStakeWei,
            bool settled
        );
}
