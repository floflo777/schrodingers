// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";
import {Collection} from "../src/Collection.sol";
import {PunkVault, IPunks} from "../src/PunkVault.sol";

/// Reference signer: what the offline signing page must reproduce.
abstract contract Signer is Test {
    uint256 internal constant MINT_RAW = 1 << 255;
    uint256 internal constant FOUNDER_RAW = 1 << 254;
    /// a key context as the contract derives it: bound to the chain, the deployment and one use
    function _dctx(address collection, uint256 raw) internal view returns (bytes32) {
        return keccak256(abi.encode(vm.getChainId(), collection, raw)); // cheatcode read: via-IR may defer a plain block.chainid past vm.chainId()
    }
    function _sk(bytes32 seed, bytes32 ctx, uint256 n, uint256 i) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(seed, ctx, n, i));
    }
    function _walk(bytes32 h, bytes32 ctx, uint256 i, uint256 from, uint256 to) internal pure returns (bytes32) {
        for (uint256 s = from; s < to; ++s) h = keccak256(abi.encodePacked(h, ctx, uint8(i), uint8(s)));
        return h;
    }
    function _key(bytes32 seed, bytes32 ctx, uint256 n) internal pure returns (bytes32) {
        bytes32[67] memory tops;
        for (uint256 i; i < 67; ++i) tops[i] = _walk(_sk(seed, ctx, n, i), ctx, i, 0, 15);
        return keccak256(abi.encodePacked(tops));
    }
    function _digits(bytes32 m) internal pure returns (uint256[67] memory d) {
        uint256 c;
        for (uint256 i; i < 64; ++i) { d[i] = (uint256(m) >> (252 - 4 * i)) & 15; c += 15 - d[i]; }
        for (uint256 j; j < 3; ++j) d[64 + j] = (c >> (8 - 4 * j)) & 15;
    }
    function _sign(bytes32 seed, bytes32 ctx, uint256 n, bytes32 m) internal pure returns (bytes32[67] memory sig) {
        uint256[67] memory d = _digits(m);
        for (uint256 i; i < 67; ++i) sig[i] = _walk(_sk(seed, ctx, n, i), ctx, i, 0, d[i]);
    }
}

contract MockBmap {
    mapping(uint256 => address) public ownerOf;
    function set(uint256 id, address o) external { ownerOf[id] = o; }
}

contract MockRenderer {
    function image(uint256 id, bytes32 seed) external pure returns (string memory) { return string(abi.encodePacked(id, seed)); }
}

