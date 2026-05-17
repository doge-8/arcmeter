// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

/// @title  PaymentChannel — one-way USDC payment channel for M2M nanopayments
/// @notice A consumer machine escrows USDC on-chain, then signs off-chain
///         "cumulative amount due" vouchers for every metered usage tick (zero gas).
///         The provider redeems the latest voucher once via {close} to settle.
/// @dev    Settlement model is a one-way payment channel: the only on-chain
///         actions are open (constructor), {close}, and {reclaim}. Every usage
///         tick in between is a free off-chain signature, which is what makes
///         per-tick nanopayments economically viable.
contract PaymentChannel {
    using ECDSA for bytes32;

    /// @notice The ERC-20 token used for settlement (USDC on Arc).
    IERC20 public immutable usdc;
    /// @notice The consumer machine that funded the channel and signs vouchers.
    address public immutable consumer;
    /// @notice The provider machine authorized to redeem vouchers.
    address public immutable provider;
    /// @notice Unix timestamp after which the consumer may {reclaim} the deposit.
    uint256 public immutable expiry;
    /// @notice Total USDC escrowed in the channel.
    uint256 public deposit;
    /// @notice True once the channel has been settled or reclaimed.
    bool public closed;

    /// @notice Emitted when the channel is opened and funded.
    event ChannelOpened(address indexed consumer, address indexed provider, uint256 deposit, uint256 expiry);
    /// @notice Emitted when the provider settles the channel with a voucher.
    event ChannelClosed(uint256 cumulativeAmount, uint256 refund);
    /// @notice Emitted when the consumer reclaims an unsettled, expired channel.
    event Reclaimed(uint256 amount);

    /// @dev Caller is not the provider.
    error OnlyProvider();
    /// @dev The channel has already been closed or reclaimed.
    error ChannelClosedError();
    /// @dev The voucher amount exceeds the escrowed deposit.
    error ExceedsDeposit();
    /// @dev The voucher signature does not recover to the consumer.
    error BadSignature();
    /// @dev The channel has not yet reached its expiry.
    error NotExpired();
    /// @dev An ERC-20 transfer or transferFrom returned false.
    error TransferFailed();

    /// @notice Opens and funds a one-way payment channel.
    /// @dev    The caller (consumer) must {approve} this contract for `_amount`
    ///         USDC before deployment; the constructor pulls the escrow in.
    /// @param _usdc     Address of the settlement token.
    /// @param _provider Address authorized to redeem vouchers.
    /// @param _amount   Amount of USDC to escrow as the channel deposit.
    /// @param _duration Channel lifetime in seconds; after it the deposit is reclaimable.
    constructor(address _usdc, address _provider, uint256 _amount, uint256 _duration) {
        usdc = IERC20(_usdc);
        consumer = msg.sender;
        provider = _provider;
        expiry = block.timestamp + _duration;
        if (!usdc.transferFrom(msg.sender, address(this), _amount)) revert TransferFailed();
        deposit = _amount;
        emit ChannelOpened(msg.sender, _provider, _amount, expiry);
    }

    /// @notice Settles the channel by redeeming the consumer's latest voucher.
    /// @dev    Only the provider may call. The voucher commits to this exact
    ///         channel address, so a voucher cannot be replayed on another channel.
    ///         `cumulativeAmount` goes to the provider; the unused remainder is
    ///         refunded to the consumer in the same transaction.
    /// @param cumulativeAmount Total USDC owed to the provider per the voucher.
    /// @param sig              Consumer's EIP-191 signature over the voucher hash.
    function close(uint256 cumulativeAmount, bytes calldata sig) external {
        if (msg.sender != provider) revert OnlyProvider();
        if (closed) revert ChannelClosedError();
        if (cumulativeAmount > deposit) revert ExceedsDeposit();

        bytes32 h = keccak256(abi.encodePacked(address(this), cumulativeAmount));
        if (MessageHashUtils.toEthSignedMessageHash(h).recover(sig) != consumer) revert BadSignature();

        closed = true;
        uint256 refund = deposit - cumulativeAmount;

        if (cumulativeAmount > 0 && !usdc.transfer(provider, cumulativeAmount)) revert TransferFailed();
        if (refund > 0 && !usdc.transfer(consumer, refund)) revert TransferFailed();

        emit ChannelClosed(cumulativeAmount, refund);
    }

    /// @notice Reclaims the full deposit if the channel expired unsettled.
    /// @dev    Protects the consumer against a provider that never redeems.
    ///         Callable by anyone once expired, but funds always return to the consumer.
    function reclaim() external {
        if (block.timestamp < expiry) revert NotExpired();
        if (closed) revert ChannelClosedError();

        closed = true;
        uint256 amount = deposit;
        if (!usdc.transfer(consumer, amount)) revert TransferFailed();

        emit Reclaimed(amount);
    }
}
