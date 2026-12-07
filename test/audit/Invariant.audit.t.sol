// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "./AuditBase.sol";

/// A minter that is a contract and refuses plain ETH unless told otherwise: its refunds go to the pull balance
contract PickyMinter {
    bool public open;
    function mint(Collection c, bytes32 key) external payable returns (uint256) { return c.mint{value: msg.value}(key); }
    function pull(Collection c) external { open = true; c.withdraw(); open = false; }
    receive() external payable { require(open); }
}

/// Drives the whole system (Collection + real PunkVault + ported punk market) with honest and hostile calls
/// and keeps a ghost model of who owns what.
contract Handler is AuditSigner {
    Collection public c;
    PunkVault public v;
    MockBmap public bmap;
    MockPunks public punks;

    address[4] public actors;
    bytes32[4] internal leaves;
    bytes32 internal constant FOUNDER = keccak256("founder");

    struct Own { bytes32 seed; bytes32 ctx; uint256 n; bytes32 key; }
    mapping(uint256 => Own) public own;      // ghost: who can sign for a piece
    mapping(uint256 => Own) internal bidOwn; // ghost: key behind the standing bid
    mapping(uint256 => bytes) internal lastSigned; // calldata of the last executed signed action per piece
    uint256 internal nonce;

    uint256 public stranded;    // well-formed signed actions that failed to execute
    uint256 public forged;      // hostile calls that went through
    uint256 public mismatch;    // outcomes that differ from the model
    uint256 public vaultIn;     // ETH sent to the vault through receive()
    uint256 public vaultOut;    // ETH the vault paid (punks + rewards)
    uint256 public punksBought;
    uint256[] public boughtList;
    mapping(bytes4 => uint256) public calls;

    PickyMinter public picky;
    mapping(uint256 => bytes32) public mintCtxOf; // ghost: context each piece was minted in
    uint256 public lastDeposit;   // time of the last non-zero deposit into the vault
    uint256 public sales;         // accepted bids
    uint256 public rotations;     // signed actions that ended as a plain rotation
    uint256 public refundsPulled; // refunds that fell back to the pull balance
    uint256 internal seenPrice;   // mint price at the end of the previous call
    uint256 internal seenSpendable;
    uint256 internal seenLocked;
    uint256 internal seenTime;

    /// between two calls nothing mints and nothing is bought: the price must not have risen, the spendable
    /// part of the vault must not have shrunk and its locked part must not have grown
    modifier track() {
        if (seenTime != 0) {
            if (c.price() > seenPrice) mismatch++;
            if (v.spendable() < seenSpendable) mismatch++;
            if (v.locked() > seenLocked) mismatch++;
        }
        _;
        seenPrice = c.price(); seenSpendable = v.spendable(); seenLocked = v.locked(); seenTime = vm.getBlockTimestamp();
    }

    constructor(Collection c_, PunkVault v_, MockBmap b_, MockPunks p_, bytes32[4] memory leaves_) {
        c = c_; v = v_; bmap = b_; punks = p_; leaves = leaves_;
        for (uint256 i; i < 4; ++i) {
            actors[i] = address(uint160(uint256(keccak256(abi.encode("actor", i)))));
            for (uint256 k; k < 5; ++k) punks.assign(i * 5 + k, actors[i]);
        }
        picky = new PickyMinter();
    }

    function _seed(address a) internal pure returns (bytes32) { return keccak256(abi.encode("seed", a)); }
    function _actor(uint256 a) internal view returns (address) { return actors[a % 4]; }
    function _fresh(address a, uint256 id) internal returns (Own memory o) {
        o.seed = _seed(a); o.ctx = _rc(c, id); o.n = ++nonce; o.key = _key(o.seed, o.ctx, o.n);
    }
    function _pick(uint256 s) internal view returns (bool ok, uint256 id) {
        uint256 t = c.totalSupply();
        if (t == 0) return (false, 0);
        return (true, s % t);
    }

    // ── mints ──

    function _stepRef(uint256 p) internal pure returns (uint256 n) {
        n = p * 101 / 100 + 0.001 ether;
        if (n > 1 ether) n = 1 ether;
    }

    function mint(uint256 a, uint256 slack) external track {
        calls[this.mint.selector]++;
        if (!c.mintOpen()) return;
        address who = _actor(a);
        uint256 p = c.price();
        uint256 val = p + slack % 1 ether;
        vm.deal(who, who.balance + val);
        uint256 before = who.balance;
        uint256 sp = v.spendable();
        Own memory o;
        o.seed = _seed(who); o.ctx = _dctx(address(c), MINT_RAW | uint160(who)); o.n = ++nonce; o.key = _key(o.seed, o.ctx, o.n);
        vm.prank(who);
        uint256 id = c.mint{value: val}(o.key);
        own[id] = o;
        mintCtxOf[id] = o.ctx;
        vaultIn += p;
        if (p > 0) lastDeposit = vm.getBlockTimestamp();
        if (who.balance != before - p) mismatch++;           // charged the price, the rest came back at once
        if (c.price() < p) mismatch++;                        // a mint never lowers the price
        if (v.spendable() != sp) mismatch++;                  // proceeds are never spendable at once
    }

    /// same, from a contract that refuses the refund: the excess must end up in its pull balance
    function mintPicky(uint256 slack) external track {
        calls[this.mintPicky.selector]++;
        if (!c.mintOpen()) return;
        uint256 p = c.price();
        uint256 extra = 1 + slack % 1 ether;
        vm.deal(address(this), p + extra);
        uint256 owed = c.pendingWithdrawals(address(picky));
        Own memory o;
        o.seed = _seed(address(picky)); o.ctx = _dctx(address(c), MINT_RAW | uint160(address(picky))); o.n = ++nonce;
        o.key = _key(o.seed, o.ctx, o.n);
        uint256 id = picky.mint{value: p + extra}(c, o.key);
        own[id] = o;
        mintCtxOf[id] = o.ctx;
        vaultIn += p;
        if (p > 0) lastDeposit = vm.getBlockTimestamp();
        refundsPulled++;
        if (c.pendingWithdrawals(address(picky)) != owed + extra || address(picky).balance != 0) mismatch++;
    }

    function pickyPull() external track {
        calls[this.pickyPull.selector]++;
        uint256 owed = c.pendingWithdrawals(address(picky));
        picky.pull(c);
        if (address(picky).balance != owed) mismatch++;
        vm.deal(address(picky), 0);
    }

    function claimBmap(uint256 a, uint256 bmapId) external track {
        calls[this.claimBmap.selector]++;
        bmapId = bmapId % 12;
        if (c.bmapClaimed(bmapId) || c.bmapMinted() >= c.bmapReserve()) return;
        address who = _actor(a);
        bmap.set(bmapId, who);
        Own memory o;
        o.seed = _seed(who); o.ctx = _dctx(address(c), MINT_RAW | uint160(who)); o.n = ++nonce; o.key = _key(o.seed, o.ctx, o.n);
        vm.prank(who);
        uint256 id = c.claimBmap(bmapId, o.key);
        own[id] = o;
        mintCtxOf[id] = o.ctx;
    }

    function claimFounder(uint256 slot) external track {
        calls[this.claimFounder.selector]++;
        slot = slot % 4;
        if (c.founderClaimed(slot)) return;
        Own memory o;
        o.seed = FOUNDER; o.ctx = _dctx(address(c), FOUNDER_RAW | slot); o.n = 0; o.key = _key(o.seed, o.ctx, 0);
        bytes32[] memory proof = new bytes32[](2);
        proof[0] = leaves[slot ^ 1];
        proof[1] = slot < 2 ? _pair(leaves[2], leaves[3]) : _pair(leaves[0], leaves[1]);
        uint256 id = c.claimFounder(slot, o.key, proof);
        own[id] = o;
        mintCtxOf[id] = o.ctx;
    }

    // ── signed actions: must always execute ──

    function transfer(uint256 idSeed, uint256 to) external track {
        calls[this.transfer.selector]++;
        (bool ok, uint256 id) = _pick(idSeed); if (!ok) return;
        Own memory o = own[id];
        Own memory nw = _fresh(_actor(to), id);
        bytes32[67] memory sig = _sign(o.seed, o.ctx, o.n, _mTransfer(c, id, nw.key));
        try c.transfer(id, nw.key, sig) {
            own[id] = nw;
            lastSigned[id] = abi.encodeCall(c.transfer, (id, nw.key, sig));
        } catch { stranded++; }
    }

    function list(uint256 idSeed, uint96 price, uint256 payeeSeed) external track {
        calls[this.list.selector]++;
        (bool ok, uint256 id) = _pick(idSeed); if (!ok) return;
        // one listing in nine is a rotation in disguise: price zero or zero payee
        price = payeeSeed % 9 == 1 ? 0 : uint96(bound(price, 1, payeeSeed % 7 == 0 ? type(uint96).max : 20 ether));
        Own memory o = own[id];
        address payee = payeeSeed % 9 == 2 ? address(0) : _actor(payeeSeed);
        Own memory nw = _fresh(_actor(uint256(uint160(payee)) >> 3), id);
        bool real = price > 0 && payee != address(0);
        bytes32[67] memory sig = _sign(o.seed, o.ctx, o.n, _mList(c, id, price, payee, nw.key));
        try c.list(id, price, payee, nw.key, sig) {
            own[id] = nw;
            lastSigned[id] = abi.encodeCall(c.list, (id, price, payee, nw.key, sig));
            (address lp, uint96 lpr) = c.listings(id);
            if (real) { if (lp != payee || lpr != price) mismatch++; }
            else { rotations++; if (lp != address(0) || lpr != 0) mismatch++; }
        } catch { stranded++; }
    }

    function acceptBid(uint256 idSeed, uint256 mode, uint256 payeeSeed) external track {
        calls[this.acceptBid.selector]++;
        (bool ok, uint256 id) = _pick(idSeed); if (!ok) return;
        // three times in four, go for a piece that carries a bid, so that real sales happen often
        if (mode % 4 != 0) {
            uint256 n = c.totalSupply();
            for (uint256 k; k < n; ++k) {
                (address bb,,,) = c.bids((id + k) % n);
                if (bb != address(0)) { id = (id + k) % n; break; }
            }
        }
        (address bBidder, uint96 bAmount, bytes32 bKey,) = c.bids(id);
        uint96 minPrice = mode % 3 == 0 ? bAmount : (mode % 3 == 1 ? 0 : bAmount + 1);
        address payee = mode % 7 == 0 ? address(0) : _actor(payeeSeed);
        Own memory o = own[id];
        Own memory nw = _fresh(_actor(payeeSeed), id);
        // the acceptance names nobody: it sells to whoever holds the bid, if the bid is high enough
        bool taken = payee != address(0) && bBidder != address(0) && bAmount >= minPrice
            && !c.keyUsed(id, bKey) && bKey != c.keyOf(id);
        uint256 before = c.pendingWithdrawals(payee);
        bytes32[67] memory sig = _sign(o.seed, o.ctx, o.n, _mAccept(c, id, minPrice, payee, nw.key));
        try c.acceptBid(id, minPrice, payee, nw.key, sig) {
            lastSigned[id] = abi.encodeCall(c.acceptBid, (id, minPrice, payee, nw.key, sig));
            if (taken) {
                sales++;
                if (bKey != bidOwn[id].key) mismatch++;
                own[id] = bidOwn[id];
                if (c.pendingWithdrawals(payee) != before + bAmount) mismatch++;
                (address nb,,,) = c.bids(id);
                if (nb != address(0)) mismatch++;
            } else {
                rotations++;
                own[id] = nw;
                if (c.pendingWithdrawals(payee) != before) mismatch++;
                (address nb, uint96 na,,) = c.bids(id);
                if (nb != bBidder || na != bAmount) mismatch++;   // a rotation never touches the bid
            }
        } catch { stranded++; }
    }

    // ── market without signature ──

    function buy(uint256 idSeed, uint256 buyerSeed, uint256 extra) external track {
        calls[this.buy.selector]++;
        (bool ok, uint256 id) = _pick(idSeed); if (!ok) return;
        (address payee, uint96 price) = c.listings(id);
        if (price == 0) return;
        address buyer = _actor(buyerSeed);
        vm.deal(buyer, buyer.balance + uint256(price) + 1);
        Own memory nw = _fresh(buyer, id);
        // anything but the exact price is refused, above as well as below
        if (extra % 4 == 0) {
            uint256 wrong = extra % 8 == 0 ? uint256(price) + 1 : uint256(price) - 1;
            vm.prank(buyer);
            try c.buy{value: wrong}(id, nw.key) { forged++; } catch {}
        }
        uint256 before = c.pendingWithdrawals(payee);
        uint256 bal = buyer.balance;
        vm.prank(buyer);
        c.buy{value: price}(id, nw.key);
        own[id] = nw;
        if (c.pendingWithdrawals(payee) != before + price) mismatch++;
        if (buyer.balance != bal - price) mismatch++;
    }

    function bid(uint256 idSeed, uint256 bidderSeed, uint256 amount) external track {
        calls[this.bid.selector]++;
        (bool ok, uint256 id) = _pick(idSeed); if (!ok) return;
        (address curBidder, uint96 cur,,) = c.bids(id);
        if (cur > type(uint96).max / 2) return;
        address bidder = _actor(bidderSeed);
        Own memory nw = _fresh(bidder, id);
        uint256 need = uint256(cur) + cur / 20;
        if (need <= cur) need = uint256(cur) + 1;
        // below the 5% step (or not above the standing bid): refused, and the standing bid does not move
        if (amount % 3 == 0) {
            uint256 low = bound(amount >> 8, 0, need - 1);
            vm.deal(bidder, bidder.balance + low);
            vm.prank(bidder);
            try c.bid{value: low}(id, nw.key) { forged++; } catch {}
            (address b2, uint96 a2,,) = c.bids(id);
            if (b2 != curBidder || a2 != cur) mismatch++;
            return;
        }
        amount = bound(amount, need, need + 5 ether);
        vm.deal(bidder, bidder.balance + amount);
        uint256 owedPrev = c.pendingWithdrawals(curBidder);
        vm.prank(bidder);
        c.bid{value: amount}(id, nw.key);
        bidOwn[id] = nw;
        if (cur > 0 && c.pendingWithdrawals(curBidder) != owedPrev + cur) mismatch++;
        (,,, uint256 t) = c.bids(id);
        if (t != vm.getBlockTimestamp()) mismatch++;
    }

    function withdrawBid(uint256 idSeed) external track {
        calls[this.withdrawBid.selector]++;
        (bool ok, uint256 id) = _pick(idSeed); if (!ok) return;
        (address bidder, uint96 amount,, uint256 placed) = c.bids(id);
        if (bidder == address(0)) return;
        uint256 owed = c.pendingWithdrawals(bidder);
        vm.prank(bidder);
        if (vm.getBlockTimestamp() < placed + 1 hours) {
            try c.withdrawBid(id) { forged++; } catch {}       // a locked bid must stay
            (address b2, uint96 a2,,) = c.bids(id);
            if (b2 != bidder || a2 != amount) mismatch++;
        } else {
            c.withdrawBid(id);                                 // an unlocked one must always be able to leave
            if (c.pendingWithdrawals(bidder) != owed + amount) mismatch++;
        }
    }

    function withdraw(uint256 a) external track {
        calls[this.withdraw.selector]++;
        address who = _actor(a);
        uint256 owed = c.pendingWithdrawals(who);
        uint256 before = who.balance;
        vm.prank(who);
        c.withdraw();
        if (who.balance != before + owed) mismatch++;
    }

    function warp(uint256 dt) external track {
        calls[this.warp.selector]++;
        // mostly short waits, so that locks, vesting and the price curve are caught mid-way
        skip(dt % 4 == 0 ? bound(dt >> 8, 1, 12 hours) : bound(dt >> 8, 1, 20 minutes));
    }

    // ── hostile ──

    function replay(uint256 idSeed) external track {
        calls[this.replay.selector]++;
        (bool ok, uint256 id) = _pick(idSeed); if (!ok) return;
        bytes memory cd = lastSigned[id];
        if (cd.length == 0) return;
        (bool s,) = address(c).call(cd);
        if (s) forged++;
    }

    /// a signature made by the owner of piece A, presented for piece B (same seed, same key counter)
    function crossPiece(uint256 aSeed, uint256 bSeed, uint256 to) external track {
        calls[this.crossPiece.selector]++;
        (bool ok, uint256 a) = _pick(aSeed); if (!ok) return;
        (, uint256 b) = _pick(bSeed);
        if (a == b) return;
        Own memory o = own[a];
        Own memory nw = _fresh(_actor(to), b);
        bytes32[67] memory sig = _sign(o.seed, o.ctx, o.n, _mTransfer(c, b, nw.key));
        try c.transfer(b, nw.key, sig) { forged++; } catch {}
    }

    function garbage(uint256 idSeed, bytes32 r, bytes32 newKey) external track {
        calls[this.garbage.selector]++;
        (bool ok, uint256 id) = _pick(idSeed); if (!ok) return;
        bytes32[67] memory sig;
        for (uint256 i; i < 67; ++i) sig[i] = keccak256(abi.encode(r, i));
        try c.transfer(id, newKey, sig) { forged++; } catch {}
    }

    /// a retired owner signs again with his old key
    function staleOwner(uint256 idSeed, uint256 to) external track {
        calls[this.staleOwner.selector]++;
        (bool ok, uint256 id) = _pick(idSeed); if (!ok) return;
        Own memory o = own[id];
        Own memory nw = _fresh(_actor(to), id);
        Own memory nw2 = _fresh(_actor(to), id);
        bytes32[67] memory sig = _sign(o.seed, o.ctx, o.n, _mTransfer(c, id, nw.key));
        try c.transfer(id, nw.key, sig) { own[id] = nw; } catch { stranded++; return; }
        // old key, new message, after the move
        bytes32 m = keccak256(abi.encode(block.chainid, address(c), id, o.key, uint8(1), nw2.key));
        try c.transfer(id, nw2.key, _sign(o.seed, o.ctx, o.n, m)) { forged++; } catch {}
        // and nobody can bring the old key back on the piece
        bytes32[67] memory back = _sign(nw.seed, nw.ctx, nw.n, _mTransfer(c, id, o.key));
        try c.transfer(id, o.key, back) { forged++; } catch {}
    }

    // ── vault ──

    function offerPunk(uint256 idx, uint256 price, bool priv) external track {
        calls[this.offerPunk.selector]++;
        idx = idx % 20;
        address o = punks.punkIndexToAddress(idx);
        if (o == address(v)) return;
        price = bound(price, 0, 3 ether);
        vm.prank(o);
        if (priv) punks.offerPunkForSaleToAddress(idx, price, address(v));
        else punks.offerPunkForSale(idx, price);
    }

    function vaultBuy(uint256 idx, uint256 callerSeed) external track {
        calls[this.vaultBuy.selector]++;
        idx = idx % 20;
        if (callerSeed % 3 != 0) {
            for (uint256 k; k < 20; ++k) {
                (bool fs,,,,) = punks.punksOfferedForSale((idx + k) % 20);
                if (fs) { idx = (idx + k) % 20; break; }
            }
        }
        (bool sale,,, uint256 price, address only) = punks.punksOfferedForSale(idx);
        uint256 spendable = v.spendable();
        address caller = _actor(callerSeed);
        // the caller's bound: the price, above it, or just below it
        uint256 maxPrice = callerSeed % 5 == 0 ? (price == 0 ? 0 : price - 1) : (callerSeed % 5 == 1 ? type(uint256).max : price);
        bool fair = sale && only == address(0) && price <= maxPrice && price + 0.1 ether <= spendable;
        uint256 cb = caller.balance; uint256 vb = address(v).balance;
        vm.prank(caller);
        try v.buy(idx, maxPrice) {
            if (!fair) mismatch++;
            if (punks.punkIndexToAddress(idx) != address(v)) mismatch++;
            if (caller.balance != cb + 0.1 ether || address(v).balance != vb - price - 0.1 ether) mismatch++;
            vaultOut += price + 0.1 ether;
            punksBought++;
            boughtList.push(idx);
        } catch {
            if (fair) mismatch++; // a fair purchase must go through
        }
    }

    function donate(uint256 amount) external track {
        calls[this.donate.selector]++;
        // zero, dust, ordinary and large deposits
        amount = amount % 4 == 0 ? 0 : (amount % 4 == 1 ? bound(amount >> 8, 1, 1000) : bound(amount >> 8, 0, amount % 4 == 2 ? 2 ether : 200 ether));
        uint256 sp = v.spendable();
        uint256 lk = v.locked();
        vm.deal(address(this), amount);
        (bool ok,) = address(v).call{value: amount}("");
        require(ok);
        vaultIn += amount;
        if (amount > 0) lastDeposit = vm.getBlockTimestamp();
        if (v.spendable() != sp) mismatch++;        // a deposit is never spendable at once and frees nothing
        if (v.locked() != lk + amount) mismatch++;
    }

    function boughtCount() external view returns (uint256) { return boughtList.length; }
}

