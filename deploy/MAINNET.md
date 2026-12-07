# Mainnet deployment

Deployed on Ethereum mainnet on 2026-12-06.

| Contract | Address | Deployment |
|---|---|---|
| Collection | `0xdAa0eab47b6378A1826fAa684e5199725BF9432c` | block 26570143 |
| PunkVault | `0x42cB885AB2126661033E5A3e4fa3CBE06c8CA736` | block 26570142 |
| Sweeper | `0xd9F2377c37C9Df164a7bc0A7aFBD55eC11FaC958` | 2026-12-06 |

- Deployer: `0x8FFee231df498F7BE2Ad4cF2B7b0fd8eBb61d195`. Its only remaining power is `setRenderer`, callable once.
- `mintStart` 1796548001. The public mint ran for 48 hours and sold out on 2026-12-07.
- Supply: 10,000. Public 9,042, BuyMeAPunk holders 808 (claimable at any time), founder 150.
- Sweeper is a stateless helper that buys several listings in one transaction, skips listings that changed and refunds the rest.
