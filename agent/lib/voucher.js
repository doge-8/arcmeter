// agent/lib/voucher.js
//
// Off-chain payment voucher: signing and verification.
//
// A voucher is the consumer's signed promise of the *cumulative* USDC amount
// owed to the provider for a given channel. Each metered usage tick produces a
// fresh voucher that supersedes the previous one. Only the final voucher is
// ever redeemed on-chain (PaymentChannel.close), so every tick in between
// costs zero gas — this is what makes per-tick nanopayments viable.
//
// Hashing must match PaymentChannel.sol exactly:
//   h = keccak256(abi.encodePacked(channelAddr, cumulativeAmount))
// then signed with the EIP-191 prefix, which the contract reproduces via
// MessageHashUtils.toEthSignedMessageHash before ECDSA.recover.

import {
  encodePacked,
  keccak256,
  recoverMessageAddress,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

/**
 * Builds the 32-byte voucher digest committed to by the consumer's signature.
 * @param {`0x${string}`} channelAddr - the PaymentChannel contract address
 * @param {bigint} cumulativeAmount - total USDC owed, in base units (6 decimals)
 * @returns {`0x${string}`} keccak256 digest
 */
export function voucherHash(channelAddr, cumulativeAmount) {
  return keccak256(
    encodePacked(['address', 'uint256'], [channelAddr, cumulativeAmount]),
  );
}

/**
 * Signs a payment voucher as the consumer.
 *
 * `signMessage({ message: { raw } })` applies the EIP-191 prefix
 * ("\x19Ethereum Signed Message:\n32" + hash), which is exactly what the
 * contract's `MessageHashUtils.toEthSignedMessageHash` expects — so the
 * recovered signer matches `consumer` on-chain.
 *
 * @param {`0x${string}`} privateKey - consumer private key
 * @param {`0x${string}`} channelAddr - the PaymentChannel contract address
 * @param {bigint} cumulativeAmount - total USDC owed, in base units
 * @returns {Promise<`0x${string}`>} 65-byte signature
 */
export async function signVoucher(privateKey, channelAddr, cumulativeAmount) {
  const account = privateKeyToAccount(privateKey);
  const hash = voucherHash(channelAddr, cumulativeAmount);
  return account.signMessage({ message: { raw: hash } });
}

/**
 * Recovers the signer of a voucher — for local self-checks before redemption.
 * @param {`0x${string}`} channelAddr
 * @param {bigint} cumulativeAmount
 * @param {`0x${string}`} signature
 * @returns {Promise<`0x${string}`>} recovered signer address
 */
export async function recoverVoucherSigner(channelAddr, cumulativeAmount, signature) {
  const hash = voucherHash(channelAddr, cumulativeAmount);
  return recoverMessageAddress({ message: { raw: hash }, signature });
}

/**
 * Verifies a voucher was signed by `expectedSigner`.
 * @param {`0x${string}`} channelAddr
 * @param {bigint} cumulativeAmount
 * @param {`0x${string}`} signature
 * @param {`0x${string}`} expectedSigner
 * @returns {Promise<boolean>}
 */
export async function verifyVoucher(channelAddr, cumulativeAmount, signature, expectedSigner) {
  const signer = await recoverVoucherSigner(channelAddr, cumulativeAmount, signature);
  return signer.toLowerCase() === expectedSigner.toLowerCase();
}
