// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "./AuditBase.sol";

contract Rejector { receive() external payable { revert(); } }

contract Reenterer {
    Collection c; uint256 public hits;
    constructor(Collection c_) { c = c_; }
    function go() external { c.withdraw(); }
    receive() external payable { ++hits; if (hits < 3) c.withdraw(); }
}

/// mints from a contract whose receive() behaves as told: refuse, burn all gas, or reenter the Collection
contract RefundProbe {
    Collection c;
    uint256 public mode;       // 0 accept, 1 revert, 2 burn all gas, 3 reenter
    uint256 public received;   // wei that reached receive() and stayed
    bool busy;
    constructor(Collection c_) { c = c_; }
    function set(uint256 m) external { mode = m; }
    function mint(bytes32 key) external payable returns (uint256) { return c.mint{value: msg.value}(key); }
    function pull() external { c.withdraw(); }
    receive() external payable {
        if (mode == 1) revert();
        if (mode == 2) { while (true) {} }
        if (mode == 3 && !busy) {
            busy = true;
            // everything a hostile minter could try from inside the refund, with whatever gas it was given
            try c.withdraw() {} catch {}
            try c.mint{value: msg.value}(bytes32(uint256(0xbeef))) {} catch {}
            try c.bid{value: msg.value}(0, bytes32(uint256(0xbeef))) {} catch {}
            try c.buy{value: msg.value}(0, bytes32(uint256(0xbeef))) {} catch {}
            busy = false;
        }
    }
}

