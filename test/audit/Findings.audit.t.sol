// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "./AuditBase.sol";

/// One or more tests per finding of AUDIT.md, after the fixes.
///   test_fixed_Fx_…  regression: the attack of the first review is replayed and must fail.
///   test_PoC_…       still true, by design or as a documented residual: PASSES when the behaviour is present.
contract FindingsAuditTest is AuditSigner {
    Collection c;
    WOTSHarness h;
    MockBmap bmap;
    address vault = address(0xBA5E);
    bytes32 constant ALICE = keccak256("alice");
    bytes32 constant BOB = keccak256("bob");
    bytes32 constant CAROL = keccak256("carol");
    bytes32 constant FOUNDER = keccak256("founder");
    address alice = address(0xA11CE);
    address attacker = address(0xBAD);
    address payee = address(0xCAFE);
    bytes32 fk0; bytes32 fk1; bytes32 root;

    function setUp() public {
        bmap = new MockBmap();
        h = new WOTSHarness();
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        fk0 = _key(FOUNDER, _dctx(predicted, FOUNDER_RAW | 0), 0);
        fk1 = _key(FOUNDER, _dctx(predicted, FOUNDER_RAW | 1), 0);
        root = _pair(keccak256(abi.encodePacked(uint256(0), fk0)), keccak256(abi.encodePacked(uint256(1), fk1)));
        c = new Collection(vault, address(bmap), 808, 2, root, 0);
        assertEq(address(c), predicted);
        vm.deal(alice, 1000 ether);
        vm.deal(attacker, 1000 ether);
        skip(40 hours); // far behind the pace: price is zero, mint still open
    }

    function _mintAlice() internal returns (uint256 id, bytes32 ctx) {
        ctx = c.mintContext(alice);
        uint256 p = c.price();
        vm.prank(alice);
        id = c.mint{value: p}(_key(ALICE, ctx, 0));
    }

    // ───────── F1 (fixed): mint keys are unique per context, a squat takes nothing ─────────

    /// The attack of the first review: mint with the founder's key before the founder claims.
    /// The squat now lands in the attacker's own mint context and the founder slot is untouched.
    function test_fixed_F1_founderSlotSurvivesKeySquat() public {
        bytes32[] memory proof = new bytes32[](1);
        proof[0] = keccak256(abi.encodePacked(uint256(1), fk1));
        uint256 cost = c.price();
        vm.prank(attacker);
        uint256 dead = c.mint{value: cost}(fk0);                   // front-run
        uint256 id = c.claimFounder(0, fk0, proof);                // the founder's claim goes through
        assertTrue(c.founderClaimed(0));
        assertEq(c.keyOf(id), fk0);
        // and the founder key signs for the founder piece
        bytes32 k = _key(FOUNDER, _rc(c, id), 0);
        c.transfer(id, k, _sign(FOUNDER, c.founderContext(0), 0, _mTransfer(c, id, k)));
        assertEq(c.keyOf(id), k);
        // the attacker's piece is dead: nobody on earth can sign for it
        bytes32 k2 = _key(FOUNDER, _rc(c, dead), 0);
        bytes32[67] memory s = _sign(FOUNDER, c.founderContext(0), 0, _mTransfer(c, dead, k2));
        vm.expectRevert(bytes("signature"));
        c.transfer(dead, k2, s);
        // the slot can still be claimed only once
        vm.expectRevert(bytes("slot")); c.claimFounder(0, fk0, proof);
    }

    /// Same primitive against a pending public mint or BMAP claim: the victim's transaction now succeeds.
    function test_fixed_F1b_pendingMintAndBmapClaimNotFrontRunnable() public {
        bytes32 ctx = c.mintContext(alice);
        bytes32 k = _key(ALICE, ctx, 0);
        vm.prank(attacker); c.mint{value: 1 ether}(k);
        vm.prank(alice); uint256 id = c.mint{value: 1 ether}(k);
        bytes32 k2 = _key(ALICE, ctx, 1);
        bmap.set(7, alice);
        vm.prank(attacker); c.mint{value: 1 ether}(k2);
        vm.prank(alice); uint256 id2 = c.claimBmap(7, k2);
        // both of alice's pieces are hers to sign for
        bytes32 to = _key(BOB, _rc(c, id), 0);
        c.transfer(id, to, _sign(ALICE, ctx, 0, _mTransfer(c, id, to)));
        bytes32 to2 = _key(BOB, _rc(c, id2), 0);
        c.transfer(id2, to2, _sign(ALICE, ctx, 1, _mTransfer(c, id2, to2)));
    }

    /// New, informational (N2): the price of the F1 fix. Two pieces can now carry the same genesis key, hence
    /// the same image: anyone can mint a visual copy of any piece, including of a founder piece before it is
    /// claimed (the copy then has the lower id). The copy can never move.
    function test_fixed_N2_seedIsUniqueEvenWithACopiedKey() public {
        bytes32[] memory proof = new bytes32[](1);
        proof[0] = keccak256(abi.encodePacked(uint256(1), fk1));
        vm.prank(attacker); uint256 copy = c.mint{value: 1 ether}(fk0);
        uint256 id = c.claimFounder(0, fk0, proof);
        assertLt(copy, id);
        assertEq(c.genesisKey(copy), c.genesisKey(id));
        assertTrue(c.seedOf(copy) != c.seedOf(id));   // the image is drawn from the seed, not the key
    }

    // ───────── F3 (fixed for deployments, residual for a chain split) ─────────

    /// The same seed now gives different keys on a twin deployment and on another chain id, so a rehearsal on
    /// the twin reveals nothing about the real key.
    function test_fixed_F3_twinDeploymentGetsDifferentKeys() public {
        Collection c2 = new Collection(vault, address(bmap), 808, 2, root, 0); // "testnet" twin
        bytes32 ctx = c.mintContext(alice);
        bytes32 ctx2 = c2.mintContext(alice);
        assertTrue(ctx != ctx2);
        bytes32 k = _key(ALICE, ctx, 0);
        bytes32 kTwin = _key(ALICE, ctx2, 0);
        assertTrue(k != kTwin);
        vm.startPrank(alice);
        uint256 id1 = c.mint{value: 1 ether}(k);
        uint256 id2 = c2.mint{value: 1 ether}(kTwin);
        vm.stopPrank();
        bytes32 to2 = _key(BOB, _rc(c2, id2), 0);
        bytes32 m2 = _mTransfer(c2, id2, to2);
        bytes32[67] memory s2 = _sign(ALICE, ctx2, 0, m2);
        c2.transfer(id2, to2, s2);                             // rehearsal on the twin: signature is now public
        // it is not a signature of the mainnet key, in any of the contexts of the real piece
        assertTrue(h.fp(m2, s2, c.signingContext(id1)) != c.keyOf(id1));
        assertTrue(h.fp(m2, s2, c.receivingContext(id1)) != c.keyOf(id1));
        // the receiving contexts differ too, and so does everything on another chain id
        assertTrue(c.receivingContext(id1) != c2.receivingContext(id1));
        assertTrue(c.founderContext(0) != c2.founderContext(0));
        uint256 chain = vm.getChainId();
        bytes32 f0 = c.founderContext(0);
        vm.chainId(chain + 1);
        assertTrue(c.mintContext(alice) != ctx);
        assertTrue(c.founderContext(0) != f0);
        vm.chainId(chain);
        assertEq(c.founderContext(0), f0);
        // a wallet that carried the mainnet fingerprint over to the twin gets a piece it cannot sign for there:
        // the mistake fails loudly instead of producing a second signature of the mainnet key
        vm.prank(alice); uint256 id3 = c2.mint{value: 1 ether}(k);
        bytes32 to3 = _key(BOB, _rc(c2, id3), 0);
        bytes32[67] memory s3 = _sign(ALICE, ctx, 0, _mTransfer(c2, id3, to3));
        vm.expectRevert(bytes("signature")); c2.transfer(id3, to3, s3);
    }

    /// RESIDUAL, by nature of one-time keys (documented in F3). Chain split with a new chain id on one side:
    /// a piece that has NOT moved since its mint keeps its stored mint context, so the same key exists on both
    /// sides, the messages differ, and moving the piece on both sides takes two signatures of one key.
    function test_PoC_F3b_residual_chainSplitUnmovedPieceNeedsSecondSignature() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 to = _key(BOB, _rc(c, id), 0);
        bytes32 mA = _mTransfer(c, id, to);
        bytes32[67] memory sA = _sign(ALICE, ctx, 0, mA);
        uint256 snap = vm.snapshotState();
        c.transfer(id, to, sA);                               // chain A
        vm.revertToState(snap);
        vm.chainId(31338);                                    // chain B, same piece, same key
        assertEq(c.signingContext(id), ctx);                  // the mint context was stored before the split
        vm.expectRevert(bytes("signature"));
        c.transfer(id, to, sA);                               // not replayable: fine…
        bytes32 toB = _key(BOB, _rc(c, id), 0);               // (receiving keys on B are built for B's context)
        bytes32 mB = _mTransfer(c, id, toB);
        assertTrue(mA != mB);                                 // …but moving it on B needs a second signature
        c.transfer(id, toB, _sign(ALICE, ctx, 0, mB));
    }

    /// New, low (N1): the other half of the same split. A piece that HAS moved signs in a context computed
    /// from the live chain id. On the side whose chain id changes, its key no longer matches any context:
    /// the piece cannot be transferred, listed or sold to a bid there, for ever. Only an existing listing
    /// still lets it change hands. Unmoved pieces (test above) behave the opposite way.
    function test_PoC_N1_chainIdChangeFreezesMovedPieces() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 rcOld = _rc(c, id);
        bytes32 k1 = _key(ALICE, rcOld, 0);
        c.transfer(id, k1, _sign(ALICE, ctx, 0, _mTransfer(c, id, k1)));
        assertEq(c.signingContext(id), rcOld);
        vm.chainId(31338);                                    // the chain the owner lives on changes its id
        assertTrue(c.signingContext(id) != rcOld);
        bytes32 k2 = _key(ALICE, _rc(c, id), 1);
        bytes32[67] memory sOld = _sign(ALICE, rcOld, 0, _mTransfer(c, id, k2));   // the only key the owner has
        vm.expectRevert(bytes("signature")); c.transfer(id, k2, sOld);
        bytes32[67] memory sNew = _sign(ALICE, _rc(c, id), 0, _mTransfer(c, id, k2)); // a key for the new context is another key
        vm.expectRevert(bytes("signature")); c.transfer(id, k2, sNew);
        assertEq(c.keyOf(id), k1);
    }

    // ───────── F4: signed actions that can never execute ─────────

    /// RESIDUAL, by design: the destination-key checks stay (they prevent replay), the signing tool must enforce
    /// them. A transfer to a retired key still strands a published signature.
    function test_PoC_F4_residual_transferToRetiredKeyStrandsSignature() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 rc = _rc(c, id);
        bytes32 k1 = _key(ALICE, rc, 0);
        c.transfer(id, k1, _sign(ALICE, ctx, 0, _mTransfer(c, id, k1)));
        // a counterparty hands alice a "receiving key" that is in fact a retired key of this piece
        // (here the mint key, read from the Moved event); an honest buy-back with an old key does the same
        bytes32 poisoned = _key(ALICE, ctx, 0);
        assertTrue(c.keyUsed(id, poisoned));
        bytes32 m1 = _mTransfer(c, id, poisoned);
        bytes32[67] memory s1 = _sign(ALICE, rc, 0, m1);
        vm.expectRevert(bytes("key"));
        c.transfer(id, poisoned, s1);                          // published, can never execute
        assertEq(c.keyOf(id), k1);                             // key not retired
        assertEq(h.fp(m1, s1, rc), k1);                        // and a valid signature of it is public
        // the only way out is a second signature with the same one-time key
        bytes32 k2 = _key(ALICE, rc, 1);
        bytes32 m2 = _mTransfer(c, id, k2);
        assertTrue(m2 != m1);
        c.transfer(id, k2, _sign(ALICE, rc, 0, m2));
    }

    /// RESIDUAL, by design: same for the zero key and the current key.
    function test_PoC_F4b_residual_transferToZeroOrSameKeyStrands() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 cur = c.keyOf(id);
        bytes32[67] memory s0 = _sign(ALICE, ctx, 0, _mTransfer(c, id, bytes32(0)));
        vm.expectRevert(bytes("key")); c.transfer(id, bytes32(0), s0);
        bytes32[67] memory s1 = _sign(ALICE, ctx, 0, _mTransfer(c, id, cur));
        vm.expectRevert(bytes("key")); c.transfer(id, cur, s1);
    }

    /// The two signatures that used to revert with "listing" now execute as plain rotations.
    function test_fixed_F4c_listPriceZeroOrPayeeZeroRotates() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 rc = _rc(c, id);
        bytes32 next = _key(ALICE, rc, 0);
        c.list(id, 0, payee, next, _sign(ALICE, ctx, 0, _mList(c, id, 0, payee, next)));
        assertEq(c.keyOf(id), next);                           // key retired, nothing stranded
        (, uint96 pr) = c.listings(id); assertEq(pr, 0);
        bytes32 next2 = _key(ALICE, rc, 1);
        c.list(id, 1 ether, address(0), next2, _sign(ALICE, rc, 0, _mList(c, id, 1 ether, address(0), next2)));
        assertEq(c.keyOf(id), next2);
        (address lp, uint96 pr2) = c.listings(id); assertEq(pr2, 0); assertEq(lp, address(0));
        vm.deal(address(this), 1 ether);
        vm.expectRevert(bytes("not listed")); c.buy{value: 1 ether}(id, bytes32(uint256(9)));
    }

    /// An acceptance with a zero payee now rotates, even with a bid standing: nothing is sold, nothing is paid
    /// to the zero address, the bid is untouched.
    function test_fixed_F4d_acceptBidPayeeZeroRotates() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        vm.prank(attacker); c.bid{value: 1 ether}(id, _key(BOB, _rc(c, id), 0));
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        c.acceptBid(id, 1, address(0), next, _sign(ALICE, ctx, 0, _mAccept(c, id, 1, address(0), next)));
        assertEq(c.keyOf(id), next);
        assertEq(c.pendingWithdrawals(address(0)), 0);
        (address b, uint96 amt,,) = c.bids(id); assertEq(b, attacker); assertEq(amt, 1 ether);
    }

    /// RESIDUAL, by design: an acceptance whose fallback key is invalid executes while the bid is there and is
    /// stranded once the bid is gone. The bid lock only delays the moment the counterparty can choose that.
    function test_PoC_F4d_residual_acceptBidBadFallbackStrandsOnceBidLeaves() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 cur = c.keyOf(id);
        vm.prank(attacker); c.bid{value: 1 ether}(id, _key(BOB, _rc(c, id), 0));
        bytes32[67] memory s2 = _sign(ALICE, ctx, 0, _mAccept(c, id, 1 ether, payee, cur));
        uint256 snap = vm.snapshotState();
        c.acceptBid(id, 1 ether, payee, cur, s2);              // a dry run shows success…
        vm.revertToState(snap);
        vm.prank(attacker); vm.expectRevert(bytes("locked")); c.withdrawBid(id);
        skip(1 hours);
        vm.prank(attacker); c.withdrawBid(id);                 // …the counterparty decides the outcome
        vm.expectRevert(bytes("key")); c.acceptBid(id, 1 ether, payee, cur, s2);
    }

    // ───────── F5 (fixed): outbidding an acceptance benefits the seller ─────────

    function test_fixed_F5_oneWeiOutbidRejectedAndRealOutbidBuysThePiece() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        address bidder = address(0xB1D); vm.deal(bidder, 10 ether);
        vm.prank(bidder); c.bid{value: 5 ether}(id, _key(BOB, _rc(c, id), 0));
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _mAccept(c, id, 5 ether, payee, next));
        // attacker sees the acceptance in the mempool: the one wei outbid of the first review is refused
        vm.prank(attacker); vm.expectRevert(bytes("bid")); c.bid{value: 5 ether + 1}(id, bytes32(uint256(0xdead)));
        vm.prank(attacker); vm.expectRevert(bytes("bid")); c.bid{value: 5.25 ether - 1}(id, bytes32(uint256(0xdead)));
        // a real outbid goes through, and then the acceptance sells to the attacker at his higher price
        uint256 before = attacker.balance;
        vm.prank(attacker); c.bid{value: 5.25 ether}(id, bytes32(uint256(0xdead)));
        vm.prank(attacker); vm.expectRevert(bytes("locked")); c.withdrawBid(id);   // he cannot step back in time
        c.acceptBid(id, 5 ether, payee, next, sig);
        assertEq(c.pendingWithdrawals(payee), 5.25 ether);     // the seller is paid more than he signed for
        assertEq(c.keyOf(id), bytes32(uint256(0xdead)));       // the attacker bought the piece (here with a junk key)
        vm.prank(attacker); vm.expectRevert(bytes("not bidder")); c.withdrawBid(id);
        vm.prank(attacker); c.withdraw();
        assertEq(attacker.balance, before - 5.25 ether);       // and paid for it
        assertEq(c.pendingWithdrawals(bidder), 5 ether);       // the honest bidder has his money back
    }

    function test_fixed_F5_freshBidCannotBeWithdrawnInFrontOfAcceptance() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        address bidder = address(0xB1D); vm.deal(bidder, 10 ether);
        bytes32 bk = _key(BOB, _rc(c, id), 0);
        vm.prank(bidder); c.bid{value: 5 ether}(id, bk);
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _mAccept(c, id, 5 ether, payee, next));
        skip(1 hours - 1);
        vm.prank(bidder); vm.expectRevert(bytes("locked")); c.withdrawBid(id);
        c.acceptBid(id, 5 ether, payee, next, sig);
        assertEq(c.keyOf(id), bk);
        assertEq(c.pendingWithdrawals(payee), 5 ether);
    }

    /// RESIDUAL (stated limit of the fix): the lock runs from the placement of the bid, not from the
    /// acceptance. A bid older than BID_LOCK can still be withdrawn in front of the acceptance, which then
    /// executes as a rotation: the seller has used a key and sold nothing. The signing tool should refuse to
    /// accept a bid whose lock has expired, or warn.
    function test_PoC_F5_residual_bidOlderThanLockWithdrawnInFront() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        address bidder = address(0xB1D); vm.deal(bidder, 10 ether);
        vm.prank(bidder); c.bid{value: 5 ether}(id, _key(BOB, _rc(c, id), 0));
        skip(1 hours);
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _mAccept(c, id, 5 ether, payee, next));
        vm.prank(bidder); c.withdrawBid(id);                   // front-run
        c.acceptBid(id, 5 ether, payee, next, sig);
        assertEq(c.keyOf(id), next);
        assertEq(c.pendingWithdrawals(payee), 0);
    }

    /// RESIDUAL, by design: the acceptance no longer names a bid, so minPrice is the seller's only floor.
    /// A bidder whose lock has expired replaces his own bid by a lower one in front of an acceptance signed
    /// with a minPrice below the bid. The signing tool must set minPrice to the amount the seller expects.
    function test_PoC_F5_residual_minPriceIsTheOnlyFloor() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        address bidder = address(0xB1D); vm.deal(bidder, 10 ether);
        bytes32 bk = _key(BOB, _rc(c, id), 0);
        vm.prank(bidder); c.bid{value: 5 ether}(id, bk);
        skip(1 hours);
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _mAccept(c, id, 1 ether, payee, next)); // sloppy floor
        vm.startPrank(bidder); c.withdrawBid(id); c.bid{value: 1 ether}(id, bk); vm.stopPrank();
        c.acceptBid(id, 1 ether, payee, next, sig);
        assertEq(c.keyOf(id), bk);
        assertEq(c.pendingWithdrawals(payee), 1 ether);        // sold at the floor, not at the 5 ETH he saw
    }

    /// New, low (N3): a bid whose key can no longer receive the piece is never cleared and still sets the
    /// 5% bar. Here a bidder buys the listing with the very key he had bid with (the natural thing for a
    /// wallet to do) and leaves his bid in place. From then on acceptances fall through to a rotation and
    /// real bids below 105% of the dead one are refused, until he withdraws. It costs him only idle capital.
    function test_fixed_N3_deadBidSetsNoBarAndCanLeaveAtOnce() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 rc = _rc(c, id);
        address bob = address(0xB0B); vm.deal(bob, 20 ether);
        bytes32 bobKey = _key(BOB, rc, 0);
        vm.prank(bob); c.bid{value: 5 ether}(id, bobKey);
        bytes32 a1 = _key(ALICE, rc, 0);
        c.list(id, 1 ether, payee, a1, _sign(ALICE, ctx, 0, _mList(c, id, 1 ether, payee, a1)));
        vm.prank(bob); c.buy{value: 1 ether}(id, bobKey);      // same key as his bid
        // bob passes the piece on to carol; his bid is now on a retired key
        bytes32 carolKey = _key(CAROL, rc, 0);
        c.transfer(id, carolKey, _sign(BOB, rc, 0, _mTransfer(c, id, carolKey)));
        (address sb, uint96 amt, bytes32 bkey,) = c.bids(id);
        assertEq(sb, bob); assertEq(amt, 5 ether); assertTrue(c.keyUsed(id, bkey));
        assertFalse(c.canReceive(id, bkey));
        // the dead bid sets no bar: a real bidder far below it replaces it, and bob is refunded
        uint256 snap = vm.snapshot();
        vm.prank(attacker); c.bid{value: 0.5 ether}(id, bytes32(uint256(0x1234)));
        assertEq(c.pendingWithdrawals(bob), 5 ether);
        (sb, amt,,) = c.bids(id);
        assertEq(sb, attacker); assertEq(amt, 0.5 ether);
        vm.revertTo(snap);
        // and bob can take a dead bid back without waiting for the lock
        vm.prank(bob); c.withdrawBid(id);
        assertEq(c.pendingWithdrawals(bob), 5 ether);
    }

    // ───────── F6 (fixed): the buyer pays the listed price or nothing ─────────

    function test_fixed_F6_sellerCannotRelistInFrontOfBuyer() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 rc = _rc(c, id);
        bytes32 k1 = _key(ALICE, rc, 0);
        c.list(id, 1 ether, payee, k1, _sign(ALICE, ctx, 0, _mList(c, id, 1 ether, payee, k1)));
        address buyer = address(0xB0B); vm.deal(buyer, 3 ether);
        // overpaying is no longer possible at all
        vm.prank(buyer); vm.expectRevert(bytes("price")); c.buy{value: 3 ether}(id, _key(BOB, rc, 0));
        // the buyer sends exactly 1 ETH; the seller relists at 3 ETH in front of him: the purchase reverts
        bytes32 k2 = _key(ALICE, rc, 1);
        c.list(id, 3 ether, payee, k2, _sign(ALICE, rc, 0, _mList(c, id, 3 ether, payee, k2)));
        vm.prank(buyer); vm.expectRevert(bytes("price")); c.buy{value: 1 ether}(id, _key(BOB, rc, 0));
        assertEq(c.pendingWithdrawals(payee), 0);
        assertEq(buyer.balance, 3 ether);
    }

    // ───────── F7 (fixed): the receiver has its own view ─────────

    function test_fixed_F7_receivingContextIsRightBeforeTheFirstMove() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        // bob asks the contract which context to build his receiving key for
        bytes32 bobCtx = c.receivingContext(id);
        assertTrue(bobCtx != ctx);                             // not the minter's context…
        assertEq(c.signingContext(id), ctx);                   // …which is what the signer's view returns
        bytes32 bobKey = _key(BOB, bobCtx, 0);
        c.transfer(id, bobKey, _sign(ALICE, ctx, 0, _mTransfer(c, id, bobKey)));
        assertEq(c.signingContext(id), bobCtx);                // and it is the context bob signs in afterwards
        assertEq(c.receivingContext(id), bobCtx);              // stable across the move
        bytes32 k = _key(BOB, bobCtx, 1);
        c.transfer(id, k, _sign(BOB, bobCtx, 0, _mTransfer(c, id, k)));
        assertEq(c.keyOf(id), k);
    }

    /// RESIDUAL, by design: signingContext is still the wrong view for a receiver before the first move.
    /// It is now named for what it is; the signing tool must use receivingContext for destination keys.
    function test_PoC_F7_residual_signingContextStillWrongForAReceiver() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 bobKey = _key(BOB, c.signingContext(id), 0);
        c.transfer(id, bobKey, _sign(ALICE, ctx, 0, _mTransfer(c, id, bobKey)));
        bytes32 k = _key(BOB, _rc(c, id), 1);
        bytes32[67] memory s = _sign(BOB, ctx, 0, _mTransfer(c, id, k));
        vm.expectRevert(bytes("signature"));
        c.transfer(id, k, s);                                  // frozen
    }

    // ───────── informational, unchanged: no expiry ─────────

    function test_PoC_I1_signedListingExecutableYearsLater() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 next = _key(ALICE, _rc(c, id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _mList(c, id, 1 ether, payee, next));
        skip(3650 days);                                       // whoever holds the signature picks the moment
        vm.prank(attacker); c.list(id, 1 ether, payee, next, sig);
        vm.prank(attacker); c.buy{value: 1 ether}(id, bytes32(uint256(1)));
        assertEq(c.keyOf(id), bytes32(uint256(1)));
    }
}
