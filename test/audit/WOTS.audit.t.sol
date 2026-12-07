// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "./AuditBase.sol";

contract WOTSAuditTest is AuditSigner {
    WOTSHarness h;

    function setUp() public { h = new WOTSHarness(); }

    function _slowKey(bytes32 seed, bytes32 ctx, uint256 n) internal pure returns (bytes32) {
        bytes32[67] memory tops;
        for (uint256 i; i < 67; ++i) tops[i] = _chain(_sk(seed, ctx, n, i), ctx, i, 0, 15);
        return keccak256(abi.encodePacked(tops));
    }

    // ── correctness against the independent byte-by-byte reference ──

    function testFuzz_verifierMatchesReference(bytes32 seed, bytes32 ctx, bytes32 m) public view {
        bytes32[67] memory sig;
        uint256[67] memory d = _digits(m);
        for (uint256 i; i < 67; ++i) sig[i] = _chain(_sk(seed, ctx, 0, i), ctx, i, 0, d[i]);
        assertEq(h.fp(m, sig, ctx), _slowKey(seed, ctx, 0));
        assertEq(_key(seed, ctx, 0), _slowKey(seed, ctx, 0)); // fast reference == slow reference
    }

    function test_checksumExtremes() public view {
        bytes32 seed = keccak256("x"); bytes32 ctx = bytes32(uint256(7));
        bytes32 k = _key(seed, ctx, 0);
        // all-zero message: checksum 960 = 0x3C0, the largest possible, still fits 3 digits
        uint256[67] memory d0 = _digits(bytes32(0));
        assertEq(d0[64], 3); assertEq(d0[65], 12); assertEq(d0[66], 0);
        assertEq(h.fp(bytes32(0), _sign(seed, ctx, 0, bytes32(0)), ctx), k);
        // all-F message: checksum 0, the signature is the 64 chain tops and 3 secret roots
        bytes32 f = bytes32(type(uint256).max);
        uint256[67] memory d1 = _digits(f);
        assertEq(d1[64] + d1[65] + d1[66], 0);
        assertEq(h.fp(f, _sign(seed, ctx, 0, f), ctx), k);
    }

    function testFuzz_digitOrderIsMostSignificantFirst(bytes32 m, uint8 pos) public pure {
        pos = pos % 64;
        uint256[67] memory d = _digits(m);
        assertEq(d[pos], (uint256(m) >> (252 - 4 * uint256(pos))) & 15);
    }

    // ── unforgeability from one signature ──

    /// the Winternitz argument: two different messages can never have every one of the 67 digits of
    /// the second >= the digits of the first (the checksum moves the other way)
    function testFuzz_noMessageDominatesAnother(bytes32 m1, bytes32 m2) public pure {
        vm.assume(m1 != m2);
        uint256[67] memory a = _digits(m1);
        uint256[67] memory b = _digits(m2);
        bool someLower;
        for (uint256 i; i < 67; ++i) if (b[i] < a[i]) someLower = true;
        assertTrue(someLower);
    }

    /// same, on the hardest neighbours: a single digit raised
    function testFuzz_noDominationSingleDigitRaise(bytes32 m1, uint8 pos, uint8 up) public pure {
        pos = pos % 64;
        uint256 shift = 252 - 4 * uint256(pos);
        uint256 dOld = (uint256(m1) >> shift) & 15;
        vm.assume(dOld < 15);
        uint256 dNew = dOld + 1 + (uint256(up) % (15 - dOld));
        bytes32 m2 = bytes32((uint256(m1) & ~(uint256(15) << shift)) | (dNew << shift));
        uint256[67] memory a = _digits(m1);
        uint256[67] memory b = _digits(m2);
        bool someLower;
        for (uint256 i = 64; i < 67; ++i) if (b[i] < a[i]) someLower = true;
        assertTrue(someLower, "checksum did not go down");
    }

    function testFuzz_signatureDoesNotVerifyOtherMessage(bytes32 seed, bytes32 ctx, bytes32 m, bytes32 m2) public view {
        vm.assume(m != m2);
        bytes32 k = _key(seed, ctx, 0);
        assertTrue(h.fp(m2, _sign(seed, ctx, 0, m), ctx) != k);
    }

    /// attacker advances the chains he can (digits raised) and leaves the others: still rejected
    function testFuzz_advanceAttackRejected(bytes32 seed, bytes32 ctx, bytes32 m, bytes32 m2) public view {
        vm.assume(m != m2);
        bytes32 k = _key(seed, ctx, 0);
        bytes32[67] memory sig = _sign(seed, ctx, 0, m);
        uint256[67] memory a = _digits(m);
        uint256[67] memory b = _digits(m2);
        for (uint256 i; i < 67; ++i) if (b[i] > a[i]) sig[i] = _chainFast(sig[i], ctx, i, a[i], b[i]);
        assertTrue(h.fp(m2, sig, ctx) != k);
    }

    // ── domain separation ──

    function testFuzz_contextBinding(bytes32 seed, bytes32 ctx, bytes32 ctx2, bytes32 m) public view {
        vm.assume(ctx != ctx2);
        bytes32 k = _key(seed, ctx, 0);
        assertTrue(h.fp(m, _sign(seed, ctx, 0, m), ctx2) != k);
    }

    function testFuzz_chainIndexBinding(bytes32 seed, bytes32 ctx, bytes32 m, uint8 i, uint8 j) public view {
        i = i % 67; j = j % 67;
        vm.assume(i != j);
        bytes32 k = _key(seed, ctx, 0);
        bytes32[67] memory sig = _sign(seed, ctx, 0, m);
        (sig[i], sig[j]) = (sig[j], sig[i]);
        assertTrue(h.fp(m, sig, ctx) != k);
    }

    /// a value at step s of a chain is not a valid value at another step of the same chain
    function test_stepBinding() public pure {
        bytes32 x = keccak256("x"); bytes32 ctx = bytes32(uint256(1));
        assertTrue(_chain(x, ctx, 0, 0, 1) != _chain(x, ctx, 0, 1, 2));
        assertTrue(_chain(x, ctx, 0, 3, 4) != _chain(x, ctx, 1, 3, 4));
    }

    // ── the assembly ──

    function testFuzz_assemblyIgnoresDirtyMemoryAndKeepsNeighbours(bytes32 seed, bytes32 ctx, bytes32 m) public view {
        bytes32[67] memory sig = _sign(seed, ctx, 0, m);
        (bytes32 r, bytes32 canaryAfter) = h.fpDirty(m, sig, ctx);
        assertEq(r, _key(seed, ctx, 0));
        bytes32[8] memory canary;
        for (uint256 i; i < 8; ++i) canary[i] = keccak256(abi.encode(i));
        assertEq(canaryAfter, keccak256(abi.encodePacked(canary)));
    }

    function test_gasBounds() public {
        bytes32 seed = keccak256("g"); bytes32 ctx = bytes32(uint256(3));
        bytes32[67] memory s0 = _sign(seed, ctx, 0, bytes32(0));
        uint256 g = gasleft(); h.fp(bytes32(0), s0, ctx); uint256 worst = g - gasleft();
        emit log_named_uint("fingerprint gas, worst-ish (m = 0, 960+ hashes)", worst);
        assertLt(worst, 400_000);
    }

    // ── what two signatures from one key give an attacker (consequence of findings F3 / F4) ──

    /// Two signatures under the same key over two messages: the attacker gets, per chain, the lower of
    /// the two revealed positions, and signs a third message that neither signature covers.
    function test_PoC_twoSignaturesFromOneKeyAllowForgery() public view {
        bytes32 seed = keccak256("victim"); bytes32 ctx = bytes32(uint256(42));
        bytes32 k = _key(seed, ctx, 0);
        bytes32 m1 = 0x00000000000000000000000000000000ffffffffffffffffffffffffffffffff;
        bytes32 m2 = 0xffffffffffffffffffffffffffffffff00000000000000000000000000000000;
        bytes32 m3 = 0x0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f; // never signed
        bytes32[67] memory s1 = _sign(seed, ctx, 0, m1);
        bytes32[67] memory s2 = _sign(seed, ctx, 0, m2);
        uint256[67] memory d1 = _digits(m1);
        uint256[67] memory d2 = _digits(m2);
        uint256[67] memory d3 = _digits(m3);
        bytes32[67] memory forged;
        for (uint256 i; i < 67; ++i) {
            // attacker only uses public material: s1, s2 and the hash function
            if (d1[i] <= d2[i]) { assertGe(d3[i], d1[i]); forged[i] = _chainFast(s1[i], ctx, i, d1[i], d3[i]); }
            else { assertGe(d3[i], d2[i]); forged[i] = _chainFast(s2[i], ctx, i, d2[i], d3[i]); }
        }
        assertEq(h.fp(m3, forged, ctx), k, "forgery accepted");
    }
}
