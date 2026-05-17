// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PaymentChannel} from "../src/PaymentChannel.sol";

/// @notice Interface fragment for approving the channel's USDC pull.
interface IERC20Approve {
    function approve(address spender, uint256 amount) external returns (bool);
}

/// @title  Deploy — opens a PaymentChannel on the target network
/// @notice The broadcasting key is the consumer: it approves the USDC escrow
///         to the predicted channel address, then deploys the channel.
/// @dev    Required environment variables:
///           PRIVATE_KEY  — consumer wallet private key (the deployer)
///           USDC_ADDRESS — settlement token address on the target chain
///           PROVIDER_ADDRESS — provider wallet address
///           DEPOSIT_AMOUNT   — escrow amount in USDC base units (6 decimals)
///           CHANNEL_DURATION — channel lifetime in seconds
///
///         Run:
///           forge script script/Deploy.s.sol \
///             --rpc-url $RPC_URL --broadcast
contract Deploy is Script {
    function run() external returns (PaymentChannel channel) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address usdc = vm.envAddress("USDC_ADDRESS");
        address provider = vm.envAddress("PROVIDER_ADDRESS");
        uint256 amount = vm.envUint("DEPOSIT_AMOUNT");
        uint256 duration = vm.envUint("CHANNEL_DURATION");

        address consumer = vm.addr(pk);
        // The channel is the next contract created by `consumer`; predict its
        // address so the escrow can be approved before deployment.
        address predicted = vm.computeCreateAddress(consumer, vm.getNonce(consumer) + 1);

        vm.startBroadcast(pk);
        IERC20Approve(usdc).approve(predicted, amount);
        channel = new PaymentChannel(usdc, provider, amount, duration);
        vm.stopBroadcast();

        require(address(channel) == predicted, "address prediction mismatch");

        console2.log("PaymentChannel deployed at:", address(channel));
        console2.log("  consumer:", consumer);
        console2.log("  provider:", provider);
        console2.log("  usdc:    ", usdc);
        console2.log("  deposit: ", amount);
    }
}
