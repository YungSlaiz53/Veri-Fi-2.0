// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IVeriFiAgentRegistry {
    function isAuthorizedVerifier(address wallet, uint8 categoryId) external view returns (bool);

    function recordVerificationResult(address wallet, bool accepted) external;
}