contract CollectionTest is Signer {
    Collection c;
    address vault = address(0xBA5E);
    MockBmap bmap;
    bytes32 constant ALICE = keccak256("alice seed");
    bytes32 constant BOB = keccak256("bob seed");
    bytes32 constant FOUNDER = keccak256("founder seed");
    address relayer = address(0xA11CE);
    address payee = address(0xCAFE);
    bytes32 fk0; bytes32 fk1;

    function setUp() public {
        bmap = new MockBmap();
        // founder keys are bound to the deployment, so the address must be known before the root is built
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        fk0 = _key(FOUNDER, _dctx(predicted, FOUNDER_RAW | 0), 0);
        fk1 = _key(FOUNDER, _dctx(predicted, FOUNDER_RAW | 1), 0);
        bytes32 l0 = keccak256(abi.encodePacked(uint256(0), fk0));
        bytes32 l1 = keccak256(abi.encodePacked(uint256(1), fk1));
        bytes32 root = l0 < l1 ? keccak256(abi.encodePacked(l0, l1)) : keccak256(abi.encodePacked(l1, l0));
        c = new Collection(vault, address(bmap), 808, 2, root, 0);
        assertEq(address(c), predicted);
        vm.deal(relayer, 100 ether);
    }

    /// context of every key a piece receives after its mint
    function _rc(uint256 id) internal view returns (bytes32) { return _dctx(address(c), id); }

    function _mintAlice() internal returns (uint256 id, bytes32 ctx) {
        ctx = c.mintContext(relayer);
        vm.prank(relayer);
        id = c.mint{value: 1 ether}(_key(ALICE, ctx, 0));
    }
    function _msgTransfer(uint256 id, bytes32 newKey) internal view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(c), id, c.keyOf(id), uint8(1), newKey));
    }

    function _msgList(uint256 id, uint96 pr, bytes32 next) internal view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(c), id, c.keyOf(id), uint8(2), pr, payee, next));
    }
    function _msgAccept(uint256 id, uint96 minP, bytes32 next) internal view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(c), id, c.keyOf(id), uint8(3), minP, payee, next));
    }

    function test_context_views_match_reference() public view {
        assertEq(c.mintContext(relayer), _dctx(address(c), MINT_RAW | uint160(relayer)));
        assertEq(c.founderContext(1), _dctx(address(c), FOUNDER_RAW | 1));
        assertEq(c.receivingContext(7), _dctx(address(c), 7));
        assertEq(c.signingContext(7), _dctx(address(c), 7)); // unminted or already moved: the receiving context
    }

    function test_price_curve() public {
        assertEq(c.price(), 0.02 ether);                       // on pace at the opening
        skip(40 hours); assertEq(c.price(), 0);                // far behind the pace: free
        uint256 bal = relayer.balance;
        vm.prank(relayer); c.mint{value: 1 ether}(bytes32(uint256(1)));
        assertEq(relayer.balance, bal);                        // free mint, the whole payment came back at once
        assertEq(c.pendingWithdrawals(relayer), 0);
        assertEq(vault.balance, 0);
        assertEq(address(c).balance, 0);
    }

    function test_rush_gets_expensive() public {
        // a crowd 1,000 mints ahead of the schedule hits the 1 ETH cap
        vm.store(address(c), bytes32(uint256(1)), bytes32(uint256(1000)));
        assertEq(c.price(), 1 ether);
        vm.store(address(c), bytes32(uint256(1)), bytes32(uint256(150)));
        assertEq(c.price(), 0.04 ether);                       // 150 ahead: doubled
    }

    function test_transfer_and_replay() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 bobKey = _key(BOB, _rc(id), 0);
        bytes32 m = _msgTransfer(id, bobKey);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, m);
        c.transfer(id, bobKey, sig);              // relayed by anyone
        assertEq(c.keyOf(id), bobKey);
        vm.expectRevert(); c.transfer(id, bobKey, sig); // replay dead
        // bob moves it on with his context-bound key
        bytes32 aliceKey2 = _key(ALICE, _rc(id), 0);
        c.transfer(id, aliceKey2, _sign(BOB, _rc(id), 0, _msgTransfer(id, aliceKey2)));
        assertEq(c.keyOf(id), aliceKey2);
        // a retired key can never come back on this piece
        bytes32 m2 = _msgTransfer(id, bobKey);
        bytes32[67] memory s2 = _sign(ALICE, _rc(id), 0, m2);
        vm.expectRevert(bytes("key")); c.transfer(id, bobKey, s2);
    }

    function test_relayer_cannot_redirect() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 bobKey = _key(BOB, _rc(id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _msgTransfer(id, bobKey));
        bytes32 evil = _key(keccak256("evil"), _rc(id), 0);
        vm.expectRevert(bytes("signature")); c.transfer(id, evil, sig);
    }

    function test_tampered_signature_fails() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 bobKey = _key(BOB, _rc(id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _msgTransfer(id, bobKey));
        sig[5] = keccak256(abi.encodePacked(sig[5], ctx, uint8(5), uint8(0)));
        vm.expectRevert(bytes("signature")); c.transfer(id, bobKey, sig);
    }

    function test_wrong_signer_fails() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 bobKey = _key(BOB, _rc(id), 0);
        bytes32[67] memory wrong = _sign(BOB, ctx, 0, _msgTransfer(id, bobKey));
        vm.expectRevert(bytes("signature")); c.transfer(id, bobKey, wrong);
    }

    function test_copied_fingerprint_is_useless_elsewhere() public {
        // attacker copies alice's mint key and mints with it from another address. Since the fix of F1 this
        // is allowed (keys are unique per context, not collection-wide) and it takes nothing from alice:
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 k = _key(ALICE, ctx, 0);
        address attacker = address(0xBAD); vm.deal(attacker, 10 ether);
        vm.prank(attacker); uint256 copy = c.mint{value: 2 ether}(k);
        // nobody can sign for the copy, not even alice: her key was built for her own mint context
        bytes32 y = _key(ALICE, _rc(copy), 0);
        bytes32 mc = keccak256(abi.encode(block.chainid, address(c), copy, c.keyOf(copy), uint8(1), y));
        bytes32[67] memory sc = _sign(ALICE, ctx, 0, mc);
        vm.expectRevert(bytes("signature")); c.transfer(copy, y, sc);
        // within one context a key still serves once
        vm.prank(relayer); vm.expectRevert(bytes("key")); c.mint{value: 2 ether}(k);
        // attacker front-runs a transfer by minting a piece on the recipient key: the transfer still works
        bytes32 bobKey = _key(BOB, _rc(id), 0);
        vm.prank(attacker); uint256 dead = c.mint{value: 2 ether}(bobKey);
        c.transfer(id, bobKey, _sign(ALICE, ctx, 0, _msgTransfer(id, bobKey)));
        assertEq(c.keyOf(id), bobKey);
        // and bob's key cannot sign for the attacker's piece (different context)
        bytes32 x = _key(BOB, _rc(dead), 0);
        bytes32 m = keccak256(abi.encode(block.chainid, address(c), dead, c.keyOf(dead), uint8(1), x));
        bytes32[67] memory s = _sign(BOB, _rc(id), 0, m);
        vm.expectRevert(bytes("signature")); c.transfer(dead, x, s);
    }

    function test_list_buy() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 next = _key(ALICE, _rc(id), 0);
        c.list(id, 3 ether, payee, next, _sign(ALICE, ctx, 0, _msgList(id, 3 ether, next)));
        bytes32 bobKey = _key(BOB, _rc(id), 0);
        address buyer = address(0xB0B); vm.deal(buyer, 10 ether);
        vm.prank(buyer); vm.expectRevert(bytes("price")); c.buy{value: 2 ether}(id, bobKey);
        vm.prank(buyer); vm.expectRevert(bytes("price")); c.buy{value: 3.5 ether}(id, bobKey); // exact price only
        vm.prank(buyer); c.buy{value: 3 ether}(id, bobKey);
        assertEq(c.keyOf(id), bobKey);
        assertEq(c.pendingWithdrawals(payee), 3 ether);
        assertEq(c.pendingWithdrawals(buyer), 0);
        assertEq(buyer.balance, 7 ether);
        vm.prank(payee); c.withdraw(); assertEq(payee.balance, 3 ether);
        vm.prank(buyer); vm.expectRevert(bytes("not listed")); c.buy{value: 3 ether}(id, bytes32(uint256(7)));
    }

    function test_delist_by_transfer_to_self() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        bytes32 k1 = _key(ALICE, _rc(id), 0); bytes32 k2 = _key(ALICE, _rc(id), 1);
        c.list(id, 3 ether, payee, k1, _sign(ALICE, ctx, 0, _msgList(id, 3 ether, k1)));
        c.transfer(id, k2, _sign(ALICE, _rc(id), 0, _msgTransfer(id, k2)));
        vm.expectRevert(bytes("not listed")); c.buy{value: 3 ether}(id, bytes32(uint256(7)));
    }

    function test_bid_accept_and_fallback() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        address bidder = address(0xB1D); vm.deal(bidder, 10 ether);
        bytes32 bobKey = _key(BOB, _rc(id), 0);
        vm.prank(bidder); c.bid{value: 2 ether}(id, bobKey);
        // alice signs an acceptance, but the bidder withdraws first (possible once the bid lock is over):
        // the signature still executes as a plain rotation
        bytes32 next = _key(ALICE, _rc(id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _msgAccept(id, 2 ether, next));
        vm.prank(bidder); vm.expectRevert(bytes("locked")); c.withdrawBid(id);
        skip(1 hours);
        vm.prank(bidder); c.withdrawBid(id);
        c.acceptBid(id, 2 ether, payee, next, sig);
        assertEq(c.keyOf(id), next);
        assertEq(c.pendingWithdrawals(payee), 0);
        // second round, the bid stays: sale goes through
        vm.prank(bidder); c.bid{value: 2 ether}(id, bobKey);
        bytes32 next2 = _key(ALICE, _rc(id), 1);
        c.acceptBid(id, 2 ether, payee, next2, _sign(ALICE, _rc(id), 0, _msgAccept(id, 2 ether, next2)));
        assertEq(c.keyOf(id), bobKey);
        assertEq(c.pendingWithdrawals(payee), 2 ether);
        assertEq(c.pendingWithdrawals(bidder), 2 ether); // the withdrawn first bid
    }

    function test_bmap_claim_once_per_id() public {
        address holder = address(0x1234);
        bmap.set(7, holder);
        bytes32 ctx = c.mintContext(holder);
        vm.prank(holder); uint256 id = c.claimBmap(7, _key(ALICE, ctx, 0));
        assertEq(c.keyOf(id), _key(ALICE, ctx, 0));
        vm.prank(holder); vm.expectRevert(bytes("claimed")); c.claimBmap(7, _key(ALICE, ctx, 1));
        address other = address(0x5678); bmap.set(7, other); // BMAP sold on: still claimed
        vm.prank(other); vm.expectRevert(bytes("claimed")); c.claimBmap(7, bytes32(uint256(9)));
        vm.prank(other); vm.expectRevert(bytes("not holder")); c.claimBmap(8, bytes32(uint256(9)));
    }

    function test_founder_claim() public {
        bytes32 l0 = keccak256(abi.encodePacked(uint256(0), fk0));
        bytes32 l1 = keccak256(abi.encodePacked(uint256(1), fk1));
        bytes32[] memory proof = new bytes32[](1);
        proof[0] = l1; uint256 id = c.claimFounder(0, fk0, proof);
        vm.expectRevert(bytes("slot")); c.claimFounder(0, fk0, proof);
        proof[0] = l0; vm.expectRevert(bytes("proof")); c.claimFounder(1, fk0, proof);
        c.claimFounder(1, fk1, proof);
        assertEq(c.founderMinted(), 2);
        bytes32 k = _key(FOUNDER, _rc(id), 0);
        c.transfer(id, k, _sign(FOUNDER, c.founderContext(0), 0, _msgTransfer(id, k)));
        assertEq(c.keyOf(id), k);
    }

    function test_mint_opens_at_start_time_and_closes_after_48h() public {
        Collection d = new Collection(vault, address(bmap), 808, 2, bytes32(0), block.timestamp + 1 days);
        assertEq(d.price(), 0.02 ether);
        vm.deal(address(this), 3 ether);
        vm.expectRevert(bytes("not open")); d.mint{value: 1 ether}(bytes32(uint256(1)));
        vm.warp(d.mintStart());
        assertEq(d.price(), 0.02 ether);
        d.mint{value: 1 ether}(bytes32(uint256(1)));
        vm.warp(d.mintStart() + 48 hours);
        vm.expectRevert(bytes("closed")); d.mint{value: 1 ether}(bytes32(uint256(2)));
    }

    function test_image_and_gas() public {
        (uint256 id, bytes32 ctx) = _mintAlice();
        assertEq(bytes(c.image(id)).length, 0);                 // no renderer yet
        MockRenderer r = new MockRenderer();
        vm.prank(address(0xBAD)); vm.expectRevert(bytes("renderer")); c.setRenderer(address(r));
        vm.expectRevert(bytes("renderer")); c.setRenderer(address(0x1234)); // not a contract
        c.setRenderer(address(r));
        vm.expectRevert(bytes("renderer")); c.setRenderer(address(r));      // once only
        string memory img = c.image(id);
        assertEq(keccak256(bytes(img)), keccak256(abi.encodePacked(id, c.seedOf(id))));
        assertTrue(c.canReceive(id, bytes32(uint256(7))));
        assertFalse(c.canReceive(id, c.keyOf(id)));
        assertFalse(c.canReceive(id, 0));
        assertFalse(c.canReceive(999, bytes32(uint256(7))));
        bytes32 bobKey = _key(BOB, _rc(id), 0);
        bytes32[67] memory sig = _sign(ALICE, ctx, 0, _msgTransfer(id, bobKey));
        uint256 g = gasleft(); c.transfer(id, bobKey, sig); emit log_named_uint("transfer exec gas", g - gasleft());
    }
}

