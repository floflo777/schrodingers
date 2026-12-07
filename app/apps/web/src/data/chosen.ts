// Cats whose traits were selected by their minter rather than drawn by chance: the seed of a mint
// could be computed before sending it, and some wallets only minted rare results. The list comes
// from the on-chain mint history (wallets whose share of rare cats cannot happen by chance) and is
// published as /selected-at-mint.json.
// Only cats that never changed hands are marked: a cat bought on the market keeps a clean page, so
// its buyer is not singled out. `total` counts every cat minted that way, sold or not.
import data from "./chosen.json";
export const SELECTED_AT_MINT: ReadonlySet<number> = new Set(data.flagged as number[]);
export const SELECTED_TOTAL: number = data.total;
