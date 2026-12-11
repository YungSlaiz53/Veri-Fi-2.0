// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title VeriFiPredictionMarket
 * @notice Binary YES/NO CELO prediction markets with disclosed resolver authority,
 *         immutable post-close outcomes, protocol fee isolation, and CEI redemptions.
 */
contract VeriFiPredictionMarket is Ownable, ReentrancyGuard, Pausable {
    struct Market {
        uint256 marketId;
        address creator;
        address authority;
        string title;
        string category;
        uint64 createdAt;
        uint64 closingTime;
        uint16 feeBps;
        uint256 yesPoolWei;
        uint256 noPoolWei;
        uint256 totalCollateralWei;
        uint256 netClaimablePoolWei;
        bool resolved;
        bool winningOutcome;
        string evidenceUri;
    }

    struct Position {
        uint256 yesStakeWei;
        uint256 noStakeWei;
        bool redeemed;
    }

    uint16 public constant MAX_FEE_BPS = 500;
    uint64 public constant UNRESOLVED_REFUND_GRACE = 7 days;

    address public treasury;
    uint256 public marketCount;
    uint256 public accruedTreasuryFeesWei;

    mapping(uint256 => Market) private _markets;
    mapping(uint256 => mapping(address => Position)) private _positions;

    event MarketCreated(
        uint256 indexed marketId,
        address indexed creator,
        address indexed authority,
        string title,
        string category,
        uint64 closingTime,
        uint256 initialLiquidityWei
    );
    event SideBought(
        uint256 indexed marketId,
        address indexed trader,
        bool isYes,
        uint256 grossWei,
        uint256 netWei,
        uint256 feeWei
    );
    event MarketResolved(
        uint256 indexed marketId,
        address indexed authority,
        bool winningOutcome,
        string evidenceUri
    );
    event SharesRedeemed(uint256 indexed marketId, address indexed trader, uint256 payoutWei);
    event UnresolvedRefundClaimed(
        uint256 indexed marketId,
        address indexed trader,
        uint256 refundWei
    );
    event TreasuryFeesWithdrawn(address indexed treasury, uint256 amountWei);

    constructor(address initialOwner, address treasury_) Ownable(initialOwner) {
        require(treasury_ != address(0), "Invalid treasury");
        treasury = treasury_;
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function createMarket(
        string calldata title,
        string calldata category,
        uint64 closingTime,
        uint16 feeBps,
        uint8 initialYesPct
    ) external payable nonReentrant whenNotPaused returns (uint256 marketId) {
        require(msg.value > 0, "Liquidity must be positive");
        require(bytes(title).length >= 3 && bytes(title).length <= 160, "Invalid title");
        require(closingTime > block.timestamp, "Closing time must be future");
        require(feeBps <= MAX_FEE_BPS, "Fee exceeds cap");
        require(initialYesPct >= 10 && initialYesPct <= 90, "Initial prob out of bounds");
        require(
            !_containsBlockedCategory(category) && !_containsBlockedCategory(title),
            "Casino & Poker are disabled"
        );

        marketCount += 1;
        marketId = marketCount;

        uint256 yesSeed = (msg.value * initialYesPct) / 100;
        uint256 noSeed = msg.value - yesSeed;

        _markets[marketId] = Market({
            marketId: marketId,
            creator: msg.sender,
            authority: msg.sender,
            title: title,
            category: category,
            createdAt: uint64(block.timestamp),
            closingTime: closingTime,
            feeBps: feeBps,
            yesPoolWei: yesSeed,
            noPoolWei: noSeed,
            totalCollateralWei: msg.value,
            netClaimablePoolWei: msg.value,
            resolved: false,
            winningOutcome: false,
            evidenceUri: ""
        });

        _positions[marketId][msg.sender] = Position({
            yesStakeWei: yesSeed,
            noStakeWei: noSeed,
            redeemed: false
        });

        emit MarketCreated(
            marketId,
            msg.sender,
            msg.sender,
            title,
            category,
            closingTime,
            msg.value
        );
    }

    function buySide(uint256 marketId, bool isYes) external payable nonReentrant whenNotPaused {
        Market storage m = _markets[marketId];
        require(m.marketId != 0, "Market not found");
        require(!m.resolved, "Market resolved");
        require(block.timestamp < m.closingTime, "Market closed");
        require(msg.value > 0, "Stake must be positive");

        uint256 fee = (msg.value * m.feeBps) / 10_000;
        uint256 net = msg.value - fee;

        accruedTreasuryFeesWei += fee;
        m.totalCollateralWei += msg.value;
        m.netClaimablePoolWei += net;

        Position storage pos = _positions[marketId][msg.sender];
        if (isYes) {
            m.yesPoolWei += net;
            pos.yesStakeWei += net;
        } else {
            m.noPoolWei += net;
            pos.noStakeWei += net;
        }

        emit SideBought(marketId, msg.sender, isYes, msg.value, net, fee);
    }

    function resolveMarket(
        uint256 marketId,
        bool winningOutcome,
        string calldata evidenceUri
    ) external {
        Market storage m = _markets[marketId];
        require(m.marketId != 0, "Market not found");
        require(msg.sender == m.authority, "Only market authority");
        require(!m.resolved, "Already resolved");
        require(block.timestamp >= m.closingTime, "Market still open");
        require(bytes(evidenceUri).length > 0, "Evidence URI required");

        m.resolved = true;
        m.winningOutcome = winningOutcome;
        m.evidenceUri = evidenceUri;

        emit MarketResolved(marketId, msg.sender, winningOutcome, evidenceUri);
    }

    function redeem(uint256 marketId) external nonReentrant {
        Market storage m = _markets[marketId];
        require(m.marketId != 0, "Market not found");
        require(m.resolved, "Market not resolved");

        Position storage pos = _positions[marketId][msg.sender];
        require(!pos.redeemed, "Already redeemed");

        uint256 winningStake = m.winningOutcome ? pos.yesStakeWei : pos.noStakeWei;
        require(winningStake > 0, "No winning shares");

        uint256 winningPool = m.winningOutcome ? m.yesPoolWei : m.noPoolWei;
        require(winningPool > 0, "Empty winning pool");

        uint256 payout = (winningStake * m.netClaimablePoolWei) / winningPool;
        require(payout > 0, "Zero payout");

        pos.redeemed = true;

        emit SharesRedeemed(marketId, msg.sender, payout);

        (bool sent, ) = payable(msg.sender).call{value: payout}("");
        require(sent, "Redeem transfer failed");
    }

    function claimUnresolvedRefund(uint256 marketId) external nonReentrant {
        Market storage m = _markets[marketId];
        require(m.marketId != 0, "Market not found");
        require(!m.resolved, "Market already resolved");
        require(
            block.timestamp >= m.closingTime + UNRESOLVED_REFUND_GRACE,
            "Resolution grace active"
        );

        Position storage pos = _positions[marketId][msg.sender];
        require(!pos.redeemed, "Already claimed");

        uint256 refundWei = pos.yesStakeWei + pos.noStakeWei;
        require(refundWei > 0, "No position");

        pos.redeemed = true;

        emit UnresolvedRefundClaimed(marketId, msg.sender, refundWei);

        (bool sent, ) = payable(msg.sender).call{value: refundWei}("");
        require(sent, "Refund failed");
    }

    function withdrawTreasuryFees() external onlyOwner nonReentrant {
        uint256 amount = accruedTreasuryFeesWei;
        require(amount > 0, "No fees");
        accruedTreasuryFeesWei = 0;

        emit TreasuryFeesWithdrawn(treasury, amount);

        (bool sent, ) = payable(treasury).call{value: amount}("");
        require(sent, "Treasury transfer failed");
    }

    function getMarket(uint256 marketId) external view returns (Market memory) {
        require(_markets[marketId].marketId != 0, "Market not found");
        return _markets[marketId];
    }

    function getPosition(uint256 marketId, address trader) external view returns (Position memory) {
        return _positions[marketId][trader];
    }

    function _containsBlockedCategory(string memory text) internal pure returns (bool) {
        bytes memory b = bytes(text);
        if (b.length < 5) return false;
        for (uint256 i = 0; i < b.length; i++) {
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
