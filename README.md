# Schrodingers

10,000 pixel cats on Ethereum, each owned by a hash-based one-time key instead of a wallet address.

A cat belongs to the fingerprint of a Winternitz key (WOTS over keccak256) derived from a 24-word phrase. Moving, listing or selling it takes a signature made of hashes only, checked by the contract itself. An Ethereum wallet pays the gas and nothing else, so ownership does not depend on ECDSA. Mint proceeds go to a vault with no owner that can only buy CryptoPunks.

Site: https://schrodingers.xyz. How the keys work: https://schrodingers.xyz/docs.

## Contracts

| | Address |
|---|---|
| Collection | [`0xdAa0eab47b6378A1826fAa684e5199725BF9432c`](https://etherscan.io/address/0xdAa0eab47b6378A1826fAa684e5199725BF9432c) |
| PunkVault | [`0x42cB885AB2126661033E5A3e4fa3CBE06c8CA736`](https://etherscan.io/address/0x42cB885AB2126661033E5A3e4fa3CBE06c8CA736) |
| Renderer | [`0x622414a541b6c90C65DbC70d77bD28C2D2DFc273`](https://etherscan.io/address/0x622414a541b6c90C65DbC70d77bD28C2D2DFc273) |

The contracts are immutable and have no admin. The deployer had a single power, `setRenderer`, usable once. It has been used, so nothing can be changed any more. Details in [`deploy/MAINNET.md`](deploy/MAINNET.md).

- `src/WOTS.sol`: the signature verifier. 64 message digits and 3 checksum digits, 67 chains of 15 keccak256 steps, every hash bound to a context.
- `src/Collection.sol`: mint, signed actions (transfer, list, accept a bid), buy and bid, and the built-in market. No royalties, no fee.
- `src/PunkVault.sol`: receives the mint proceeds and buys CryptoPunks offered for public sale. Anyone can trigger a purchase and is paid a fixed reward. Nothing can be withdrawn.
- `src/Sweeper.sol`: stateless helper to buy several listings in one transaction.
- `src/Renderer.sol`: traits and image from a cat's seed, computed on chain. `image(id)` on the collection returns the SVG, and `metadata(id)` on the renderer returns the usual JSON. A test checks all 606,528 combinations of type, traits and background against the TypeScript reference, pixel for pixel.

```sh
forge install foundry-rs/forge-std
forge test
```

Some tests fork mainnet and expect a node on `http://127.0.0.1:8545`.

## Repository

```
src/, test/, script/     contracts (Foundry)
app/packages/core        key derivation, WOTS signing, calldata, ownership discovery (TypeScript, no framework)
app/packages/art         traits from a seed and the 24x24 pixel renderer
app/services/indexer     follows the contract events into SQLite and serves the JSON API
app/apps/web             the site (Next.js static export)
app/shared               ABIs and API types
deploy/                  nginx examples, the read-only RPC filter, mainnet addresses
```

Each package is standalone, with its own `package.json`. See the README of [`app/apps/web`](app/apps/web/README.md) to build and run the site.

## Running your own copy

The site is a static export. It needs two things next to it: the indexer for collection data (`/api`) and a JSON-RPC endpoint for reads (`/rpc`). `deploy/rpc/rpc-filter.mjs` is a small filter that exposes only the read methods the site needs from a node. Nothing in the site is tied to schrodingers.xyz, and the phrase never leaves the browser.

## Known limitation: trait selection at mint

A cat's traits come from a seed computed at mint from the minter's address and the key they provide. That seed can be computed before sending the transaction, so a minter could choose to mint only rare results, and some did. The contract cannot be changed. The site marks the affected cats that never changed hands and publishes the list at `/selected-at-mint.json`. A sound design would mix in a value unknown when the transaction is signed, such as `block.prevrandao`.

## Security

The contracts have not been audited by an independent firm. The phrase is the only secret: whoever has it owns the cats, and it cannot be recovered. Report vulnerabilities privately through a GitHub security advisory on this repository.

## License

Code: MIT. Art: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
