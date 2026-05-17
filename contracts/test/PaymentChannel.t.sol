// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PaymentChannel} from "../src/PaymentChannel.sol";
import {MockERC20} from "./MockERC20.sol";

/// @title PaymentChannel test suite
/// @notice Covers channel funding, voucher redemption, signature/double-spend
///         guards, deposit-cap enforcement and expiry-based reclaim.
contract PaymentChannelTest is Test {
    MockERC20 internal usdc;
    PaymentChannel internal channel;

    // Deterministic consumer key so we can sign vouchers from the test.
    uint256 internal constant CONSUMER_PK = 0xA11CE;
    address internal consumer;
    address internal provider = address(0xB0B);

    uint256 internal constant DEPOSIT = 1_000e6; // 1000 USDC (6 decimals)
    uint256 internal constant DURATION = 1 days;

    function setUp() public {
        consumer = vm.addr(CONSUMER_PK);
        usdc = new MockERC20();
        usdc.mint(consumer, DEPOSIT);

        // Consumer approves then opens the channel, exactly as the agent would.
        vm.startPrank(consumer);
        usdc.approve(_predictChannelAddress(), DEPOSIT);
        channel = new PaymentChannel(address(usdc), provider, DEPOSIT, DURATION);
        vm.stopPrank();
    }

    /// @dev The channel address must be known before `approve`; recompute it
    ///      from the deployer (consumer) and its current nonce.
    function _predictChannelAddress() internal view returns (address) {
        return vm.computeCreateAddress(consumer, vm.getNonce(consumer));
    }

    /// @dev Produces a consumer-signed voucher for `cumulativeAmount`,
    ///      matching the contract's keccak256(channel, amount) + EIP-191 scheme.
    function _signVoucher(uint256 cumulativeAmount) internal view returns (bytes memory) {
        bytes32 h = keccak256(abi.encodePacked(address(channel), cumulativeAmount));
        bytes32 ethHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", h));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(CONSUMER_PK, ethHash);
        return abi.encodePacked(r, s, v);
    }

    function test_OpenChannelFundsContract() public view {
        assertEq(usdc.balanceOf(address(channel)), DEPOSIT, "escrow mismatch");
        assertEq(channel.deposit(), DEPOSIT, "deposit mismatch");
        assertEq(usdc.balanceOf(consumer), 0, "consumer should be drained");
        assertEq(channel.consumer(), consumer);
        assertEq(channel.provider(), provider);
    }

    function test_CloseWithValidVoucher() public {
        uint256 owed = 400e6;
        bytes memory sig = _signVoucher(owed);

        vm.prank(provider);
        channel.close(owed, sig);

        assertTrue(channel.closed(), "channel should be closed");
        assertEq(usdc.balanceOf(provider), owed, "provider underpaid");
        assertEq(usdc.balanceOf(consumer), DEPOSIT - owed, "consumer refund wrong");
        assertEq(usdc.balanceOf(address(channel)), 0, "channel should be empty");
    }

    function test_RevertOnBadSignature() public {
        uint256 owed = 100e6;
        // Sign with an attacker key, not the consumer.
        bytes32 h = keccak256(abi.encodePacked(address(channel), owed));
        bytes32 ethHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", h));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xBAD, ethHash);
        bytes memory sig = abi.encodePacked(r, s, v);

        vm.prank(provider);
        vm.expectRevert(PaymentChannel.BadSignature.selector);
        channel.close(owed, sig);
    }

    function test_RevertWhenCloseTwice() public {
        uint256 owed = 250e6;
        bytes memory sig = _signVoucher(owed);

        vm.prank(provider);
        channel.close(owed, sig);

        vm.prank(provider);
        vm.expectRevert(PaymentChannel.ChannelClosedError.selector);
        channel.close(owed, sig);
    }

    function test_RevertCloseExceedsDeposit() public {
        uint256 owed = DEPOSIT + 1;
        bytes memory sig = _signVoucher(owed);

        vm.prank(provider);
        vm.expectRevert(PaymentChannel.ExceedsDeposit.selector);
        channel.close(owed, sig);
    }

    function test_RevertCloseNotProvider() public {
        uint256 owed = 100e6;
        bytes memory sig = _signVoucher(owed);

        vm.prank(consumer);
        vm.expectRevert(PaymentChannel.OnlyProvider.selector);
        channel.close(owed, sig);
    }

    function test_ReclaimAfterExpiry() public {
        vm.warp(block.timestamp + DURATION + 1);

        channel.reclaim();

        assertTrue(channel.closed(), "channel should be closed");
        assertEq(usdc.balanceOf(consumer), DEPOSIT, "consumer should recover full deposit");
        assertEq(usdc.balanceOf(address(channel)), 0, "channel should be empty");
    }

    function test_RevertReclaimBeforeExpiry() public {
        vm.expectRevert(PaymentChannel.NotExpired.selector);
        channel.reclaim();
    }
}
