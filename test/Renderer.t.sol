// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Renderer} from "../src/Renderer.sol";

/// Exposes the drawing stage for any combination of traits, including those no seed has drawn yet.
contract RendererHarness is Renderer {
    constructor() Renderer(address(0)) {}

    /// Hash chain over every mouth, neck, mark, coat and background of one (kind, head, eyes).
    function comboHash(uint8 kind, uint8 head, uint8 eyes) external pure returns (bytes32 h) {
        Cat memory c;
        c.kind = kind;
        c.slot[0] = head;
        c.slot[1] = eyes;
        uint256 free;
        assembly {
            free := mload(0x40)
        }
        for (uint8 mouth = 0; mouth <= 3; mouth++) {
            for (uint8 neck = 0; neck <= 8; neck++) {
                for (uint8 mark = 0; mark <= 3; mark++) {
                    for (uint8 coat = 0; coat <= 1; coat++) {
                        for (uint8 bg = 0; bg < 3; bg++) {
                            (c.slot[2], c.slot[3], c.slot[4], c.slot[5], c.bg) = (mouth, neck, mark, coat, bg);
                            (uint256[] memory px,) = _pixels(c);
                            h = keccak256(abi.encodePacked(h, keccak256(abi.encodePacked(px))));
                            assembly {
                                mstore(0x40, free) // reuse the memory of the previous render
                            }
                        }
                    }
                }
            }
        }
    }
}

/// The on-chain renderer against the TypeScript reference: every one of the 606,528 combinations
/// of type, traits and background must give the same 576 pixels. The expected hashes are written
/// by app/packages/art/scripts/gen-renderer.ts.
contract RendererTest is Test {
    RendererHarness r;
    bytes golden;

    function setUp() public {
        r = new RendererHarness();
        golden = vm.readFileBinary("test/golden/renderer-combos.bin");
        assertEq(golden.length, 6 * 13 * 9 * 32);
    }

    function _kind(uint8 kind) internal view {
        for (uint8 head = 0; head <= 12; head++) {
            for (uint8 eyes = 0; eyes <= 8; eyes++) {
                uint256 at = ((uint256(kind) * 13 + head) * 9 + eyes) * 32;
                bytes32 want;
                bytes memory g = golden;
                assembly {
                    want := mload(add(add(g, 32), at))
                }
                assertEq(r.comboHash(kind, head, eyes), want);
            }
        }
    }

    function test_pixels_ginger() public view { _kind(0); }
    function test_pixels_grey() public view { _kind(1); }
    function test_pixels_white() public view { _kind(2); }
    function test_pixels_zombie() public view { _kind(3); }
    function test_pixels_alien() public view { _kind(4); }
    function test_pixels_schrodinger() public view { _kind(5); }

    function test_runtime_fits_the_code_size_limit() public view {
        assertLt(address(r).code.length, 24_576);
    }
}