contract CollectionFuzzTest is AuditSigner {
    Collection c;
    MockBmap bmap;
    address vault = address(0xBA5E);
    bytes32 constant ALICE = keccak256("alice");
    bytes32 constant BOB = keccak256("bob");
    address alice = address(0xA11CE);
    address payee = address(0xCAFE);
    uint256 t0;

    function setUp() public {
        bmap = new MockBmap();
        c = new Collection(vault, address(bmap), 2, 0, bytes32(0), 0);
        t0 = vm.getBlockTimestamp();
        vm.deal(alice, 1000 ether);
    }

    function _mint() internal returns (uint256 id, bytes32 ctx) {
        ctx = c.mintContext(alice);
        vm.prank(alice);
        id = c.mint{value: 1 ether}(_key(ALICE, ctx, 0));
    }

    // ── price: target pace ──

    uint256 constant DAY = 24 hours;
    uint256 constant PACE = 0.02 ether;
    uint256 constant DBL = 150;

    /// independent formula: ahead = minted - elapsed * supply / DAY (in mints, real number);
    /// price = PACE * 2^(ahead / DBL), linear between powers of two, clamped to [0, 1 ether]
    function _ref(uint256 minted, uint256 elapsed, uint256 supply) internal pure returns (uint256 p) {
        uint256 unit = DBL * DAY;
        uint256 have = minted * DAY;
        uint256 due = elapsed * supply;
        if (have >= due) {
            uint256 a = have - due;
            uint256 q = a / unit;
            if (q >= 6) return 1 ether;
            p = PACE * 2 ** q;
            p += p * (a % unit) / unit;
        } else {
            uint256 b = due - have;                 // behind
            uint256 q = (b + unit - 1) / unit;      // halvings, rounded up
            if (q >= 64) return 0;
            uint256 r = q * unit - b;               // climb back from the lower power of two
            p = PACE / 2 ** q;
            p += p * r / unit;
        }
        if (p > 1 ether) p = 1 ether;
    }

    function _setMinted(uint256 n) internal { vm.store(address(c), bytes32(uint256(1)), bytes32(n)); }

    function test_priceConstants() public view {
        assertEq(c.MAX_PRICE(), 1 ether);
        assertEq(c.TARGET_DURATION(), DAY);
        assertEq(c.PACE_PRICE(), PACE);
        assertEq(c.DOUBLING(), DBL);
        assertEq(c.MINT_WINDOW(), 48 hours);
        assertEq(c.price(), PACE);                  // on pace at the opening
        assertTrue(c.mintOpen());
    }

    function testFuzz_priceMatchesReference(uint256 minted, uint256 elapsed) public {
        minted = bound(minted, 0, c.publicSupply());
        elapsed = bound(elapsed, 0, 400 days);
        _setMinted(minted);
        skip(elapsed);
        uint256 p = c.price();
        assertEq(p, _ref(minted, elapsed, c.publicSupply()));
        assertLe(p, 1 ether);
    }

    function testFuzz_timeNeverRaisesPrice(uint256 minted, uint32 a, uint32 b) public {
        _setMinted(bound(minted, 0, c.publicSupply()));
        (uint256 x, uint256 y) = a < b ? (uint256(a), uint256(b)) : (uint256(b), uint256(a));
        vm.warp(t0 + x); uint256 px = c.price();
        vm.warp(t0 + y); uint256 py = c.price();
        assertLe(py, px);
    }

    function testFuzz_mintNeverLowersPrice(uint256 minted, uint32 dt) public {
        minted = bound(minted, 0, c.publicSupply() - 1);
        _setMinted(minted); skip(dt);
        uint256 p0 = c.price();
        _setMinted(minted + 1);
        uint256 p1 = c.price();
        assertGe(p1, p0);
        assertLe(p1 - p0, p0 / DBL + 1);            // one mint moves the price by at most 1/150 of itself: no jump
    }

    /// across a whole doubling, second by second: continuous, no step at the powers of two
    function test_priceContinuousEverySecond() public {
        uint256 step = DBL * DAY / c.publicSupply() + 1; // seconds for the schedule to move one doubling, about 25 min
        uint256 prev = c.price();
        for (uint256 t = 1; t <= 3 * step; ++t) {
            vm.warp(t0 + t); uint256 p = c.price();
            assertLe(p, prev); assertLe(prev - p, prev / 1000 + 1); prev = p;
        }
    }

    function test_priceLimits() public {
        _setMinted(c.publicSupply());
        assertEq(c.price(), 1 ether);               // far ahead: capped
        _setMinted(0);
        skip(DAY);                                   // a day with no mint: 9998 behind, 66 halvings
        assertEq(c.price(), 0);
        vm.prank(alice); c.mint{value: 0}(bytes32(uint256(1)));  // free mint works
        assertEq(vault.balance, 0);
    }

    function test_priceDoesNotRevertFarFuture() public {
        vm.warp(type(uint64).max);
        assertEq(c.price(), 0);
        vm.warp(type(uint256).max / 1e6);
        assertEq(c.price(), 0);
    }

    function test_mintClosesAfterWindow() public {
        vm.warp(t0 + 48 hours - 1);
        vm.prank(alice); c.mint{value: 1 ether}(bytes32(uint256(1)));
        vm.warp(t0 + 48 hours);
        assertFalse(c.mintOpen());
        vm.prank(alice); vm.expectRevert(bytes("closed")); c.mint{value: 1 ether}(bytes32(uint256(2)));
    }

    function test_oneMintPerTransaction() public {
        BatchMinter b = new BatchMinter();
        vm.deal(address(b), 10 ether);
        vm.expectRevert(); b.two(c);
        b.one(c);                                   // a single mint from the same contract is fine
        assertEq(c.publicMinted(), 1);
    }

    /// a mint charges exactly the price, sends it to the vault and returns the rest at once
    function testFuzz_mintAccounting(uint32 dt, uint96 extra) public {
        dt = uint32(bound(dt, 0, 48 hours - 1));
        skip(dt);
        uint256 p = c.price();
        vm.deal(alice, p + extra);
        if (p > 0) { vm.prank(alice); vm.expectRevert(bytes("price")); c.mint{value: p - 1}(bytes32(uint256(1))); }
        vm.prank(alice); c.mint{value: p + extra}(bytes32(uint256(1)));
        assertEq(vault.balance, p);
        assertEq(alice.balance, extra);
        assertEq(c.pendingWithdrawals(alice), 0);
        assertEq(address(c).balance, 0);
        assertGe(c.price(), p);
    }

    function test_soldOut() public {
        _setMinted(c.publicSupply());
        vm.prank(alice); vm.expectRevert(bytes("sold out")); c.mint{value: 1 ether}(bytes32(uint256(1)));
    }

    // ── refund of the excess ──

    /// a minter that refuses the refund is credited instead, and the mint is not blocked
    function test_refundRefusedFallsBackToPull() public {
        RefundProbe r = new RefundProbe(c);
        r.set(1);
        vm.deal(address(this), 10 ether);
        uint256 id = r.mint{value: 3 ether}(bytes32(uint256(9)));
        assertEq(c.keyOf(id), bytes32(uint256(9)));
        assertEq(vault.balance, 0.02 ether);
        assertEq(c.pendingWithdrawals(address(r)), 2.98 ether);
        assertEq(address(c).balance, 2.98 ether);
        r.set(0); r.pull();
        assertEq(address(r).balance, 2.98 ether);
        assertEq(address(c).balance, 0);
    }

    /// a minter that burns everything it is given costs the transaction 30,000 gas and no more
    function test_refundGasIsCapped() public {
        RefundProbe r = new RefundProbe(c);
        r.set(2);
        vm.deal(address(this), 10 ether);
        uint256 g = gasleft();
        r.mint{value: 3 ether}(bytes32(uint256(9)));
        uint256 used = g - gasleft();
        emit log_named_uint("mint gas with a refund that burns its whole stipend", used);
        assertLt(used, 300_000);
        assertEq(c.pendingWithdrawals(address(r)), 2.98 ether);
        assertEq(address(c).balance, 2.98 ether);
    }

    /// reentering from the refund (withdraw, mint, bid, buy) gains nothing: what the minter ends up with,
    /// in hand or as a pull balance, is exactly what it was owed, and the Collection holds exactly what it owes
    function testFuzz_refundReentrancyConserves(uint96 extra, uint96 prior, uint96 standingBid) public {
        extra = uint96(bound(extra, 1, 50 ether));
        prior = uint96(bound(prior, 0, 50 ether));
        standingBid = uint96(bound(standingBid, 1, 50 ether));
        // piece 0 exists, is listed, and carries somebody else's bid: there is ETH in the contract to go after
        (uint256 id, bytes32 ctx) = _mint();
        RefundProbe r = new RefundProbe(c);
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        c.list(id, 1 ether, address(r), next, _sign(ALICE, ctx, 0, _mList(c, id, 1 ether, address(r), next)));
        address bidder = address(0xB1D); vm.deal(bidder, standingBid);
        vm.prank(bidder); c.bid{value: standingBid}(id, bytes32(uint256(5)));
        // the probe is also owed `prior` from an earlier refused refund
        vm.deal(address(this), uint256(prior) + extra + 2 ether);
        if (prior > 0) { r.set(1); r.mint{value: c.price() + prior}(bytes32(uint256(7))); }
        assertEq(c.pendingWithdrawals(address(r)), prior);
        uint256 vaultBefore = vault.balance;
        r.set(3);
        uint256 p = c.price();
        r.mint{value: p + extra}(bytes32(uint256(8)));
        // conservation, whichever of the reentrant calls got through with 30,000 gas
        uint256 held = address(r).balance + c.pendingWithdrawals(address(r));
        (address bb, uint96 bamt,,) = c.bids(id);
        uint256 rBid = bb == address(r) ? bamt : 0;
        uint256 otherBid = bb == address(r) ? 0 : bamt;
        assertEq(c.keyOf(id), next, "the listed piece did not move");
        assertEq(held + rBid, uint256(prior) + extra, "minter got exactly what it was owed");
        assertEq(vault.balance, vaultBefore + p);
        assertEq(address(c).balance, c.pendingWithdrawals(address(r)) + c.pendingWithdrawals(bidder) + rBid + otherBid);
        assertEq(c.pendingWithdrawals(bidder) + otherBid, standingBid, "the bystander's bid is whole");
    }

    /// the refund goes to msg.sender, never to tx.origin or to a third party, and a plain account gets it at once
    function testFuzz_refundConservation(uint32 dt, uint96 value) public {
        skip(bound(dt, 0, 48 hours - 1));
        uint256 p = c.price();
        value = uint96(bound(value, p, p + 100 ether));
        address m = address(0x7777);
        vm.deal(m, value);
        vm.prank(m, address(0x9999));
        c.mint{value: value}(bytes32(uint256(3)));
        assertEq(m.balance, uint256(value) - p);
        assertEq(address(0x9999).balance, 0);
        assertEq(vault.balance, p);
        assertEq(address(c).balance, 0);
    }

    function test_mintRevertsIfVaultRejects() public {
        Rejector r = new Rejector();
        Collection c2 = new Collection(address(r), address(bmap), 0, 0, bytes32(0), 0);
        vm.prank(alice); vm.expectRevert(bytes("vault")); c2.mint{value: 1 ether}(bytes32(uint256(1)));
    }

    // ── reserves ──

    function test_bmapReserveCapAndSupplySplit() public {
        for (uint256 i; i < 3; ++i) bmap.set(i, alice);
        vm.startPrank(alice);
        c.claimBmap(0, bytes32(uint256(11)));
        c.claimBmap(1, bytes32(uint256(12)));
        vm.expectRevert(bytes("reserve empty")); c.claimBmap(2, bytes32(uint256(13)));
        vm.expectRevert(bytes("key")); c.mint{value: 1 ether}(bytes32(uint256(11))); // same minter, same context
        vm.expectRevert(bytes("key")); c.mint{value: 1 ether}(bytes32(0));
        vm.stopPrank();
        assertEq(c.totalSupply(), 2);
        assertTrue(c.mintKeyUsed(c.mintContext(alice), bytes32(uint256(11))));
        assertFalse(c.mintKeyUsed(c.mintContext(payee), bytes32(uint256(11))));       // per context, not collection-wide
    }

    function testFuzz_founderProofCannotBeForged(uint256 slot, bytes32 key, bytes32[] calldata proof) public {
        bytes32 k0 = keccak256("k0"); bytes32 k1 = keccak256("k1"); bytes32 k2 = keccak256("k2");
        bytes32 l0 = keccak256(abi.encodePacked(uint256(0), k0));
        bytes32 l1 = keccak256(abi.encodePacked(uint256(1), k1));
        bytes32 l2 = keccak256(abi.encodePacked(uint256(2), k2));
        bytes32 root = _pair(_pair(l0, l1), l2);
        Collection f = new Collection(vault, address(bmap), 0, 3, root, 0);
        vm.assume(!(slot == 0 && key == k0) && !(slot == 1 && key == k1) && !(slot == 2 && key == k2));
        vm.expectRevert(); f.claimFounder(slot, key, proof);
        // an inner node replayed as a leaf: slot would have to be a hash, rejected by the range check
        bytes32 a = l0 < l1 ? l0 : l1; bytes32 b = l0 < l1 ? l1 : l0;
        bytes32[] memory p = new bytes32[](1); p[0] = l2;
        vm.expectRevert(bytes("slot")); f.claimFounder(uint256(a), b, p);
        // genuine claims at two different depths
        bytes32[] memory p0 = new bytes32[](2); p0[0] = l1; p0[1] = l2; f.claimFounder(0, k0, p0);
        bytes32[] memory p2 = new bytes32[](1); p2[0] = _pair(l0, l1); f.claimFounder(2, k2, p2);
        vm.expectRevert(bytes("slot")); f.claimFounder(2, k2, p2);
    }

    // ── signatures at the Collection level: nothing a relayer changes survives ──

    function testFuzz_transferParamsBound(uint256 otherId, bytes32 otherKey) public {
        (uint256 id, bytes32 ctx) = _mint();
        vm.prank(alice); c.mint{value: 2 ether}(_key(ALICE, ctx, 1)); // a second piece, same minter, same context
        bytes32 to = _key(BOB, _rc(c, id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _mTransfer(c, id, to));
        vm.assume(otherKey != to);
        vm.expectRevert(); c.transfer(id, otherKey, sig);
        otherId = bound(otherId, 1, 5);
        vm.expectRevert(); c.transfer(otherId, to, sig);       // incl. the sibling piece sharing the mint context
        // not usable as another action
        vm.expectRevert(); c.list(id, 1, payee, to, sig);
        vm.expectRevert(); c.acceptBid(id, 0, payee, to, sig);
        // other chain, other contract
        vm.chainId(1); vm.expectRevert(bytes("signature")); c.transfer(id, to, sig);
        vm.chainId(31337); // forge default, the id the message was built with
        c.transfer(id, to, sig);
        vm.expectRevert(); c.transfer(id, to, sig);
    }

    function testFuzz_listParamsBound(uint96 pr, uint96 pr2, address payee2, bytes32 next2) public {
        (uint256 id, bytes32 ctx) = _mint();
        pr = uint96(bound(pr, 1, type(uint96).max));
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _mList(c, id, pr, payee, next));
        if (pr2 != pr) { vm.expectRevert(); c.list(id, pr2, payee, next, sig); }
        if (payee2 != payee) { vm.expectRevert(); c.list(id, pr, payee2, next, sig); }
        if (next2 != next) { vm.expectRevert(); c.list(id, pr, payee, next2, sig); }
        c.list(id, pr, payee, next, sig);
        (address lp, uint96 lpr) = c.listings(id);
        assertEq(lp, payee); assertEq(lpr, pr);
        vm.expectRevert(); c.list(id, pr, payee, next, sig);
    }

    function testFuzz_acceptParamsBound(uint96 min2, address payee2, bytes32 next2) public {
        (uint256 id, bytes32 ctx) = _mint();
        address bidder = address(0xB1D); vm.deal(bidder, 10 ether);
        vm.prank(bidder); c.bid{value: 2 ether}(id, _key(BOB, _rc(c, id), 0));
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _mAccept(c, id, 2 ether, payee, next));
        if (min2 != 2 ether) { vm.expectRevert(); c.acceptBid(id, min2, payee, next, sig); }
        if (payee2 != payee) { vm.expectRevert(); c.acceptBid(id, 2 ether, payee2, next, sig); }
        if (next2 != next) { vm.expectRevert(); c.acceptBid(id, 2 ether, payee, next2, sig); }
        // an acceptance is not a listing and the reverse, although they now carry the same field types
        vm.expectRevert(bytes("signature")); c.list(id, 2 ether, payee, next, sig);
        c.acceptBid(id, 2 ether, payee, next, sig);
        assertEq(c.pendingWithdrawals(payee), 2 ether);
        assertEq(c.keyOf(id), _key(BOB, _rc(c, id), 0));
    }

    function test_listSignatureIsNotAnAcceptance() public {
        (uint256 id, bytes32 ctx) = _mint();
        address bidder = address(0xB1D); vm.deal(bidder, 10 ether);
        vm.prank(bidder); c.bid{value: 2 ether}(id, _key(BOB, _rc(c, id), 0));
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _mList(c, id, 1 ether, payee, next));
        vm.expectRevert(bytes("signature")); c.acceptBid(id, 1 ether, payee, next, sig);
    }

    // ── context views against what the contract really checks ──

    function test_contextViewsMatchReferenceAndUse() public {
        assertEq(c.mintContext(alice), _dctx(address(c), MINT_RAW | uint160(alice)));
        assertEq(c.founderContext(3), _dctx(address(c), FOUNDER_RAW | 3));
        assertEq(c.receivingContext(5), _dctx(address(c), 5));
        (uint256 id, bytes32 ctx) = _mint();
        assertEq(c.signingContext(id), ctx);                 // before the first move: the minter's context
        assertEq(c.mintCtx(id), ctx);
        assertTrue(c.receivingContext(id) != ctx);
        // a key built for signingContext signs; after the move signingContext equals receivingContext
        bytes32 to = _key(BOB, c.receivingContext(id), 0);
        c.transfer(id, to, _sign(ALICE, c.signingContext(id), 0, _mTransfer(c, id, to)));
        assertEq(c.signingContext(id), c.receivingContext(id));
        assertEq(c.mintCtx(id), bytes32(0));
        bytes32 to2 = _key(ALICE, c.receivingContext(id), 0);
        c.transfer(id, to2, _sign(BOB, c.signingContext(id), 0, _mTransfer(c, id, to2)));
        assertEq(c.keyOf(id), to2);
    }

    /// the three families of contexts never collide, whatever the minter, the slot or the piece
    function testFuzz_contextDomainsDisjoint(address minter, uint256 slot, uint256 id) public view {
        slot = bound(slot, 0, 9999); id = bound(id, 0, 9999);
        bytes32 a = c.mintContext(minter); bytes32 b = c.founderContext(slot); bytes32 d = c.receivingContext(id);
        assertTrue(a != b && a != d && b != d);
        assertEq(a, _dctx(address(c), MINT_RAW | uint160(minter)));
        assertEq(b, _dctx(address(c), FOUNDER_RAW | slot));
        assertEq(d, _dctx(address(c), id));
    }

    /// a key built for the wrong one of the two contexts never signs
    function test_wrongContextNeverSigns() public {
        (uint256 id, bytes32 ctx) = _mint();
        bytes32 to = _key(BOB, _rc(c, id), 0);
        bytes32[67] memory bad = _sign(ALICE, _rc(c, id), 0, _mTransfer(c, id, to));
        vm.expectRevert(bytes("signature")); c.transfer(id, to, bad);
        bytes32[67] memory legacy = _sign(ALICE, bytes32(MINT_RAW | uint160(alice)), 0, _mTransfer(c, id, to));
        vm.expectRevert(bytes("signature")); c.transfer(id, to, legacy);   // the pre-fix, deployment-free context
        c.transfer(id, to, _sign(ALICE, ctx, 0, _mTransfer(c, id, to)));
    }

    // ── per-context mint keys ──

    function testFuzz_mintKeyPerContext(bytes32 key, address other) public {
        vm.assume(key != 0 && other != alice && other.code.length == 0 && uint160(other) > 0xffff);
        vm.deal(other, 10 ether);
        vm.prank(alice); uint256 a = c.mint{value: 1 ether}(key);
        vm.prank(other); uint256 b = c.mint{value: 1 ether}(key);            // someone else may use the same fingerprint
        vm.prank(alice); vm.expectRevert(bytes("key")); c.mint{value: 1 ether}(key);
        bmap.set(0, alice);
        vm.prank(alice); vm.expectRevert(bytes("key")); c.claimBmap(0, key);  // BMAP claims share the minter's context
        assertEq(c.mintCtx(a), c.mintContext(alice));
        assertEq(c.mintCtx(b), c.mintContext(other));
        assertTrue(c.mintKeyUsed(c.mintContext(alice), key) && c.mintKeyUsed(c.mintContext(other), key));
    }

    function testFuzz_garbageSignatureRejected(bytes32 r, bytes32 newKey) public {
        (uint256 id,) = _mint();
        bytes32[67] memory sig;
        for (uint256 i; i < 67; ++i) sig[i] = keccak256(abi.encode(r, i));
        vm.expectRevert(); c.transfer(id, newKey, sig);
    }

    function test_unmintedPieceCannotBeTouched() public {
        bytes32[67] memory sig;
        vm.expectRevert(bytes("no piece")); c.transfer(0, bytes32(uint256(1)), sig);
        vm.expectRevert(bytes("no piece")); c.bid{value: 1}(0, bytes32(uint256(1)));
        vm.expectRevert(bytes("not listed")); c.buy{value: 1}(0, bytes32(uint256(1)));
        vm.expectRevert(bytes("no piece")); c.image(0);
    }

    // ── market ──

    function test_bidBoundaryUint96() public {
        (uint256 id,) = _mint();
        address whale = address(0x3A1E); vm.deal(whale, type(uint128).max);
        vm.startPrank(whale);
        vm.expectRevert(bytes("bid")); c.bid{value: uint256(type(uint96).max) + 1}(id, bytes32(uint256(5)));
        c.bid{value: type(uint96).max}(id, bytes32(uint256(5)));
        (, uint96 amt,,) = c.bids(id);
        assertEq(amt, type(uint96).max);
        // nobody can outbid the maximum, but the bidder can still leave and get everything back
        vm.expectRevert(bytes("bid")); c.bid{value: uint256(type(uint96).max) + 1}(id, bytes32(uint256(6)));
        vm.expectRevert(bytes("bid")); c.bid{value: type(uint96).max}(id, bytes32(uint256(6)));
        uint256 b = whale.balance;
        skip(1 hours);
        c.withdrawBid(id); c.withdraw();
        assertEq(whale.balance, b + type(uint96).max);
        vm.stopPrank();
    }

    /// a new bid must be at least 5% above the standing one (and strictly above it when 5% rounds to zero)
    function testFuzz_bidRules(uint96 a, uint96 b) public {
        (uint256 id,) = _mint();
        a = uint96(bound(a, 1, 100 ether)); b = uint96(bound(b, 0, 200 ether));
        address x = address(0x111); address y = address(0x222);
        vm.deal(x, a); vm.deal(y, b);
        vm.prank(x); c.bid{value: a}(id, bytes32(uint256(5)));
        bool enough = uint256(b) * 20 >= uint256(a) * 20 + a - (a % 20) && b > a;   // b >= a + floor(a / 20), b > a
        assertEq(enough, b > a && b >= uint256(a) + a / 20);
        vm.prank(y);
        if (!enough) {
            vm.expectRevert(bytes("bid")); c.bid{value: b}(id, bytes32(uint256(6)));
            (address sb, uint96 sa,,) = c.bids(id); assertEq(sb, x); assertEq(sa, a);
        } else {
            c.bid{value: b}(id, bytes32(uint256(6)));
            assertEq(c.pendingWithdrawals(x), a);            // the outbid bidder is paid back at once, no lock on that
            vm.prank(x); vm.expectRevert(bytes("not bidder")); c.withdrawBid(id);
            vm.prank(x); c.withdraw(); assertEq(x.balance, a);
        }
        // key rules: zero key, current key
        bytes32 cur = c.keyOf(id);
        vm.deal(x, 400 ether);
        vm.startPrank(x);
        vm.expectRevert(bytes("key")); c.bid{value: 300 ether}(id, bytes32(0));
        vm.expectRevert(bytes("key")); c.bid{value: 300 ether}(id, cur);
        vm.stopPrank();
    }

    function test_bidIncrementBoundaries() public {
        (uint256 id,) = _mint();
        vm.deal(address(this), 1000 ether);
        vm.expectRevert(bytes("bid")); c.bid{value: 0}(id, bytes32(uint256(5)));     // no zero bid
        c.bid{value: 1}(id, bytes32(uint256(5)));                                    // dust is allowed…
        vm.expectRevert(bytes("bid")); c.bid{value: 1}(id, bytes32(uint256(6)));
        c.bid{value: 2}(id, bytes32(uint256(6)));                                    // …and costs one wei more to displace
        c.bid{value: 19}(id, bytes32(uint256(7)));
        vm.expectRevert(bytes("bid")); c.bid{value: 19}(id, bytes32(uint256(8)));    // 5% of 19 rounds to zero: still strictly more
        c.bid{value: 20}(id, bytes32(uint256(8)));
        vm.expectRevert(bytes("bid")); c.bid{value: 20}(id, bytes32(uint256(9)));
        c.bid{value: 21}(id, bytes32(uint256(9)));
        c.bid{value: 100 ether}(id, bytes32(uint256(10)));
        vm.expectRevert(bytes("bid")); c.bid{value: 105 ether - 1}(id, bytes32(uint256(11)));
        c.bid{value: 105 ether}(id, bytes32(uint256(11)));
        assertEq(address(c).balance, 105 ether + c.pendingWithdrawals(address(this)));
    }

    /// a bid cannot leave before BID_LOCK, can always leave after, and each bid has its own clock
    function testFuzz_bidLock(uint32 wait, uint32 wait2) public {
        (uint256 id,) = _mint();
        wait = uint32(bound(wait, 0, 3 hours)); wait2 = uint32(bound(wait2, 0, 3 hours));
        address x = address(0x111); address y = address(0x222);
        vm.deal(x, 10 ether); vm.deal(y, 10 ether);
        vm.prank(x); c.bid{value: 1 ether}(id, bytes32(uint256(5)));
        (,,, uint256 placed) = c.bids(id);
        assertEq(placed, vm.getBlockTimestamp());
        skip(wait);
        vm.prank(y); vm.expectRevert(bytes("not bidder")); c.withdrawBid(id);        // never somebody else's bid
        if (wait < 1 hours) {
            vm.prank(x); vm.expectRevert(bytes("locked")); c.withdrawBid(id);
            // being outbid frees the first bidder at once, and the new bid starts its own hour
            vm.prank(y); c.bid{value: 2 ether}(id, bytes32(uint256(6)));
            vm.prank(x); c.withdraw(); assertEq(x.balance, 10 ether);
            skip(wait2);
            vm.prank(y);
            if (wait2 < 1 hours) { vm.expectRevert(bytes("locked")); c.withdrawBid(id); }
            else { c.withdrawBid(id); vm.prank(y); c.withdraw(); assertEq(y.balance, 10 ether); }
        } else {
            vm.prank(x); c.withdrawBid(id);
            vm.prank(x); c.withdraw(); assertEq(x.balance, 10 ether);
            (address nb, uint96 na, bytes32 nk, uint256 nt) = c.bids(id);
            assertEq(nb, address(0)); assertEq(na, 0); assertEq(nk, bytes32(0)); assertEq(nt, 0);
        }
    }

    /// nothing but the bidder's own bid sets or moves the lock: a move of the piece or a far-future clock changes nothing
    function test_bidLockCannotBeExtendedOrMadePermanent() public {
        (uint256 id, bytes32 ctx) = _mint();
        address x = address(0x111); vm.deal(x, 10 ether);
        vm.prank(x); c.bid{value: 1 ether}(id, bytes32(uint256(5)));
        uint256 placed = vm.getBlockTimestamp();
        bytes32 k1 = _key(ALICE, _rc(c, id), 0);
        c.transfer(id, k1, _sign(ALICE, ctx, 0, _mTransfer(c, id, k1)));            // the piece moves under the bid
        bytes32 k2 = _key(ALICE, _rc(c, id), 1);
        c.list(id, 5 ether, payee, k2, _sign(ALICE, _rc(c, id), 0, _mList(c, id, 5 ether, payee, k2)));
        vm.deal(address(this), 1 ether);
        vm.expectRevert(bytes("bid")); c.bid{value: 1 ether}(id, bytes32(uint256(6))); // a failed outbid changes nothing
        (,,, uint256 t) = c.bids(id); assertEq(t, placed);
        vm.warp(placed + 1 hours - 1);
        vm.prank(x); vm.expectRevert(bytes("locked")); c.withdrawBid(id);
        vm.warp(placed + 1 hours);
        vm.prank(x); c.withdrawBid(id);
        // a bid placed at the end of time is not locked by an overflow either
        vm.warp(type(uint256).max - 1 hours);
        vm.prank(x); c.bid{value: 1 ether}(id, bytes32(uint256(7)));
        vm.warp(type(uint256).max);
        vm.prank(x); c.withdrawBid(id);
    }

    /// acceptBid sells to the standing bid whoever placed it, never below minPrice, and otherwise rotates
    function testFuzz_acceptBidOutcome(uint96 amount, uint96 minPrice, bool zeroPayee) public {
        (uint256 id, bytes32 ctx) = _mint();
        amount = uint96(bound(amount, 1, 100 ether)); minPrice = uint96(bound(minPrice, 0, 200 ether));
        address bidder = address(0xB1D); vm.deal(bidder, amount);
        bytes32 bk = _key(BOB, _rc(c, id), 0);
        vm.prank(bidder); c.bid{value: amount}(id, bk);
        address to = zeroPayee ? address(0) : payee;
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        c.acceptBid(id, minPrice, to, next, _sign(ALICE, ctx, 0, _mAccept(c, id, minPrice, to, next)));
        if (!zeroPayee && amount >= minPrice) {
            assertEq(c.keyOf(id), bk);
            assertEq(c.pendingWithdrawals(payee), amount);
            (address nb,,,) = c.bids(id); assertEq(nb, address(0));
        } else {
            assertEq(c.keyOf(id), next);
            assertEq(c.pendingWithdrawals(payee), 0);
            assertEq(c.pendingWithdrawals(address(0)), 0);
            (address nb, uint96 na,,) = c.bids(id); assertEq(nb, bidder); assertEq(na, amount); // bid untouched
        }
        assertEq(address(c).balance, amount);
    }

    /// a listing at price zero or to the zero payee is a plain rotation: it executes, lists nothing, retires the key
    function testFuzz_listZeroIsRotation(uint96 pr, bool zeroPayee) public {
        (uint256 id, bytes32 ctx) = _mint();
        address to = zeroPayee ? address(0) : payee;
        if (!zeroPayee) pr = 0;
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        c.list(id, pr, to, next, _sign(ALICE, ctx, 0, _mList(c, id, pr, to, next)));
        assertEq(c.keyOf(id), next);
        (address lp, uint96 lpr) = c.listings(id);
        assertEq(lp, address(0)); assertEq(lpr, 0);
        vm.deal(address(this), pr);
        vm.expectRevert(bytes("not listed")); c.buy{value: pr}(id, bytes32(uint256(77)));
    }

    /// a rotation by list(…, 0, …) also clears a previous listing, like a transfer does
    function test_listZeroClearsPreviousListing() public {
        (uint256 id, bytes32 ctx) = _mint();
        bytes32 k1 = _key(ALICE, _rc(c, id), 0); bytes32 k2 = _key(ALICE, _rc(c, id), 1);
        c.list(id, 3 ether, payee, k1, _sign(ALICE, ctx, 0, _mList(c, id, 3 ether, payee, k1)));
        c.list(id, 0, payee, k2, _sign(ALICE, _rc(c, id), 0, _mList(c, id, 0, payee, k2)));
        vm.deal(address(this), 3 ether);
        vm.expectRevert(bytes("not listed")); c.buy{value: 3 ether}(id, bytes32(uint256(77)));
    }

    function testFuzz_buyExactPriceOnly(uint96 pr, uint96 sent) public {
        (uint256 id, bytes32 ctx) = _mint();
        pr = uint96(bound(pr, 1, 1000 ether)); sent = uint96(bound(sent, 0, 2000 ether));
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        c.list(id, pr, payee, next, _sign(ALICE, ctx, 0, _mList(c, id, pr, payee, next)));
        address buyer = address(0xB0B); vm.deal(buyer, sent);
        vm.prank(buyer);
        if (sent != pr) { vm.expectRevert(bytes("price")); c.buy{value: sent}(id, bytes32(uint256(77))); }
        else {
            c.buy{value: sent}(id, bytes32(uint256(77)));
            assertEq(c.pendingWithdrawals(payee), pr);
            assertEq(c.pendingWithdrawals(buyer), 0);
            assertEq(address(c).balance, pr);
        }
    }

    function test_withdrawReentrancyGetsNothingExtra() public {
        (uint256 id, bytes32 ctx) = _mint();
        Reenterer r = new Reenterer(c);
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        c.list(id, 1 ether, address(r), next, _sign(ALICE, ctx, 0, _mList(c, id, 1 ether, address(r), next)));
        // the contract also holds 4 ETH that belong to somebody else (a standing bid)
        address bidder = address(0xB1D); vm.deal(bidder, 4 ether);
        vm.prank(bidder); c.bid{value: 4 ether}(id, bytes32(uint256(78)));
        address buyer = address(0xB0B); vm.deal(buyer, 5 ether);
        vm.prank(buyer); c.buy{value: 1 ether}(id, bytes32(uint256(77)));
        r.go();
        assertEq(r.hits(), 3);
        assertEq(address(r).balance, 1 ether);
        assertEq(address(c).balance, 4 ether);
        (, uint96 amt,,) = c.bids(id); assertEq(amt, 4 ether);
    }

    function test_unpayablePayeeOnlyHurtsItself() public {
        (uint256 id, bytes32 ctx) = _mint();
        Rejector r = new Rejector();
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        c.list(id, 1 ether, address(r), next, _sign(ALICE, ctx, 0, _mList(c, id, 1 ether, address(r), next)));
        address buyer = address(0xB0B); vm.deal(buyer, 1 ether);
        vm.prank(buyer); c.buy{value: 1 ether}(id, bytes32(uint256(77)));    // sale not blocked
        vm.prank(address(r)); vm.expectRevert(bytes("send")); c.withdraw();
    }

    function test_buyKeyRules() public {
        (uint256 id, bytes32 ctx) = _mint();
        bytes32 mintKey = c.keyOf(id);
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        c.list(id, 1 ether, payee, next, _sign(ALICE, ctx, 0, _mList(c, id, 1 ether, payee, next)));
        vm.deal(address(this), 10 ether);
        vm.expectRevert(bytes("key")); c.buy{value: 1 ether}(id, bytes32(0));
        vm.expectRevert(bytes("key")); c.buy{value: 1 ether}(id, next);
        vm.expectRevert(bytes("key")); c.buy{value: 1 ether}(id, mintKey);     // retired key can never come back
        c.buy{value: 1 ether}(id, bytes32(uint256(77)));
        (, uint96 pr) = c.listings(id); assertEq(pr, 0);                       // listing cleared
    }

    // ── image ──

    function testFuzz_imageNeverRevertsAndIsStable(bytes32 key) public {
        vm.assume(key != 0);
        vm.prank(alice); uint256 id = c.mint{value: 1 ether}(key);
        bytes32 before = c.seedOf(id);
        assertTrue(before != 0);
        assertEq(bytes(c.image(id)).length, 0);
        vm.deal(address(this), 1 ether);
        c.bid{value: 1}(id, key == bytes32(uint256(1)) ? bytes32(uint256(2)) : bytes32(uint256(1)));
        assertEq(c.seedOf(id), before);
    }

    receive() external payable {}
}

contract BatchMinter {
    function one(Collection c) external { c.mint{value: 1 ether}(bytes32(uint256(uint160(address(this))))); }
    function two(Collection c) external {
        c.mint{value: 1 ether}(bytes32(uint256(7)));
        c.mint{value: 1 ether}(bytes32(uint256(8)));
    }
    receive() external payable {}
}
