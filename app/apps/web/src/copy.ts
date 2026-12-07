// Short user-facing messages for the states people forget to design: offline, stale data, RPC down,
// no wallet, wrong network, transaction rejected. Plain English, no blame, always a next step.

export const COPY = {
  notFound: {
    code: "Error 404",
    title: "Neither here nor there",
    body: "Like the cat in the box, this page is in no state we can observe. The link may be old or mistyped.",
    home: "Back to the cats",
    alt: "A Schrödinger cat, half faded, looking for the page",
  },
  error: {
    code: "Something broke",
    title: "This page tripped over its own tail",
    body: "An unexpected error stopped the page. Your cats are safe: they live on Ethereum, not on this site, and nothing was signed.",
    retry: "Try again",
    home: "Back to the cats",
    alt: "A grey cat, asleep",
  },
  offline: "You are offline. Prices and listings shown may be out of date, and nothing can be sent until you reconnect.",
  backOnline: "Back online.",
  staleData: (minutes: number) =>
    `Collection data is ${minutes} minute${minutes === 1 ? "" : "s"} old. The chain is the source of truth: the price shown before you sign is read live.`,
  apiDown: "Collection data is unavailable right now. Live reads from the chain still work, so you can mint and manage your cats.",
  rpcDown: "The site cannot reach Ethereum right now. Nothing was sent. Try again in a minute.",
  noWallet: "No wallet found in this browser. Install a wallet extension, or open this page in your wallet's browser.",
  wrongNetwork: "Your wallet is on another network. Switch it to Ethereum mainnet to continue.",
  rejected: "You cancelled the transaction in your wallet. Nothing was sent.",
  phraseWarning:
    "Never share your 24-word phrase. Nobody from this project will ever ask for it: not on X, not in a DM, not in a support chat. Anyone who has it owns your cats.",
} as const;
