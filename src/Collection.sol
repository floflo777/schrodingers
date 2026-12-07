// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {WOTS} from "./WOTS.sol";

interface IERC721 {
    function ownerOf(uint256 id) external view returns (address);
}

/// @notice 10,000 pieces owned by hash-based one-time keys instead of Ethereum addresses.
/// A piece belongs to a key fingerprint. Moving it takes a Winternitz signature from that key,
/// which also names the next key. Anyone may relay a signed action: the sender of the
/// transaction has no power over the piece. No owner, no admin, nothing upgradable.
interface IRenderer {
    function image(uint256 id, bytes32 seed) external view returns (string memory);
}

contract Collection {
    uint256 public constant MAX_SUPPLY = 10_000;
    uint256 public constant MAX_PRICE = 1 ether;      // the price never exceeds it
    // The public mint follows a target pace: the whole public supply over TARGET_DURATION. The price
    // depends only on how far ahead of that pace the mint is: on pace it is PACE_PRICE, every DOUBLING
    // mints ahead doubles it, every DOUBLING mints behind halves it, down to zero. No admin, no oracle.
    uint256 public constant TARGET_DURATION = 24 hours;
    uint256 public constant PACE_PRICE = 0.02 ether;
    uint256 public constant DOUBLING = 150;
    uint256 public constant MINT_WINDOW = 48 hours;   // the public mint closes for good after this
    uint256 public constant BID_LOCK = 1 hours;       // a bid cannot be withdrawn before this delay

    uint256 internal constant MINT_CTX = 1 << 255;    // | minter address
    uint256 internal constant FOUNDER_CTX = 1 << 254; // | founder slot index

    address public immutable vault;
    IERC721 public immutable bmap;
    uint256 public immutable bmapReserve;
    uint256 public immutable founderReserve;
    bytes32 public immutable founderRoot;
    uint256 public immutable publicSupply;
    uint256 public immutable mintStart;

    uint256 public totalSupply;
    uint256 public publicMinted;
    uint256 public bmapMinted;
    uint256 public founderMinted;

    struct Listing { address payee; uint96 price; }
    struct Bid { address bidder; uint96 amount; bytes32 key; uint256 time; }

    mapping(uint256 => bytes32) public keyOf;      // current key fingerprint of a piece
    mapping(uint256 => bytes32) public genesisKey; // first key ever
    mapping(uint256 => bytes32) public seedOf;     // hash of the mint context and genesis key: unique, fixes the image

    /// The image is drawn by a separate contract. The deployer can point to it once, then never again.
    address public immutable deployer;
    address public renderer;
    mapping(uint256 => bytes32) public mintCtx;    // context of the mint key, cleared at first move
    mapping(uint256 => mapping(bytes32 => bool)) public keyUsed; // per piece, a key serves once
    mapping(bytes32 => mapping(bytes32 => bool)) public mintKeyUsed; // per mint context, a key serves once
    mapping(uint256 => Listing) public listings;
    mapping(uint256 => Bid) public bids;
    mapping(uint256 => bool) public bmapClaimed;
    mapping(uint256 => bool) public founderClaimed;
    mapping(address => uint256) public pendingWithdrawals;

    /// kind: 0 public, 1 BuyMeAPunk claim, 2 founder claim
    event Minted(uint256 indexed id, bytes32 key, uint256 price, bytes32 indexed ctx, uint8 kind);
    event RendererSet(address renderer);
    event Moved(uint256 indexed id, bytes32 fromKey, bytes32 toKey);
    event Listed(uint256 indexed id, uint256 price, address payee);
    event Sold(uint256 indexed id, uint256 price, bytes32 toKey);
    event BidPlaced(uint256 indexed id, address indexed bidder, uint256 amount, bytes32 key);
    event BidWithdrawn(uint256 indexed id, address indexed bidder, uint256 amount);

    /// @param mintStart_ when the public mint opens (zero means now). It closes MINT_WINDOW later. Free claims are open from deployment, forever.
    constructor(address vault_, address bmap_, uint256 bmapReserve_, uint256 founderReserve_, bytes32 founderRoot_, uint256 mintStart_) {
        deployer = msg.sender;
        require(bmapReserve_ + founderReserve_ < MAX_SUPPLY);
        vault = vault_;
        bmap = IERC721(bmap_);
        bmapReserve = bmapReserve_;
        founderReserve = founderReserve_;
        founderRoot = founderRoot_;
        publicSupply = MAX_SUPPLY - bmapReserve_ - founderReserve_;
        mintStart = mintStart_ == 0 ? block.timestamp : mintStart_;
    }

    // ───────────────────────── mint ─────────────────────────

    /// @notice current public mint price, from the pace alone (see TARGET_DURATION)
    function price() public view returns (uint256 p) {
        uint256 elapsed = block.timestamp > mintStart ? block.timestamp - mintStart : 0;
        // mints ahead of the schedule, in units of 1/TARGET_DURATION mint: can be negative
        int256 ahead = int256(publicMinted * TARGET_DURATION) - int256(elapsed * publicSupply);
        int256 unit = int256(DOUBLING * TARGET_DURATION);
        int256 q = ahead / unit;                       // whole doublings, rounded toward minus infinity
        if (ahead % unit < 0) --q;
        uint256 r = uint256(ahead - q * unit);         // remainder in [0, unit)
        if (q >= 6) return MAX_PRICE;                  // PACE_PRICE * 2**6 is above MAX_PRICE
        if (q <= -64) return 0;
        p = q >= 0 ? PACE_PRICE << uint256(q) : PACE_PRICE >> uint256(-q);
        p += p * r / uint256(unit);                    // linear between two doublings
        if (p > MAX_PRICE) p = MAX_PRICE;
    }

    /// @notice true while the public mint accepts mints
    function mintOpen() public view returns (bool) {
        return block.timestamp >= mintStart && block.timestamp < mintStart + MINT_WINDOW && publicMinted < publicSupply;
    }

    /// @notice mint one piece for `key`, a key built for the context `mintContext(msg.sender)`.
    /// msg.value is the most the caller accepts to pay: anything above the price is sent back.
    /// One public mint per transaction, so a batch costs one full transaction per piece.
    function mint(bytes32 key) external payable returns (uint256 id) {
        require(block.timestamp >= mintStart, "not open");
        require(block.timestamp < mintStart + MINT_WINDOW, "closed");
        require(publicMinted < publicSupply, "sold out");
        assembly {
            if tload(0) { revert(0, 0) }
            tstore(0, 1)
        }
        uint256 p = price();
        require(msg.value >= p, "price");
        ++publicMinted;
        id = _mint(key, _ctx(MINT_CTX | uint160(msg.sender)), p, 0);
        if (p > 0) {
            (bool ok,) = vault.call{value: p}("");
            require(ok, "vault");
        }
        if (msg.value > p) _refund(msg.sender, msg.value - p);
    }

    function _refund(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount, gas: 30_000}("");
        if (!ok) pendingWithdrawals[to] += amount;
    }

    /// @notice one free piece per BuyMeAPunk token, claimed by its current holder
    function claimBmap(uint256 bmapId, bytes32 key) external returns (uint256 id) {
        require(bmap.ownerOf(bmapId) == msg.sender, "not holder");
        require(!bmapClaimed[bmapId], "claimed");
        require(bmapMinted < bmapReserve, "reserve empty");
        bmapClaimed[bmapId] = true;
        ++bmapMinted;
        id = _mint(key, _ctx(MINT_CTX | uint160(msg.sender)), 0, 1);
    }

    /// @notice founder pieces, fixed at deployment as a Merkle root of (slot, key) pairs. Anyone may relay.
    /// The key must be built for the context `founderContext(slot)`.
    function claimFounder(uint256 slot, bytes32 key, bytes32[] calldata proof) external returns (uint256 id) {
        require(slot < founderReserve && !founderClaimed[slot], "slot");
        bytes32 node = keccak256(abi.encodePacked(slot, key));
        for (uint256 i; i < proof.length; ++i) {
            bytes32 s = proof[i];
            node = node < s ? keccak256(abi.encodePacked(node, s)) : keccak256(abi.encodePacked(s, node));
        }
        require(node == founderRoot, "proof");
        founderClaimed[slot] = true;
        ++founderMinted;
        id = _mint(key, _ctx(FOUNDER_CTX | slot), 0, 2);
    }

    function _mint(bytes32 key, bytes32 ctx, uint256 paid, uint8 kind) private returns (uint256 id) {
        require(key != 0 && !mintKeyUsed[ctx][key], "key");
        id = totalSupply++;
        mintKeyUsed[ctx][key] = true;
        keyOf[id] = key;
        genesisKey[id] = key;
        seedOf[id] = keccak256(abi.encode(ctx, key));
        mintCtx[id] = ctx;
        emit Minted(id, key, paid, ctx, kind);
    }

    // ───────────────────── signed actions ─────────────────────
    // Every signed action is always executable once signed and always retires the signing key.

    /// @notice give the piece to `newKey` (a key built for context `id`). Also the way to cancel a listing.
    function transfer(uint256 id, bytes32 newKey, bytes32[67] calldata sig) external {
        _auth(id, keccak256(abi.encode(block.chainid, address(this), id, keyOf[id], uint8(1), newKey)), sig);
        _move(id, newKey);
    }

    /// @notice put the piece on sale at `price_`, proceeds to `payee`. The piece moves to the seller's `nextKey`.
    /// A zero price or payee lists nothing and is a plain rotation.
    function list(uint256 id, uint96 price_, address payee, bytes32 nextKey, bytes32[67] calldata sig) external {
        _auth(id, keccak256(abi.encode(block.chainid, address(this), id, keyOf[id], uint8(2), price_, payee, nextKey)), sig);
        _move(id, nextKey);
        if (price_ > 0 && payee != address(0)) {
            listings[id] = Listing(payee, price_);
            emit Listed(id, price_, payee);
        }
    }

    /// @notice sell to the standing bid if it is at least `minPrice`, whoever placed it.
    /// Otherwise nothing is sold and the piece simply moves to the seller's `nextKey`.
    function acceptBid(uint256 id, uint96 minPrice, address payee, bytes32 nextKey, bytes32[67] calldata sig) external {
        _auth(id, keccak256(abi.encode(block.chainid, address(this), id, keyOf[id], uint8(3), minPrice, payee, nextKey)), sig);
        Bid memory b = bids[id];
        if (payee != address(0) && b.bidder != address(0) && b.amount >= minPrice && !keyUsed[id][b.key] && b.key != keyOf[id]) {
            delete bids[id];
            pendingWithdrawals[payee] += b.amount;
            _move(id, b.key);
            emit Sold(id, b.amount, b.key);
        } else {
            _move(id, nextKey);
        }
    }

    function _auth(uint256 id, bytes32 m, bytes32[67] calldata sig) private view {
        bytes32 key = keyOf[id];
        require(key != 0, "no piece");
        require(WOTS.fingerprint(m, sig, signingContext(id)) == key, "signature");
    }

    function _move(uint256 id, bytes32 newKey) private {
        bytes32 old = keyOf[id];
        require(newKey != 0 && newKey != old && !keyUsed[id][newKey], "key");
        keyUsed[id][old] = true;
        delete mintCtx[id];
        delete listings[id];
        keyOf[id] = newKey;
        emit Moved(id, old, newKey);
    }

    // ───────────────────── market, no signature ─────────────────────

    /// @notice buy a listed piece for `key` (a key built for `receivingContext(id)`), at exactly its listed price
    function buy(uint256 id, bytes32 key) external payable {
        Listing memory l = listings[id];
        require(l.price > 0, "not listed");
        require(msg.value == l.price, "price");
        pendingWithdrawals[l.payee] += l.price;
        _move(id, key);
        emit Sold(id, l.price, key);
    }

    /// @notice bid on a piece for `key` (built for `receivingContext(id)`). A bid at least 5% higher
    /// replaces and refunds the standing one. A bid stays in place for at least BID_LOCK.
    function bid(uint256 id, bytes32 key) external payable {
        require(keyOf[id] != 0, "no piece");
        require(key != 0 && !keyUsed[id][key] && key != keyOf[id], "key");
        Bid memory b = bids[id];
        require(msg.value > 0 && msg.value <= type(uint96).max, "bid");
        // a standing bid whose key can no longer receive the piece is dead and sets no bar
        if (canReceive(id, b.key)) require(msg.value >= uint256(b.amount) + b.amount / 20 && msg.value > b.amount, "bid");
        if (b.amount > 0) pendingWithdrawals[b.bidder] += b.amount;
        bids[id] = Bid(msg.sender, uint96(msg.value), key, block.timestamp);
        emit BidPlaced(id, msg.sender, msg.value, key);
    }

    function withdrawBid(uint256 id) external {
        Bid memory b = bids[id];
        require(b.bidder == msg.sender, "not bidder");
        require(block.timestamp >= b.time + BID_LOCK || !canReceive(id, b.key), "locked");
        delete bids[id];
        pendingWithdrawals[msg.sender] += b.amount;
        emit BidWithdrawn(id, msg.sender, b.amount);
    }

    function withdraw() external {
        uint256 amount = pendingWithdrawals[msg.sender];
        pendingWithdrawals[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok, "send");
    }

    // ───────────────────────── views ─────────────────────────

    // A context binds a key to this deployment and to one use, so the same seed never yields
    // the same key on another chain, another contract, another piece or another minter.
    function _ctx(uint256 raw) private view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), raw));
    }

    /// @notice the context of the key that currently owns the piece (the one that signs)
    function signingContext(uint256 id) public view returns (bytes32 ctx) {
        ctx = mintCtx[id];
        if (ctx == 0) ctx = _ctx(id);
    }

    /// @notice the context any new key for this piece must be built for (transfer, buy, bid, next key)
    function receivingContext(uint256 id) external view returns (bytes32) {
        return _ctx(id);
    }

    function mintContext(address minter) external view returns (bytes32) {
        return _ctx(MINT_CTX | uint160(minter));
    }

    function founderContext(uint256 slot) external view returns (bytes32) {
        return _ctx(FOUNDER_CTX | slot);
    }

    /// @notice true if `key` can become the owner of piece `id` (transfer destination, buy, bid, next key)
    function canReceive(uint256 id, bytes32 key) public view returns (bool) {
        bytes32 cur = keyOf[id];
        return cur != 0 && key != 0 && key != cur && !keyUsed[id][key];
    }

    /// @notice set the contract that draws the pieces. Once, by the deployer, for ever.
    function setRenderer(address renderer_) external {
        require(msg.sender == deployer && renderer == address(0) && renderer_.code.length > 0, "renderer");
        renderer = renderer_;
        emit RendererSet(renderer_);
    }

    /// @notice the image of a piece, a function of its seed only, so it never changes
    function image(uint256 id) external view returns (string memory) {
        bytes32 seed = seedOf[id];
        require(seed != 0, "no piece");
        if (renderer == address(0)) return "";
        return IRenderer(renderer).image(id, seed);
    }
}