/// Runs, depth and fail-on-revert are set in foundry.toml: 64 x 200 by default, 500 x 400 with FOUNDRY_PROFILE=heavy.
contract InvariantAuditTest is AuditSigner {
    Collection c;
    PunkVault v;
    MockBmap bmap;
    MockPunks punks;
    Handler h;
    address constant PUNKS = 0xb47e3cd837dDF8e4c57F05d70Ab865de6e193BBB;

    function setUp() public {
        vm.etch(PUNKS, address(new MockPunks()).code);
        punks = MockPunks(PUNKS);
        v = new PunkVault();
        bmap = new MockBmap();
        // founder keys are bound to the deployment: the Collection's address is needed before its root
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        bytes32[4] memory leaves;
        for (uint256 s; s < 4; ++s) {
            leaves[s] = keccak256(abi.encodePacked(s, _key(keccak256("founder"), _dctx(predicted, FOUNDER_RAW | s), 0)));
        }
        bytes32 root = _pair(_pair(leaves[0], leaves[1]), _pair(leaves[2], leaves[3]));
        // 30 public pieces and 4 founder slots, so those caps are reached within a run (the BMAP cap is unit-tested)
        c = new Collection(address(v), address(bmap), 9966, 4, root, 0);
        assertEq(address(c), predicted);
        h = new Handler(c, v, bmap, punks, leaves);
        targetContract(address(h));
        bytes4[] memory sel = new bytes4[](20);
        sel[0] = h.mint.selector; sel[1] = h.claimBmap.selector; sel[2] = h.claimFounder.selector;
        sel[3] = h.transfer.selector; sel[4] = h.list.selector; sel[5] = h.acceptBid.selector;
        sel[6] = h.buy.selector; sel[7] = h.bid.selector; sel[8] = h.withdrawBid.selector;
        sel[9] = h.withdraw.selector; sel[10] = h.warp.selector; sel[11] = h.replay.selector;
        sel[12] = h.crossPiece.selector; sel[13] = h.garbage.selector; sel[14] = h.staleOwner.selector;
        sel[15] = h.offerPunk.selector; sel[16] = h.vaultBuy.selector; sel[17] = h.donate.selector;
        sel[18] = h.mintPicky.selector; sel[19] = h.pickyPull.selector;
        targetSelector(FuzzSelector({addr: address(h), selectors: sel}));
    }

    /// ETH held by the Collection is exactly what it owes: pull payments plus standing bids.
    /// (mint refunds either leave in the same transaction or become a pull payment)
    function invariant_ethAccounting() public view {
        uint256 owed = c.pendingWithdrawals(address(h.picky())) + c.pendingWithdrawals(address(0));
        for (uint256 i; i < 4; ++i) owed += c.pendingWithdrawals(h.actors(i));
        uint256 n = c.totalSupply();
        for (uint256 id; id < n; ++id) { (, uint96 amt,,) = c.bids(id); owed += amt; }
        assertEq(address(c).balance, owed);
        assertEq(c.pendingWithdrawals(address(0)), 0);
    }

    /// a piece only ever moves the way the model says: by its owner's signature, a purchase or an accepted bid
    function invariant_ownershipFollowsModel() public view {
        uint256 n = c.totalSupply();
        for (uint256 id; id < n; ++id) {
            (, bytes32 ctx,, bytes32 key) = h.own(id);
            assertEq(c.keyOf(id), key);
            assertEq(c.signingContext(id), ctx);              // the view is what the handler's signatures were checked in
            assertEq(c.receivingContext(id), _rc(c, id));
            assertFalse(c.keyUsed(id, key));
            assertTrue(c.genesisKey(id) != 0);
            assertTrue(c.mintKeyUsed(h.mintCtxOf(id), c.genesisKey(id)));
            assertFalse(c.mintKeyUsed(_rc(c, id), c.genesisKey(id)));
            (address payee, uint96 price) = c.listings(id);
            assertEq(price == 0, payee == address(0));
            (address bidder, uint96 amt, bytes32 bkey, uint256 placed) = c.bids(id);
            assertEq(amt == 0, bidder == address(0));
            if (bidder != address(0)) { assertTrue(bkey != 0); assertLe(placed, vm.getBlockTimestamp()); assertGt(placed, 0); }
            else { assertEq(bkey, bytes32(0)); assertEq(placed, 0); }
        }
        assertEq(c.keyOf(n), bytes32(0));
    }

    function invariant_signedActionsAlwaysExecute() public view { assertEq(h.stranded(), 0); }
    function invariant_nothingForgedOrReplayed() public view { assertEq(h.forged(), 0); }
    function invariant_outcomesMatchModel() public view { assertEq(h.mismatch(), 0); }

    function invariant_supply() public view {
        assertEq(c.totalSupply(), c.publicMinted() + c.bmapMinted() + c.founderMinted());
        assertLe(c.publicMinted(), c.publicSupply());
        assertLe(c.bmapMinted(), c.bmapReserve());
        assertLe(c.founderMinted(), c.founderReserve());
        assertLe(c.totalSupply(), c.MAX_SUPPLY());
    }

    function invariant_price() public view {
        uint256 p = c.price();
        assertLe(p, c.MAX_PRICE());
        if (vm.getBlockTimestamp() >= c.mintStart() + c.MINT_WINDOW()) assertFalse(c.mintOpen());
    }

    /// the vault never owes more than it has, only ever pays for punks it ends up holding, and keeps them;
    /// everything it holds is spendable one VEST after the last deposit at the latest
    function invariant_vault() public view {
        assertGe(address(v).balance, v.locked());
        assertEq(v.spendable(), address(v).balance - v.locked());
        assertEq(address(v).balance, h.vaultIn() - h.vaultOut());
        if (vm.getBlockTimestamp() >= h.lastDeposit() + v.VEST()) assertEq(v.locked(), 0);
        uint256 n = h.boughtCount();
        for (uint256 i; i < n; ++i) assertEq(punks.punkIndexToAddress(h.boughtList(i)), address(v));
        assertEq(n, h.punksBought());
    }

    /// not a property: shows that the campaign really exercised each path
    function afterInvariant() public {
        emit log_named_uint("pieces minted", c.totalSupply());
        emit log_named_uint("signed transfers", h.calls(h.transfer.selector) + h.calls(h.staleOwner.selector));
        emit log_named_uint("signed listings", h.calls(h.list.selector));
        emit log_named_uint("signed bid acceptances", h.calls(h.acceptBid.selector));
        emit log_named_uint("  of which sold to the standing bid", h.sales());
        emit log_named_uint("signed actions ending as plain rotations", h.rotations());
        emit log_named_uint("refunds that fell back to the pull balance", h.refundsPulled());
        emit log_named_uint("punks bought by the vault", h.punksBought());
        emit log_named_uint("vault ETH in", h.vaultIn());
    }
}
