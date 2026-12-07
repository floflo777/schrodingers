// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";
import {WOTS} from "../../src/WOTS.sol";
import {Collection} from "../../src/Collection.sol";
import {PunkVault, IPunks} from "../../src/PunkVault.sol";

/// Independent reference implementation of the scheme (written for the audit, no assembly).
abstract contract AuditSigner is Test {
    uint256 internal constant MINT_RAW = 1 << 255;
    uint256 internal constant FOUNDER_RAW = 1 << 254;

    /// a key context derived the way the contract is specified to: chain, deployment, one use.
    /// Written independently of the contract's views so that the tests can compare the two.
    function _dctx(address collection, uint256 raw) internal view returns (bytes32) {
        return keccak256(abi.encode(vm.getChainId(), collection, raw)); // cheatcode read: via-IR may defer a plain block.chainid past vm.chainId()
    }

    /// context of every key a piece receives after its mint
    function _rc(Collection c, uint256 id) internal view returns (bytes32) { return _dctx(address(c), id); }

    function _sk(bytes32 seed, bytes32 ctx, uint256 n, uint256 i) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("audit-sk", seed, ctx, n, i));
    }

    function _chain(bytes32 h, bytes32 ctx, uint256 i, uint256 from, uint256 to) internal pure returns (bytes32) {
        for (uint256 s = from; s < to; ++s) {
            bytes memory pre = new bytes(66);
            for (uint256 k; k < 32; ++k) { pre[k] = h[k]; pre[32 + k] = ctx[k]; }
            pre[64] = bytes1(uint8(i));
            pre[65] = bytes1(uint8(s));
            h = keccak256(pre);
        }
        return h;
    }

    /// same thing, fast path (used by the invariant handler); checked equal to _chain in the WOTS tests
    function _chainFast(bytes32 h, bytes32 ctx, uint256 i, uint256 from, uint256 to) internal pure returns (bytes32) {
        for (uint256 s = from; s < to; ++s) h = keccak256(abi.encodePacked(h, ctx, uint8(i), uint8(s)));
        return h;
    }

    function _key(bytes32 seed, bytes32 ctx, uint256 n) internal pure returns (bytes32) {
        bytes32[67] memory tops;
        for (uint256 i; i < 67; ++i) tops[i] = _chainFast(_sk(seed, ctx, n, i), ctx, i, 0, 15);
        return keccak256(abi.encodePacked(tops));
    }

    function _digits(bytes32 m) internal pure returns (uint256[67] memory d) {
        uint256 c;
        bytes memory b = abi.encodePacked(m);
        for (uint256 i; i < 32; ++i) {
            d[2 * i] = uint8(b[i]) / 16;
            d[2 * i + 1] = uint8(b[i]) % 16;
            c += (15 - d[2 * i]) + (15 - d[2 * i + 1]);
        }
        d[64] = c / 256;
        d[65] = (c / 16) % 16;
        d[66] = c % 16;
    }

    function _sign(bytes32 seed, bytes32 ctx, uint256 n, bytes32 m) internal pure returns (bytes32[67] memory sig) {
        uint256[67] memory d = _digits(m);
        for (uint256 i; i < 67; ++i) sig[i] = _chainFast(_sk(seed, ctx, n, i), ctx, i, 0, d[i]);
    }

    function _mTransfer(Collection c, uint256 id, bytes32 newKey) internal view returns (bytes32) {
        return keccak256(abi.encode(vm.getChainId(), address(c), id, c.keyOf(id), uint8(1), newKey));
    }

    function _mList(Collection c, uint256 id, uint96 pr, address payee, bytes32 next) internal view returns (bytes32) {
        return keccak256(abi.encode(vm.getChainId(), address(c), id, c.keyOf(id), uint8(2), pr, payee, next));
    }

    function _mAccept(Collection c, uint256 id, uint96 minP, address payee, bytes32 next)
        internal view returns (bytes32)
    {
        return keccak256(abi.encode(vm.getChainId(), address(c), id, c.keyOf(id), uint8(3), minP, payee, next));
    }

    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }
}

contract WOTSHarness {
    function fp(bytes32 m, bytes32[67] calldata sig, bytes32 ctx) external pure returns (bytes32) {
        return WOTS.fingerprint(m, sig, ctx);
    }

    /// same call with junk already sitting past the free memory pointer and a canary allocated before
    function fpDirty(bytes32 m, bytes32[67] calldata sig, bytes32 ctx) external pure returns (bytes32 r, bytes32 canaryAfter) {
        bytes32[8] memory canary;
        for (uint256 i; i < 8; ++i) canary[i] = keccak256(abi.encode(i));
        assembly {
            let p := mload(0x40)
            for { let k := 0 } lt(k, 8192) { k := add(k, 32) } { mstore(add(p, k), not(0)) }
        }
        r = WOTS.fingerprint(m, sig, ctx);
        canaryAfter = keccak256(abi.encodePacked(canary));
    }
}

contract MockBmap {
    mapping(uint256 => address) public ownerOf;
    function set(uint256 id, address o) external { ownerOf[id] = o; }
}

/// Port of the parts of CryptoPunksMarket (0xb47e…3BBB) the vault touches, same semantics as the 2017 source.
contract MockPunks {
    struct Offer { bool isForSale; uint256 punkIndex; address seller; uint256 minValue; address onlySellTo; }
    mapping(uint256 => address) public punkIndexToAddress;
    mapping(uint256 => Offer) public punksOfferedForSale;
    mapping(address => uint256) public pendingWithdrawals;

    function assign(uint256 i, address o) external { punkIndexToAddress[i] = o; }

    function offerPunkForSale(uint256 i, uint256 minValue) external {
        require(punkIndexToAddress[i] == msg.sender && i < 10000);
        punksOfferedForSale[i] = Offer(true, i, msg.sender, minValue, address(0));
    }

    function offerPunkForSaleToAddress(uint256 i, uint256 minValue, address to) external {
        require(punkIndexToAddress[i] == msg.sender && i < 10000);
        punksOfferedForSale[i] = Offer(true, i, msg.sender, minValue, to);
    }

    function punkNoLongerForSale(uint256 i) external {
        require(punkIndexToAddress[i] == msg.sender && i < 10000);
        punksOfferedForSale[i] = Offer(false, i, msg.sender, 0, address(0));
    }

    function buyPunk(uint256 i) external payable {
        Offer memory o = punksOfferedForSale[i];
        require(i < 10000 && o.isForSale);
        require(o.onlySellTo == address(0) || o.onlySellTo == msg.sender);
        require(msg.value >= o.minValue);
        require(o.seller == punkIndexToAddress[i]);
        punkIndexToAddress[i] = msg.sender;
        punksOfferedForSale[i] = Offer(false, i, msg.sender, 0, address(0));
        pendingWithdrawals[o.seller] += msg.value;
    }

    function withdraw() external {
        uint256 a = pendingWithdrawals[msg.sender];
        pendingWithdrawals[msg.sender] = 0;
        payable(msg.sender).transfer(a);
    }
}
