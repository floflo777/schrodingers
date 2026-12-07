// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {Collection} from "../src/Collection.sol";
import {PunkVault} from "../src/PunkVault.sol";

/// Deploys the vault, then the collection. The founder keys depend on the collection address,
/// so the Merkle root must have been built for the address printed by `predict()` first.
///
///   forge script script/Deploy.s.sol --sig "predict(address)" <deployer>     (no transaction)
///   EXPECTED=<predicted> FOUNDER_ROOT=<root> MINT_START=<unix time> forge script script/Deploy.s.sol --rpc-url ... --broadcast
contract Deploy is Script {
    address constant BMAP = 0x31eF8489aad3F94bB08D5659d55137c0AB1614d4;
    uint256 constant BMAP_RESERVE = 808;
    uint256 constant FOUNDER_RESERVE = 150;

    /// The vault takes the deployer's next nonce, the collection the one after.
    function predict(address deployer) public view returns (address vault, address collection) {
        uint64 n = vm.getNonce(deployer);
        vault = vm.computeCreateAddress(deployer, n);
        collection = vm.computeCreateAddress(deployer, n + 1);
        console2.log("vault     ", vault);
        console2.log("collection", collection);
    }

    function run() external {
        address expected = vm.envAddress("EXPECTED");
        bytes32 root = vm.envBytes32("FOUNDER_ROOT");
        uint256 start = vm.envUint("MINT_START");
        require(root != 0, "root");
        require(start > block.timestamp, "start");
        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        (, address predicted) = predict(deployer);
        require(predicted == expected, "address moved: rebuild the founder root");
        PunkVault vault = new PunkVault();
        Collection c = new Collection(address(vault), BMAP, BMAP_RESERVE, FOUNDER_RESERVE, root, start);
        vm.stopBroadcast();
        require(address(c) == expected, "address");
        console2.log("vault     ", address(vault));
        console2.log("collection", address(c));
    }
}
