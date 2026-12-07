// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "./AuditBase.sol";

interface IRealPunks {
    function offerPunkForSale(uint256 punkIndex, uint256 minSalePriceInWei) external;
    function offerPunkForSaleToAddress(uint256 punkIndex, uint256 minSalePriceInWei, address toAddress) external;
    function transferPunk(address to, uint256 punkIndex) external;
    function enterBidForPunk(uint256 punkIndex) external payable;
    function withdraw() external;
    function pendingWithdrawals(address) external view returns (uint256);
    function punkBids(uint256) external view returns (bool hasBid, uint256 punkIndex, address bidder, uint256 value);
    function balanceOf(address) external view returns (uint256);
}

interface IBmap {
    function ownerOf(uint256) external view returns (address);
}

contract ReentrantCaller {
    PunkVault v; uint256 idx; bool public innerReverted;
    constructor(PunkVault v_) { v = v_; }
    function go(uint256 a, uint256 b) external { idx = b; v.buy(a, type(uint256).max); }
    receive() external payable {
        try v.buy(idx, type(uint256).max) {} catch { innerReverted = true; }
    }
}

contract NoReceive { function go(PunkVault v, uint256 i) external { v.buy(i, type(uint256).max); } }

/// Vault logic on the ported market (no node needed)
contract VaultUnitAuditTest is Test {
    address constant PUNKS = 0xb47e3cd837dDF8e4c57F05d70Ab865de6e193BBB;
    MockPunks punks;
    PunkVault v;
    address seller = address(0x5E11);
    address caller = address(0xCA11);

    function setUp() public {
        vm.etch(PUNKS, address(new MockPunks()).code);
        punks = MockPunks(PUNKS);
        v = new PunkVault();
        for (uint256 i; i < 5; ++i) punks.assign(i, seller);
        vm.deal(address(this), 1_000_000 ether);
    }

    function _dep(uint256 a) internal { (bool ok,) = address(v).call{value: a}(""); require(ok); }

    uint256 constant VEST = 3600;

    /// two deposits: what the first review checked, plus the weighted end of the schedule
    function testFuzz_vestingSchedule(uint96 a, uint96 b, uint16 t1, uint16 t2) public {
        a = uint96(bound(a, 1, 1000 ether)); b = uint96(bound(b, 0, 1000 ether));
        _dep(a);
        assertEq(v.spendable(), 0);                         // nothing spendable in the block of the deposit
        skip(t1);
        uint256 lockedBefore = v.locked();
        uint256 spendBefore = v.spendable();
        assertEq(lockedBefore, t1 >= VEST ? 0 : uint256(a) * (VEST - t1) / VEST);
        uint256 rem = t1 >= VEST ? 0 : VEST - t1;
        uint256 tDep = vm.getBlockTimestamp();
        _dep(b);
        assertEq(v.spendable(), spendBefore);               // a deposit never frees anything
        assertEq(v.locked(), lockedBefore + b);
        // the schedule now ends at the amount-weighted average of the two remaining times
        uint256 total = lockedBefore + b;
        if (total > 0) {
            uint256 newRem = (lockedBefore * rem + uint256(b) * VEST) / total;
            assertGe(newRem, rem);                          // never sooner than before the deposit
            assertLe(newRem, VEST);                         // never later than VEST after it
            assertGe(newRem, 1);
            assertLe(newRem - rem, uint256(b) * VEST / total); // the delay is at most the new deposit's share of an hour
            vm.warp(tDep + newRem); assertEq(v.locked(), 0);
            if (total >= VEST) { vm.warp(tDep + newRem - 1); assertGt(v.locked(), 0); }
            vm.warp(tDep);
        }
        skip(t2);
        assertGe(v.spendable(), spendBefore);               // and never takes back what was already spendable
        assertLe(v.locked(), address(v).balance);
        vm.warp(tDep + VEST);
        assertEq(v.locked(), 0);
        assertEq(v.spendable(), uint256(a) + b);
    }

    /// any sequence of deposits (zero, dust, ordinary, huge) and waits. At every step: no revert, the locked
    /// part never exceeds the balance, a deposit changes nothing to what is spendable, time never takes
    /// anything back, and everything is spendable VEST after the last deposit at the latest.
    function testFuzz_weightedVestingSequence(uint256 seed) public {
        uint256 lastDeposit = vm.getBlockTimestamp();
        uint256 total;
        for (uint256 i; i < 60; ++i) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            uint256 kind = seed % 6;
            uint256 amt = kind == 0 ? 0 : kind == 1 ? (seed >> 8) % 1000 : kind == 2 ? (seed >> 8) % 1 gwei
                : kind == 3 ? (seed >> 8) % 10 ether : kind == 4 ? (seed >> 8) % 10_000 ether : 1;
            uint256 sp = v.spendable();
            uint256 lk = v.locked();
            _dep(amt);
            total += amt;
            if (amt > 0) lastDeposit = vm.getBlockTimestamp();
            assertEq(v.spendable(), sp, "deposit changed spendable");
            assertEq(v.locked(), lk + amt, "deposit not fully locked");
            assertLe(v.locked(), address(v).balance);
            uint256 dt = (seed >> 128) % 5 == 0 ? 0 : (seed >> 136) % ((seed >> 200) % 3 == 0 ? 2 * VEST : 300);
            skip(dt);
            assertGe(v.spendable(), sp, "time took spendable back");
            assertLe(v.locked(), lk + amt, "locked grew with time");
            assertLe(v.locked(), address(v).balance);
            if (vm.getBlockTimestamp() >= lastDeposit + VEST) assertEq(v.locked(), 0, "still locked VEST after the last deposit");
        }
        assertEq(address(v).balance, total);
        vm.warp(lastDeposit + VEST);
        assertEq(v.locked(), 0);
        assertEq(v.spendable(), total);
    }

    /// the lock integrated over time (ETH x seconds) is what the weighted average preserves: joining a new
    /// deposit to the locked part neither creates nor destroys waiting, up to the rounding of the end time
    function testFuzz_weightedVestingConservesLockTime(uint96 a, uint96 b, uint16 t1) public {
        a = uint96(bound(a, 1 ether, 100_000 ether)); b = uint96(bound(b, 0, 100_000 ether));
        t1 = uint16(bound(t1, 0, VEST - 1));
        _dep(a); skip(t1);
        uint256 l = v.locked(); uint256 rem = VEST - t1;
        uint256 tDep = vm.getBlockTimestamp();
        _dep(b);
        uint256 newRem = (l * rem + uint256(b) * VEST) / (l + b);
        uint256 separate = l * rem + uint256(b) * VEST;       // twice the area of the two separate triangles
        uint256 pooled = (l + b) * newRem;                    // twice the area of the pooled one
        assertLe(pooled, separate);
        assertLt(separate - pooled, l + b);                   // less than one second of the pooled amount
        vm.warp(tDep + newRem); assertEq(v.locked(), 0);      // and newRem is what the contract really applies
        vm.warp(tDep + newRem - 1); assertGt(v.locked(), 0);
    }

    /// zero-value deposits, alone or on top of a running schedule, do nothing measurable
    function testFuzz_zeroDepositsAreNeutral(uint96 a, uint16 t1, uint8 n) public {
        _dep(0);                                              // on an empty vault
        assertEq(v.locked(), 0); assertEq(v.spendable(), 0);
        a = uint96(bound(a, 1, 1000 ether)); t1 = uint16(bound(t1, 0, VEST + 10));
        uint256 start = vm.getBlockTimestamp();
        _dep(a); skip(t1);
        uint256 ref = t1 >= VEST ? 0 : uint256(a) * (VEST - t1) / VEST;
        n = uint8(bound(n, 1, 40));
        for (uint256 i; i < n; ++i) _dep(0);
        assertLe(v.locked(), ref);
        assertGe(v.locked() + n, ref);                        // at most one wei of rounding per call, in the vault's favour
        vm.warp(start + VEST);
        assertEq(v.locked(), 0);                              // the end of the schedule has not moved
        if (t1 < VEST - 1 && a >= VEST * 2) { vm.warp(start + VEST - 1); assertGt(v.locked(), 0); }
    }

    /// the degenerate schedules: one wei, a deposit in the last second, a deposit exactly at the end
    function test_vestingEdgesNoDivisionByZero() public {
        uint256 start = vm.getBlockTimestamp();
        _dep(1);
        assertEq(v.locked(), 1);
        skip(1); assertEq(v.locked(), 0);                     // 1 * 3599 / 3600 rounds to zero
        _dep(0); _dep(1); assertEq(v.locked(), 1);
        vm.warp(start + 2 * VEST);
        _dep(1000 ether);
        vm.warp(vm.getBlockTimestamp() + VEST - 1);
        assertEq(v.locked(), 1000 ether / VEST);
        _dep(1);                                              // joins 0.27 ETH that has one second left
        assertEq(v.locked(), 1000 ether / VEST + 1);
        skip(1); assertEq(v.locked(), 0);                     // weighted end: one second, not one hour
        _dep(5 ether);                                        // exactly at the end of the previous schedule
        assertEq(v.locked(), 5 ether);
        skip(VEST / 2); assertEq(v.locked(), 2.5 ether);
        skip(VEST / 2); assertEq(v.locked(), 0);
        assertEq(v.spendable(), address(v).balance);
    }

    /// dust on top of a bulk deposit: the bulk follows its undisturbed schedule to within two seconds.
    /// (Why not to the second: the end of the schedule is a whole number of seconds, and a dust deposit that
    /// lands in the last second, when what is left of the bulk is tiny, can push it by one. What is delayed
    /// is at most the slice of the bulk that the last seconds would have released.)
    function testFuzz_dustCannotDelayTheBulk(uint96 bulk, uint64 dust, uint8 every) public {
        bulk = uint96(bound(bulk, 0.01 ether, 100_000 ether));
        dust = uint64(bound(dust, 1, 1 gwei));
        uint256 step = bound(every, 1, 60);
        uint256 start = vm.getBlockTimestamp();
        _dep(bulk);
        uint256 sent;
        while (vm.getBlockTimestamp() + step <= start + VEST) {
            skip(step); _dep(dust); sent += dust;
            // never more locked than the undisturbed schedule two seconds earlier, plus the dust itself
            uint256 left = start + VEST - vm.getBlockTimestamp() + 2;
            assertLe(v.locked(), uint256(bulk) * left / VEST + sent);
        }
        vm.warp(start + VEST);
        assertLe(v.locked(), uint256(bulk) * 2 / VEST + sent);  // at the hour: at most two seconds' worth of the bulk
        vm.warp(start + VEST + 2);
        assertLe(v.locked(), sent);                           // two seconds later only dust is still waiting
        assertGe(v.spendable(), bulk);
        vm.warp(start + 2 * VEST);
        assertEq(v.locked(), 0);
    }

    /// a deposit as large as what is locked delays it, by at most its share of an hour: the cost of delaying
    /// is ETH that can never leave the vault except as the price of a punk
    function testFuzz_largeDepositDelayIsBounded(uint96 a, uint96 b, uint16 t1) public {
        a = uint96(bound(a, 1 ether, 10_000 ether)); b = uint96(bound(b, 1, 10_000 ether));
        t1 = uint16(bound(t1, 1, VEST - 1));
        uint256 start = vm.getBlockTimestamp();
        _dep(a); skip(t1);
        uint256 l = v.locked();
        uint256 sp = v.spendable();
        _dep(b);
        uint256 delayMax = uint256(b) * VEST / (l + b);
        vm.warp(start + VEST + delayMax);
        assertEq(v.locked(), 0);
        assertGe(v.spendable(), sp);
    }

    function testFuzz_buyNeedsPricePlusRewardVested(uint96 price, uint96 funds, uint16 t) public {
        price = uint96(bound(price, 0, 500 ether)); funds = uint96(bound(funds, 0, 1000 ether));
        vm.prank(seller); punks.offerPunkForSale(0, price);
        _dep(funds);
        skip(t);
        uint256 sp = v.spendable();
        vm.prank(caller);
        if (uint256(price) + 0.1 ether > sp) { vm.expectRevert(bytes("not enough")); v.buy(0, price); }
        else {
            v.buy(0, price);
            assertEq(punks.punkIndexToAddress(0), address(v));
            assertEq(caller.balance, 0.1 ether);
            assertEq(address(v).balance, uint256(funds) - price - 0.1 ether);
            assertGe(address(v).balance, v.locked());
            assertEq(punks.pendingWithdrawals(seller), price);
            vm.prank(caller); vm.expectRevert(bytes("not for sale")); v.buy(0, price);   // cannot be paid twice for one punk
        }
    }

    function test_reentrancyOnRewardBlocked() public {
        vm.startPrank(seller); punks.offerPunkForSale(0, 1 ether); punks.offerPunkForSale(1, 1 ether); vm.stopPrank();
        _dep(10 ether); skip(1 hours);
        ReentrantCaller r = new ReentrantCaller(v);
        r.go(0, 1);
        assertTrue(r.innerReverted());
        assertEq(address(r).balance, 0.1 ether);
        assertEq(punks.punkIndexToAddress(1), seller);
        vm.prank(caller); v.buy(1, 1 ether);                 // guard released afterwards
    }

    function test_callerThatCannotReceiveRevertsWholePurchase() public {
        vm.prank(seller); punks.offerPunkForSale(0, 1 ether);
        _dep(10 ether); skip(1 hours);
        NoReceive n = new NoReceive();
        vm.expectRevert(bytes("reward")); n.go(v, 0);
        assertEq(punks.punkIndexToAddress(0), seller);
    }

    function test_forcedEtherSkipsVestingButCannotUnderflow() public {
        _dep(5 ether);
        vm.deal(address(v), address(v).balance + 3 ether);  // selfdestruct / coinbase style, no receive()
        assertEq(v.spendable(), 3 ether);
        skip(1 hours);
        assertEq(v.spendable(), 8 ether);
    }

    /// F8 (fixed): the scenario of the first review, one wei per block on top of 100 ETH. It used to leave
    /// 36.7 ETH locked after one hour and 0.25 ETH after six. Now nothing but the dust is still waiting.
    function test_fixed_F8_dustDepositsDoNotStretchVesting() public {
        _dep(100 ether);
        for (uint256 i; i < 150; ++i) { skip(12); _dep(1); }   // half an hour of blocks
        assertApproxEqAbs(v.locked(), 50 ether, 1000);         // on the undisturbed line
        for (uint256 i; i < 150; ++i) { skip(12); _dep(1); }   // the other half
        uint256 lockedAfter1h = v.locked();
        emit log_named_uint("still locked after 1 h of 1-wei deposits (wei, of 100 ETH)", lockedAfter1h);
        assertLe(lockedAfter1h, 300);
        assertGe(v.spendable(), 100 ether);
        for (uint256 i; i < 1500; ++i) { skip(12); _dep(1); }  // five more hours
        assertLe(v.locked(), 1800);
        skip(1 hours);
        assertEq(v.locked(), 0);
    }

    /// F2 (fixed part): maxPrice is checked against the price really paid, in the same call, with nothing
    /// in between that the seller controls
    function testFuzz_fixed_F2_maxPriceBoundsWhatIsPaid(uint96 listed, uint96 raised, uint96 maxPrice) public {
        listed = uint96(bound(listed, 0, 100 ether)); raised = uint96(bound(raised, 0, 399 ether));
        maxPrice = uint96(bound(maxPrice, 0, 400 ether));
        _dep(400 ether); skip(1 hours);
        vm.prank(seller); punks.offerPunkForSale(0, listed);
        vm.prank(seller); punks.offerPunkForSale(0, raised);   // the seller changes his price in front of the call
        vm.prank(caller);
        if (raised > maxPrice) {
            vm.expectRevert(bytes("price moved")); v.buy(0, maxPrice);
            assertEq(address(v).balance, 400 ether);
        } else {
            v.buy(0, maxPrice);
            assertEq(address(v).balance, 400 ether - raised - 0.1 ether);
            assertEq(punks.pendingWithdrawals(seller), raised);
            assertLe(punks.pendingWithdrawals(seller), maxPrice);
        }
    }

    /// F2 RESIDUAL, by design (the vault is an ascending offer): whoever owns any punk still sets the price
    /// the vault pays, by calling buy() himself with the maxPrice he likes
    function test_PoC_F2_residual_listingAtWholeBalanceIsBought() public {
        _dep(400 ether); skip(1 hours);
        vm.startPrank(seller);
        uint256 ask = v.spendable() - 0.1 ether;
        punks.offerPunkForSale(0, ask);
        v.buy(0, ask);
        punks.withdraw();
        vm.stopPrank();
        assertEq(seller.balance, 400 ether);
        assertEq(address(v).balance, 0);
    }
}