contract VaultForkTest is Test {
    IPunks constant PUNKS = IPunks(0xb47e3cd837dDF8e4c57F05d70Ab865de6e193BBB);
    PunkVault v;
    uint256 dust;
    address caller = address(uint160(uint256(keccak256("pq caller"))));

    function setUp() public {
        vm.createSelectFork("http://localhost:8545");
        v = new PunkVault();
    }
    function _offer(uint256 punk, uint256 price) internal {
        address o = PUNKS.punkIndexToAddress(punk);
        vm.prank(o); (bool ok,) = address(PUNKS).call(abi.encodeWithSignature("offerPunkForSale(uint256,uint256)", punk, price));
        require(ok);
    }
    function test_buy_real_punk_vesting_reward() public {
        _offer(1234, 30 ether);
        vm.deal(address(this), 100 ether);
        dust = address(v).balance; // the fork may already hold dust at this address
        (bool ok,) = address(v).call{value: 31 ether}(""); require(ok);
        assertEq(v.spendable(), dust);
        vm.prank(caller); vm.expectRevert(bytes("not enough")); v.buy(1234, 30 ether);
        skip(30 minutes); assertEq(v.spendable(), 15.5 ether + dust);
        skip(30 minutes);
        vm.prank(caller); vm.expectRevert(bytes("price moved")); v.buy(1234, 30 ether - 1);
        vm.prank(caller); v.buy(1234, 30 ether);
        assertEq(PUNKS.punkIndexToAddress(1234), address(v));
        assertEq(caller.balance, 0.1 ether);
        assertEq(address(v).balance, 0.9 ether + dust);
    }
    function test_private_offer_refused() public {
        address o = PUNKS.punkIndexToAddress(1234);
        vm.prank(o); (bool ok,) = address(PUNKS).call(abi.encodeWithSignature("offerPunkForSaleToAddress(uint256,uint256,address)", 1234, 1 ether, address(v)));
        require(ok);
        vm.deal(address(v), 50 ether);
        vm.expectRevert(bytes("not for sale")); v.buy(1234, type(uint256).max);
    }
}
