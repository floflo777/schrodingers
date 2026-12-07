// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {RendererData as D} from "./RendererData.sol";

interface ISeeds {
    function seedOf(uint256 id) external view returns (bytes32);
}

/// @title Renderer
/// @notice Draws a cat from its seed, entirely on chain. The traits and the 24x24 image are a pure
/// function of the seed fixed at mint, so they can never change. This contract reproduces the
/// reference implementation (app/packages/art) bit for bit: same traits, same pixels, same SVG.
/// It holds no state and has no owner.
contract Renderer {
    /// @dev kind: 0 ginger, 1 grey, 2 white, 3 zombie, 4 alien, 5 schrodinger.
    /// slot: head, eyes, mouth, neck, mark, coat; 0 means none, otherwise 1 + the value's position
    /// in its list (see RendererData.NAME_OFFSETS). bg: 0 slate, 1 purple, 2 brick.
    struct Cat {
        uint8 kind;
        uint8[6] slot;
        uint8 bg;
    }

    uint256 private constant SIZE = 24;
    // grid codes, in the order of ".KOsWPkBACGgML"
    bytes1 private constant EMPTY = 0x00;
    bytes1 private constant OUTLINE = 0x01;
    bytes1 private constant FUR = 0x02;
    bytes1 private constant STRIPE = 0x03;
    bytes1 private constant WHITE = 0x04;
    bytes1 private constant PINK = 0x05;
    bytes1 private constant DARK = 0x0c;
    // slots
    uint256 private constant HEAD = 0;
    uint256 private constant EYES = 1;
    uint256 private constant MOUTH = 2;
    uint256 private constant NECK = 3;
    uint256 private constant MARK = 4;
    uint256 private constant COAT = 5;

    /// @notice the collection whose seeds `metadata` reads
    ISeeds public immutable collection;

    constructor(address collection_) {
        collection = ISeeds(collection_);
    }

    // ---- public interface -------------------------------------------------------------------

    /// @notice the image of a piece as a data URI holding an SVG. Called by the collection.
    function image(uint256, bytes32 seed) external pure returns (string memory) {
        return string(abi.encodePacked("data:image/svg+xml;base64,", _base64(_svg(_cat(seed)))));
    }

    /// @notice the SVG of a seed, as plain text
    function svg(bytes32 seed) external pure returns (string memory) {
        return string(_svg(_cat(seed)));
    }

    /// @notice the 24x24 image of a seed as 1,728 bytes: RGB, row by row from the top left
    function pixels(bytes32 seed) external pure returns (bytes memory rgb) {
        (uint256[] memory px,) = _pixels(_cat(seed));
        rgb = new bytes(SIZE * SIZE * 3);
        for (uint256 i = 0; i < SIZE * SIZE; i++) {
            rgb[i * 3] = bytes1(uint8(px[i] >> 16));
            rgb[i * 3 + 1] = bytes1(uint8(px[i] >> 8));
            rgb[i * 3 + 2] = bytes1(uint8(px[i]));
        }
    }

    /// @notice the traits of a seed as numbers (see the Cat struct)
    function traits(bytes32 seed) external pure returns (uint8 kind, uint8[6] memory slots, uint8 background) {
        Cat memory c = _cat(seed);
        return (c.kind, c.slot, c.bg);
    }

    /// @notice the traits of a seed as display names; an empty slot reads "None".
    /// Slots are head, eyes, mouth, neck, mark, coat.
    function traitNames(bytes32 seed) external pure returns (string memory kind, string[6] memory slots, string memory background) {
        Cat memory c = _cat(seed);
        kind = _name(c.kind);
        for (uint256 i = 0; i < 6; i++) slots[i] = c.slot[i] == 0 ? "None" : _name(_valueName(i, c.slot[i]));
        background = _name(41 + c.bg);
    }

    /// @notice name, traits and image of a minted piece, as a data URI holding the usual JSON
    function metadata(uint256 id) external view returns (string memory) {
        bytes32 seed = collection.seedOf(id);
        require(seed != 0, "no piece");
        Cat memory c = _cat(seed);
        bytes memory attrs = abi.encodePacked('{"trait_type":"Type","value":"', _name(c.kind), '"}');
        for (uint256 i = 0; i < 6; i++) {
            if (c.slot[i] == 0) continue;
            attrs = abi.encodePacked(attrs, ',{"trait_type":"', _name(44 + i), '","value":"', _name(_valueName(i, c.slot[i])), '"}');
        }
        bytes memory json = abi.encodePacked(
            '{"name":"Schrodingers #', _decimal(id),
            '","description":"A pixel cat held by a one-time hash-based key instead of a wallet address. Traits and image are computed on chain from the seed fixed at mint.","image":"data:image/svg+xml;base64,',
            _base64(_svg(c)), '","attributes":[', attrs, "]}"
        );
        return string(abi.encodePacked("data:application/json;base64,", _base64(json)));
    }

    // ---- seed to traits ---------------------------------------------------------------------

    /// @dev Every choice consumes the seed by division: draw(m) = s % m, then s = s / m.
    function _cat(bytes32 seed) internal pure returns (Cat memory c) {
        uint256 s = uint256(seed);
        uint256 i;
        (i, s) = _pick(s, [uint256(4000), 3400, 2479, 88, 24, 9, 0], 6);
        c.kind = uint8(i);
        bool noBlaze = i == 2 || i == 4 || i == 5;
        uint256 n;
        (n, s) = _pick(s, [uint256(8), 333, 3560, 4501, 1420, 166, 12], 7);

        // n distinct slots, weighted, without replacement, then one value per slot
        uint256[7] memory pool = [uint256(70), 45, 25, 60, 30, 4, 0];
        uint8[6] memory ids = [0, 1, 2, 3, 4, 5];
        uint8[6] memory counts = [12, 8, 3, 8, 3, 1];
        uint256 left = 6;
        for (uint256 k = 0; k < n; k++) {
            (i, s) = _pick(s, pool, left);
            uint256 slot = ids[i];
            left--;
            for (uint256 j = i; j < left; j++) {
                pool[j] = pool[j + 1];
                ids[j] = ids[j + 1];
            }
            bool reduced = slot == MARK && noBlaze; // these types cannot draw the blaze
            uint256 count = reduced ? 2 : counts[slot];
            uint256 v = s % count;
            s /= count;
            c.slot[slot] = uint8(reduced && v == 1 ? 3 : v + 1);
        }
        (i, s) = _pick(s, [uint256(80), 13, 7, 0, 0, 0, 0], 3);
        c.bg = uint8(i);
    }

    function _pick(uint256 s, uint256[7] memory w, uint256 n) private pure returns (uint256 i, uint256 rest) {
        uint256 total;
        for (uint256 j = 0; j < n; j++) total += w[j];
        uint256 r = s % total;
        rest = s / total;
        while (r >= w[i]) {
            r -= w[i];
            i++;
        }
    }

    // ---- traits to pixels -------------------------------------------------------------------

    /// @dev One RGB value per pixel, row by row. Same stages, in the same order, as the reference.
    function _pixels(Cat memory c) internal pure returns (uint256[] memory px, uint256 bg) {
        bytes memory g = _grid(c);
        bytes memory coats = D.COATS;
        uint256 coat = uint256(c.kind) * 42;
        bg = _rgb(D.BACKGROUNDS, uint256(c.bg) * 3);
        px = new uint256[](SIZE * SIZE);
        for (uint256 i = 0; i < SIZE * SIZE; i++) {
            px[i] = g[i] == EMPTY ? bg : _rgb(coats, coat + uint256(uint8(g[i])) * 3);
        }
        uint256 fur = _rgb(coats, coat + 6);

        // type effects
        if (c.kind == 3) {
            px[245] = px[269] = px[250] = px[274] = 0xc42828; // red eyes
            px[182] = px[207] = px[184] = px[397] = px[374] = 0x465c3a; // rot
        } else if (c.kind == 4) {
            px[245] = px[269] = px[250] = px[274] = 0x28828c; // teal irises
            px[279] = px[304] = px[375] = px[400] = 0x96d6d6; // skin dots
        }

        // expressions (rows 10 and 11 start at 240 and 264)
        uint256 eyes = c.slot[EYES];
        if (eyes == 8) {
            px[245] = px[246] = px[250] = px[251] = fur;
            px[269] = px[270] = px[274] = px[275] = 0;
        } else if (eyes == 6) {
            px[245] = px[246] = px[250] = px[251] = px[252] = 0;
        } else if (eyes == 7) {
            px[250] = px[251] = px[252] = fur;
            px[274] = px[275] = px[276] = 0;
        }
        if (c.slot[MOUTH] == 3) {
            px[344] = px[345] = px[369] = 0xe86078; // tongue
            px[368] = 0xbe3c5a;
        }

        // neck (row 17 starts at 408, row 18 at 432)
        bytes memory layers = D.LAYERS;
        bytes memory palette = D.PALETTE;
        uint256 neck = c.slot[NECK];
        if (neck == 0) {
            for (uint256 x = 7; x < 16; x++) px[408 + x] = fur; // no collar at all
            px[442] = _rgb(coats, coat + 12);
        } else {
            if (neck != 8) {
                px[418] = 0x2e3a68; // collar stud in place of the pendant
                px[442] = px[441];
            }
            _put(px, layers, palette, 26 + neck);
            if (neck == 3) {
                bytes memory glow = D.CUBE_GLOW;
                for (uint256 i = 0; i < glow.length; i += 2) {
                    uint256 at = uint256(uint8(glow[i + 1])) * SIZE + uint8(glow[i]);
                    px[at] = _blend(px[at], 0x78faff);
                }
            }
        }

        // mouth item, eyewear, then headwear on top
        _put(px, layers, palette, 22 + c.slot[MOUTH]);
        _put(px, layers, palette, 13 + eyes);
        _put(px, layers, palette, c.slot[HEAD]);

        // schrodinger: a second, half-transparent state, 2 px left and 1 px up, over the background
        if (c.kind == 5) {
            uint256[] memory src = new uint256[](SIZE * SIZE);
            for (uint256 i = 0; i < SIZE * SIZE; i++) src[i] = px[i];
            for (uint256 y = 0; y + 1 < SIZE; y++) {
                for (uint256 x = 2; x < SIZE; x++) {
                    uint256 from = src[(y + 1) * SIZE + x - 2];
                    if (px[y * SIZE + x] == bg && from != bg) px[y * SIZE + x] = _blend(bg, from);
                }
            }
        }
    }

    /// @dev The character grid: template, ears, tuft, scruffy coat, mark.
    function _grid(Cat memory c) private pure returns (bytes memory g) {
        g = D.BASE;
        uint256 head = c.slot[HEAD];
        if (head >= 1 && head <= 4) {
            bytes memory ears = D.EARS;
            uint256 p;
            for (uint256 i = 1; i < head; i++) p += 2 + SIZE * uint8(ears[p + 1]);
            uint256 at = SIZE * uint8(ears[p]);
            uint256 n = SIZE * uint8(ears[p + 1]);
            for (uint256 i = 0; i < n; i++) g[at + i] = ears[p + 2 + i];
        } else if (head == 5) {
            bytes memory tuft = D.TUFT;
            for (uint256 i = 0; i < tuft.length; i += 3) g[uint256(uint8(tuft[i + 1])) * SIZE + uint8(tuft[i])] = tuft[i + 2];
        }
        if (c.slot[COAT] == 1) {
            // A tuft point on background becomes outline; an outline neighbour of it becomes fur
            // when the cell beyond that neighbour is neither background nor outline. Right side
            // first. The cell beyond the left neighbour wraps around the row, as in the original.
            bytes memory pts = D.SCRUFFY;
            for (uint256 i = 0; i < pts.length; i += 2) {
                uint256 x = uint8(pts[i]);
                uint256 row = uint256(uint8(pts[i + 1])) * SIZE;
                if (g[row + x] == EMPTY) g[row + x] = OUTLINE;
                _scruff(g, row, x, x + 1, x + 2);
                _scruff(g, row, x, x - 1, (x + SIZE - 2) % SIZE);
            }
        }
        uint256 mark = c.slot[MARK];
        if (mark == 3) {
            // dark ears: every fur or pink cell of the top six rows, so it follows the ear shape
            for (uint256 i = 0; i < 6 * SIZE; i++) if (g[i] == FUR || g[i] == PINK) g[i] = DARK;
        } else if (mark != 0) {
            bytes memory cells = mark == 1 ? D.SPOT : D.BLAZE;
            for (uint256 i = 0; i < cells.length; i += 3) {
                uint256 at = uint256(uint8(cells[i + 1])) * SIZE + uint8(cells[i]);
                if (g[at] == FUR || g[at] == STRIPE || g[at] == WHITE) g[at] = cells[i + 2];
            }
        }
    }

    function _scruff(bytes memory g, uint256 row, uint256 x, uint256 near, uint256 beyond) private pure {
        if (g[row + near] == OUTLINE && g[row + x] == OUTLINE) {
            bytes1 b = g[row + beyond];
            if (b != EMPTY && b != OUTLINE) g[row + near] = FUR;
        }
    }

    /// @dev Paints one overlay layer.
    function _put(uint256[] memory px, bytes memory layers, bytes memory palette, uint256 index) private pure {
        bytes memory offsets = D.LAYER_OFFSETS;
        uint256 end = _u16(offsets, index * 2 + 2);
        for (uint256 i = _u16(offsets, index * 2); i < end; i += 3) {
            px[uint256(uint8(layers[i + 1])) * SIZE + uint8(layers[i])] = _rgb(palette, uint256(uint8(layers[i + 2])) * 3);
        }
    }

    /// @dev Half of each colour, per channel, rounded down.
    function _blend(uint256 a, uint256 b) private pure returns (uint256) {
        return ((((a >> 16) + (b >> 16)) / 2) << 16) | (((((a >> 8) & 0xff) + ((b >> 8) & 0xff)) / 2) << 8)
            | (((a & 0xff) + (b & 0xff)) / 2);
    }

    function _rgb(bytes memory t, uint256 at) private pure returns (uint256) {
        return (uint256(uint8(t[at])) << 16) | (uint256(uint8(t[at + 1])) << 8) | uint8(t[at + 2]);
    }

    function _u16(bytes memory t, uint256 at) private pure returns (uint256) {
        return (uint256(uint8(t[at])) << 8) | uint8(t[at + 1]);
    }

    // ---- pixels to SVG ----------------------------------------------------------------------

    /// @dev One background rect, then one rect per horizontal run of a colour other than the background.
    function _svg(Cat memory c) internal pure returns (bytes memory out) {
        (uint256[] memory px, uint256 bg) = _pixels(c);
        out = new bytes(34000); // above the worst case of 576 runs
        uint256 p = _write(out, 0, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="240" height="240" shape-rendering="crispEdges"><rect width="24" height="24" fill="#');
        p = _writeHex(out, p, bg);
        p = _write(out, p, '"/>');
        for (uint256 y = 0; y < SIZE; y++) {
            uint256 x = 0;
            while (x < SIZE) {
                uint256 colour = px[y * SIZE + x];
                uint256 end = x + 1;
                while (end < SIZE && px[y * SIZE + end] == colour) end++;
                if (colour != bg) {
                    p = _write(out, p, '<rect x="');
                    p = _writeNumber(out, p, x);
                    p = _write(out, p, '" y="');
                    p = _writeNumber(out, p, y);
                    p = _write(out, p, '" width="');
                    p = _writeNumber(out, p, end - x);
                    p = _write(out, p, '" height="1" fill="#');
                    p = _writeHex(out, p, colour);
                    p = _write(out, p, '"/>');
                }
                x = end;
            }
        }
        p = _write(out, p, "</svg>");
        assembly ("memory-safe") {
            mstore(out, p) // shorten to what was written
        }
    }

    function _write(bytes memory out, uint256 p, bytes memory s) private pure returns (uint256) {
        assembly ("memory-safe") {
            mcopy(add(add(out, 32), p), add(s, 32), mload(s))
        }
        return p + s.length;
    }

    /// @dev A number below 100, without leading zero.
    function _writeNumber(bytes memory out, uint256 p, uint256 v) private pure returns (uint256) {
        if (v >= 10) out[p++] = bytes1(uint8(48 + v / 10));
        out[p++] = bytes1(uint8(48 + v % 10));
        return p;
    }

    function _writeHex(bytes memory out, uint256 p, uint256 rgb) private pure returns (uint256) {
        bytes16 digits = "0123456789abcdef";
        for (uint256 i = 0; i < 6; i++) out[p + i] = digits[(rgb >> (20 - 4 * i)) & 15];
        return p + 6;
    }

    // ---- text -------------------------------------------------------------------------------

    function _name(uint256 index) private pure returns (string memory) {
        bytes memory names = D.NAMES;
        bytes memory offsets = D.NAME_OFFSETS;
        uint256 start = _u16(offsets, index * 2);
        bytes memory out = new bytes(_u16(offsets, index * 2 + 2) - start);
        for (uint256 i = 0; i < out.length; i++) out[i] = names[start + i];
        return string(out);
    }

    /// @dev Index in the name table of value `v` (1-based) of a slot.
    function _valueName(uint256 slot, uint256 v) private pure returns (uint256) {
        uint8[6] memory first = [6, 18, 26, 29, 37, 40];
        return first[slot] + v - 1;
    }

    function _decimal(uint256 v) private pure returns (bytes memory out) {
        if (v == 0) return "0";
        uint256 n;
        for (uint256 t = v; t != 0; t /= 10) n++;
        out = new bytes(n);
        for (; v != 0; v /= 10) out[--n] = bytes1(uint8(48 + v % 10));
    }

    function _base64(bytes memory data) private pure returns (bytes memory out) {
        bytes memory table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        uint256 len = data.length;
        uint256 size = 4 * ((len + 2) / 3);
        out = new bytes(size + 32); // room for the last 32-byte write
        assembly ("memory-safe") {
            mstore(out, size)
        }
        uint256 o;
        for (uint256 i = 0; i < len; i += 3) {
            uint256 n = uint256(uint8(data[i])) << 16;
            if (i + 1 < len) n |= uint256(uint8(data[i + 1])) << 8;
            if (i + 2 < len) n |= uint8(data[i + 2]);
            bytes4 quad = bytes4(table[n >> 18]) | (bytes4(table[(n >> 12) & 63]) >> 8)
                | (bytes4(i + 1 < len ? table[(n >> 6) & 63] : bytes1("=")) >> 16)
                | (bytes4(i + 2 < len ? table[n & 63] : bytes1("=")) >> 24);
            assembly ("memory-safe") {
                // four characters at once; the 28 bytes after them are rewritten by the next
                // rounds or fall in the spare room allocated above
                mstore(add(add(out, 32), o), quad)
            }
            o += 4;
        }
    }
}