/// Against the real CryptoPunksMarket on a mainnet fork (local node)
contract VaultForkAuditTest is Test {
    IPunks constant PUNKS = IPunks(0xb47e3cd837dDF8e4c57F05d70Ab865de6e193BBB);
    IRealPunks constant RP = IRealPunks(0xb47e3cd837dDF8e4c57F05d70Ab865de6e193BBB);
    PunkVault v;
    Collection c;
    address caller = address(uint160(uint256(keccak256("audit caller"))));
    address punkOwner;
    uint256 constant PUNK = 1234;

    function setUp() public {
        vm.createSelectFork("http://localhost:8545");
        v = new PunkVault();
        c = new Collection(address(v), address(0xB), 0, 0, bytes32(0), 0);
        punkOwner = PUNKS.punkIndexToAddress(PUNK);
        vm.deal(address(this), 100_000 ether);
    }

    function _dep(uint256 a) internal { (bool ok,) = address(v).call{value: a}(""); require(ok); }

    /// F2 RESIDUAL, by design: the vault holds 500 ETH of mint proceeds. One punk holder lists his punk at
    /// the whole spendable balance and calls buy() in the same transaction, with his own price as maxPrice.
    function test_PoC_F2_residual_fork_punkHolderTakesWholeVaultForOnePunk() public {
        // proceeds arrive through real mints (price capped at 1 ETH, so 500 of them)
        address minter = address(0x1111); vm.deal(minter, 10_000 ether);
        uint256 preexisting = address(v).balance;
        uint256 dustC = address(c).balance;                    // on the fork this address may already hold a wei
        vm.store(address(c), bytes32(uint256(1)), bytes32(uint256(1000))); // a rush 1,000 ahead of pace: price at the 1 ETH cap
        vm.startPrank(minter);
        uint256 i;
        while (address(v).balance < 500 ether) { c.mint{value: 1 ether}(bytes32(++i)); }
        vm.stopPrank();
        uint256 pot = address(v).balance;
        assertEq(pot - preexisting, i * 1 ether);
        assertEq(address(c).balance, dustC);                   // the Collection kept nothing of 500 mints
        skip(1 hours);
        assertEq(v.spendable(), pot);
        uint256 before = punkOwner.balance + RP.pendingWithdrawals(punkOwner);
        vm.startPrank(punkOwner);
        RP.offerPunkForSale(PUNK, pot - 0.1 ether);
        v.buy(PUNK, pot - 0.1 ether);
        vm.stopPrank();
        uint256 afterBal = punkOwner.balance + RP.pendingWithdrawals(punkOwner);
        assertEq(afterBal - before, pot);                      // price + his own reward
        assertEq(address(v).balance, 0);
        assertEq(PUNKS.punkIndexToAddress(PUNK), address(v));
        emit log_named_decimal_uint("ETH paid by the vault for one punk", pot, 18);
    }

    /// F2 (fixed part): an honest caller goes for a punk listed at 30 ETH; the seller raises the price in
    /// front of him. The honest transaction now reverts instead of emptying the vault, on the real market.
    function test_fixed_F2_fork_sellerCannotRaisePriceInFrontOfHonestCaller() public {
        _dep(300 ether); skip(1 hours);
        vm.prank(punkOwner); RP.offerPunkForSale(PUNK, 30 ether);
        uint256 bal = address(v).balance;
        uint256 snap = vm.snapshotState();
        // caller broadcasts v.buy(1234, 30 ETH)… seller front-runs:
        uint256 sp = v.spendable();
        vm.prank(punkOwner); RP.offerPunkForSale(PUNK, sp - 0.1 ether);
        vm.prank(caller); vm.expectRevert(bytes("price moved")); v.buy(PUNK, 30 ether);
        vm.prank(punkOwner); RP.offerPunkForSale(PUNK, 30 ether + 1);
        vm.prank(caller); vm.expectRevert(bytes("price moved")); v.buy(PUNK, 30 ether);
        assertEq(address(v).balance, bal);
        // without the front-run the same call pays exactly the listed price, and the real market credits
        // the seller with exactly what the vault sent
        vm.revertToState(snap);
        uint256 pw = RP.pendingWithdrawals(punkOwner);
        vm.prank(caller); v.buy(PUNK, 30 ether);
        assertEq(address(v).balance, bal - 30.1 ether);
        assertEq(RP.pendingWithdrawals(punkOwner), pw + 30 ether);
        assertEq(PUNKS.punkIndexToAddress(PUNK), address(v));
    }

    /// a seller who lowers his price in front of the call only makes the vault pay less
    function test_fork_sellerLoweringPriceIsFine() public {
        _dep(300 ether); skip(1 hours);
        vm.prank(punkOwner); RP.offerPunkForSale(PUNK, 30 ether);
        vm.prank(punkOwner); RP.offerPunkForSale(PUNK, 10 ether);
        uint256 bal = address(v).balance;
        vm.prank(caller); v.buy(PUNK, 30 ether);
        assertEq(address(v).balance, bal - 10.1 ether);
    }

    // ── behaviour of the real market the vault relies on ──

    function test_fork_zeroPriceListingCostsOnlyTheReward() public {
        _dep(1 ether); skip(1 hours);
        vm.prank(punkOwner); RP.offerPunkForSale(PUNK, 0);
        uint256 bal = address(v).balance;
        vm.prank(caller); v.buy(PUNK, type(uint256).max);
        assertEq(address(v).balance, bal - 0.1 ether);
        assertEq(PUNKS.punkIndexToAddress(PUNK), address(v));
    }

    function test_fork_notListedOutOfRangeAndPrivateOffersRefused() public {
        _dep(1000 ether); skip(1 hours);
        vm.prank(punkOwner); (bool ok,) = address(RP).call(abi.encodeWithSignature("punkNoLongerForSale(uint256)", PUNK)); require(ok);
        vm.expectRevert(bytes("not for sale")); v.buy(PUNK, type(uint256).max);
        vm.expectRevert(bytes("not for sale")); v.buy(10_000, type(uint256).max);
        vm.expectRevert(bytes("not for sale")); v.buy(type(uint256).max, type(uint256).max);
        vm.prank(punkOwner); RP.offerPunkForSaleToAddress(PUNK, 1 ether, address(v));
        vm.expectRevert(bytes("not for sale")); v.buy(PUNK, type(uint256).max);
        vm.prank(punkOwner); RP.offerPunkForSaleToAddress(PUNK, 1 ether, caller);
        vm.expectRevert(bytes("not for sale")); v.buy(PUNK, type(uint256).max);
    }

    /// transferPunk clears the offer on the real market, so a stale listing cannot make buyPunk throw
    function test_fork_transferClearsOfferNoStaleListing() public {
        _dep(100 ether); skip(1 hours);
        vm.startPrank(punkOwner);
        RP.offerPunkForSale(PUNK, 1 ether);
        RP.transferPunk(address(0x7777), PUNK);
        vm.stopPrank();
        (bool sale,,,,) = PUNKS.punksOfferedForSale(PUNK);
        assertFalse(sale);
        vm.expectRevert(bytes("not for sale")); v.buy(PUNK, type(uint256).max);
    }

    /// a punk given to the vault, or carrying somebody's bid, changes nothing; third-party bids stay withdrawable
    function test_fork_giftedPunkAndForeignBids() public {
        _dep(100 ether); skip(1 hours);
        address bidder = address(0xB1D); vm.deal(bidder, 10 ether);
        vm.prank(bidder); RP.enterBidForPunk{value: 5 ether}(PUNK);
        vm.prank(punkOwner); RP.offerPunkForSale(PUNK, 2 ether);
        vm.prank(caller); v.buy(PUNK, type(uint256).max);
        (bool has,, address b, uint256 val) = RP.punkBids(PUNK);
        assertTrue(has); assertEq(b, bidder); assertEq(val, 5 ether);   // bid untouched, vault can never accept it
        assertEq(RP.pendingWithdrawals(address(v)), 0);                 // nothing of the vault's stuck in the market
        vm.expectRevert(bytes("not for sale")); v.buy(PUNK, type(uint256).max);            // vault-owned punk cannot be "bought" again
        assertEq(RP.balanceOf(address(v)), 1);
    }

    function test_fork_exactBoundaryAndGas() public {
        vm.prank(punkOwner); RP.offerPunkForSale(PUNK, 30 ether);
        uint256 dust = address(v).balance;
        _dep(30.1 ether - dust - 1);
        skip(1 hours);
        vm.prank(caller); vm.expectRevert(bytes("not enough")); v.buy(PUNK, type(uint256).max);
        _dep(1);                                                        // re-locks only that 1 wei
        skip(1 hours);
        vm.prank(caller);
        uint256 g = gasleft(); v.buy(PUNK, 30 ether); emit log_named_uint("vault.buy gas on the real market", g - gasleft());
        assertEq(address(v).balance, 0);
    }

    /// informational: how many BuyMeAPunk tokens exist today (ids are not contiguous, minting is closed)
    function test_fork_bmapLiveSupplyVsReserve() public {
        IBmap bmap = IBmap(0x31eF8489aad3F94bB08D5659d55137c0AB1614d4);
        uint256 live; uint256 maxId;
        for (uint256 id; id < 900; ++id) {
            try bmap.ownerOf(id) returns (address o) { if (o != address(0)) { ++live; maxId = id; } } catch {}
        }
        emit log_named_uint("live BMAP tokens (ids 0..899)", live);
        emit log_named_uint("highest live BMAP id", maxId);
        assertGt(live, 0);
    }
}
