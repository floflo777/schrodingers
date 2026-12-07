// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

// Test doubles for the indexer integration tests (mocks of the external contracts).
import {Collection} from "./gen/Collection.sol";
import {PunkVault} from "./gen/PunkVault.sol";

contract MockBmap {
    mapping(uint256 => address) public ownerOf;
    function set(uint256 id, address o) external { ownerOf[id] = o; }
}

contract MockRenderer {
    function image(uint256, bytes32) external pure returns (string memory) { return "<svg/>"; }
}

/// Fake CryptoPunks market, installed at the real address with anvil_setCode.
contract MockPunks {
    struct Offer { bool isForSale; uint256 punkIndex; address seller; uint256 minValue; address onlySellTo; }
    mapping(uint256 => address) public punkIndexToAddress;
    mapping(uint256 => Offer) public punksOfferedForSale;

    function give(uint256 i, address to) external {
        punkIndexToAddress[i] = to;
        delete punksOfferedForSale[i];
    }
    function offerPunkForSale(uint256 i, uint256 minValue) external {
        require(punkIndexToAddress[i] == msg.sender);
        punksOfferedForSale[i] = Offer(true, i, msg.sender, minValue, address(0));
    }
    function buyPunk(uint256 i) external payable {
        Offer memory o = punksOfferedForSale[i];
        require(o.isForSale && msg.value >= o.minValue && o.seller == punkIndexToAddress[i]);
        punkIndexToAddress[i] = msg.sender;
        delete punksOfferedForSale[i];
        (bool ok,) = o.seller.call{value: msg.value}("");
        require(ok);
    }
}
