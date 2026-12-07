// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Winternitz one-time signature over keccak256 (w = 16, 64 message digits + 3 checksum digits).
/// A key is 67 hash chains of length 15. Its fingerprint is the hash of the 67 chain tops.
/// Every hash is bound to a context, a chain index and a step, so a key made for one
/// context cannot be used, or even accidentally reused, in another.
library WOTS {
    uint256 internal constant CHAINS = 67;

    /// @return the fingerprint of the key that produced `sig` over `m` in context `ctx`
    function fingerprint(bytes32 m, bytes32[67] calldata sig, bytes32 ctx) internal pure returns (bytes32) {
        bytes32[67] memory tops;
        uint256 checksum;
        unchecked {
            for (uint256 i; i < 64; ++i) {
                uint256 d = (uint256(m) >> (252 - 4 * i)) & 15;
                checksum += 15 - d;
                tops[i] = _walk(sig[i], ctx, i, d);
            }
            // checksum <= 960 fits in 3 base-16 digits
            for (uint256 j; j < 3; ++j) {
                uint256 d = (checksum >> (8 - 4 * j)) & 15;
                tops[64 + j] = _walk(sig[64 + j], ctx, 64 + j, d);
            }
        }
        return keccak256(abi.encodePacked(tops));
    }

    /// @dev hashes `h` from step `from` up to step 15 along chain `i`
    function _walk(bytes32 h, bytes32 ctx, uint256 i, uint256 from) private pure returns (bytes32) {
        assembly ("memory-safe") {
            let p := mload(0x40)
            mstore(add(p, 32), ctx)
            mstore8(add(p, 64), i)
            for { let s := from } lt(s, 15) { s := add(s, 1) } {
                mstore(p, h)
                mstore8(add(p, 65), s)
                h := keccak256(p, 66)
            }
        }
        return h;
    }
}
