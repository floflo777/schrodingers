// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IPunks {
    function buyPunk(uint256 punkIndex) external payable;
    function punkIndexToAddress(uint256 punkIndex) external view returns (address);
    function punksOfferedForSale(uint256 punkIndex)
        external view returns (bool isForSale, uint256 punkIndex_, address seller, uint256 minValue, address onlySellTo);
}

/// @notice Receives the mint proceeds and can do exactly one thing with them: buy a CryptoPunk
/// that is publicly for sale. Anyone may trigger a purchase and is paid REWARD for it.
/// There is no owner, no parameter and no way out: a punk bought here stays here forever.
/// A contract has no private key, so nothing here can be taken by breaking a signature scheme.
contract PunkVault {
    IPunks public constant PUNKS = IPunks(0xb47e3cd837dDF8e4c57F05d70Ab865de6e193BBB);
    uint256 public constant REWARD = 0.1 ether;
    uint256 public constant VEST = 1 hours;

    // Incoming ETH becomes spendable linearly, so a burst of deposits cannot be captured
    // in the same block by an overpriced listing. A new deposit joins what is still locked and
    // the remaining time becomes the amount-weighted average, so dust cannot stretch the wait.
    uint256 private unvested;
    uint256 private vestStart;
    uint256 private vestEnd;
    uint256 private entered = 1;

    event Deposit(uint256 amount);
    event PunkBought(uint256 indexed punkIndex, uint256 price, address indexed caller);

    receive() external payable {
        uint256 l = locked();
        uint256 rem = block.timestamp < vestEnd ? vestEnd - block.timestamp : 0;
        uint256 total = l + msg.value;
        if (total > 0) {
            uint256 newRem = (l * rem + msg.value * VEST) / total;
            unvested = total;
            vestStart = block.timestamp;
            vestEnd = block.timestamp + newRem;
        }
        emit Deposit(msg.value);
    }

    function locked() public view returns (uint256) {
        if (block.timestamp >= vestEnd) return 0;
        return unvested * (vestEnd - block.timestamp) / (vestEnd - vestStart);
    }

    function spendable() public view returns (uint256) {
        return address(this).balance - locked();
    }

    /// @param maxPrice the most the caller accepts to see paid, so a seller cannot raise his price in front of the call
    function buy(uint256 punkIndex, uint256 maxPrice) external {
        require(entered == 1, "reentrant");
        entered = 2;
        (bool isForSale,,, uint256 price, address onlySellTo) = PUNKS.punksOfferedForSale(punkIndex);
        require(isForSale && onlySellTo == address(0), "not for sale");
        require(price <= maxPrice, "price moved");
        require(price + REWARD <= spendable(), "not enough");
        PUNKS.buyPunk{value: price}(punkIndex);
        require(PUNKS.punkIndexToAddress(punkIndex) == address(this), "not bought");
        emit PunkBought(punkIndex, price, msg.sender);
        (bool ok,) = msg.sender.call{value: REWARD}("");
        require(ok, "reward");
        entered = 1;
    }
}
