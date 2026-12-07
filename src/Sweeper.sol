// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface ICollection {
    function buy(uint256 id, bytes32 key) external payable;
}

/// @notice Buys several listed cats in one transaction. It holds nothing between calls: each purchase
/// goes straight to the key the buyer chose (a key of the buyer's phrase), a cat whose listing changed
/// or was taken in the meantime is skipped, and whatever was not spent goes back to the caller.
contract Sweeper {
    ICollection public immutable collection;

    event Swept(address indexed buyer, uint256 bought, uint256 spent);

    constructor(ICollection collection_) {
        collection = collection_;
    }

    /// @param prices the listed price of each cat as the buyer saw it; a cat listed at any other price is skipped
    function sweep(uint256[] calldata ids, bytes32[] calldata keys, uint256[] calldata prices) external payable {
        uint256 n = ids.length;
        require(n > 0 && keys.length == n && prices.length == n, "lengths");
        uint256 spent;
        uint256 bought;
        for (uint256 i; i < n; ++i) {
            uint256 p = prices[i];
            if (p == 0 || spent + p > msg.value) continue;
            try collection.buy{value: p}(ids[i], keys[i]) {
                spent += p;
                ++bought;
            } catch {}
        }
        require(bought > 0, "none bought");
        if (msg.value > spent) {
            (bool ok,) = msg.sender.call{value: msg.value - spent}("");
            require(ok, "refund");
        }
        emit Swept(msg.sender, bought, spent);
    }
}
