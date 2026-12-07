// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

// Fixtures of the core integration tests . gen/ is filled
// by test/helpers/anvil.ts at each run: a copy of src/ and of the `Signer` contract of
// test/Collection.t.sol, the reference to reproduce.
import {Signer} from "./gen/Signer.sol";
import {Collection} from "./gen/Collection.sol";
import {PunkVault} from "./gen/PunkVault.sol";

contract SignerHarness is Signer {
    function sk(bytes32 seed, bytes32 ctx, uint256 n, uint256 i) external pure returns (bytes32) { return _sk(seed, ctx, n, i); }
    function key(bytes32 seed, bytes32 ctx, uint256 n) external pure returns (bytes32) { return _key(seed, ctx, n); }
    function digits(bytes32 m) external pure returns (uint256[67] memory) { return _digits(m); }
    function sign(bytes32 seed, bytes32 ctx, uint256 n, bytes32 m) external pure returns (bytes32[67] memory) { return _sign(seed, ctx, n, m); }
}

contract MockBmap {
    mapping(uint256 => address) public ownerOf;
    mapping(address => uint256) public balanceOf;
    function set(uint256 id, address o) external {
        address old = ownerOf[id];
        if (old != address(0)) --balanceOf[old];
        ownerOf[id] = o;
        ++balanceOf[o];
    }
}

/// Fake CryptoPunks market, installed at the real address with anvil_setCode.
contract MockPunks {
    struct Offer { bool isForSale; uint256 punkIndex; address seller; uint256 minValue; address onlySellTo; }
    mapping(uint256 => address) public punkIndexToAddress;
    mapping(uint256 => Offer) public punksOfferedForSale;
    mapping(address => uint256) public balanceOf;

    function give(uint256 i, address to) external {
        address old = punkIndexToAddress[i];
        if (old != address(0)) --balanceOf[old];
        punkIndexToAddress[i] = to;
        ++balanceOf[to];
        delete punksOfferedForSale[i];
    }
    function offerPunkForSale(uint256 i, uint256 minValue) external {
        require(punkIndexToAddress[i] == msg.sender);
        punksOfferedForSale[i] = Offer(true, i, msg.sender, minValue, address(0));
    }
    function offerPunkForSaleToAddress(uint256 i, uint256 minValue, address to) external {
        require(punkIndexToAddress[i] == msg.sender);
        punksOfferedForSale[i] = Offer(true, i, msg.sender, minValue, to);
    }
    function buyPunk(uint256 i) external payable {
        Offer memory o = punksOfferedForSale[i];
        require(o.isForSale && (o.onlySellTo == address(0) || o.onlySellTo == msg.sender) && msg.value >= o.minValue);
        require(o.seller == punkIndexToAddress[i]);
        --balanceOf[o.seller];
        ++balanceOf[msg.sender];
        punkIndexToAddress[i] = msg.sender;
        delete punksOfferedForSale[i];
        (bool ok,) = o.seller.call{value: msg.value}("");
        require(ok);
    }
}
