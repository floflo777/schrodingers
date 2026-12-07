// Calldata built with viem from the shared ABIs equals the hand-encoded calldata of test/reference/wots.js.

import { randomBytes, randomInt } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as W from "./reference/wots.js";
import { bytesToHex, calldata, checksumAddress, MAX_U96, sign, txs, type CoreError, type Hex } from "../src/index.ts";

const rnd32 = (): Hex => bytesToHex(new Uint8Array(randomBytes(32)));
const rndAddr = (): string => bytesToHex(new Uint8Array(randomBytes(20)));
const code = (f: () => unknown): string | null => {
  try {
    f();
    return null;
  } catch (e) {
    return (e as CoreError).code;
  }
};

describe("calldata equals wots.js", () => {
  it("every collection call, 25 random cases", () => {
    for (let k = 0; k < 25; k++) {
      const id = randomInt(0, 10000);
      const key = rnd32();
      const price = k === 0 ? MAX_U96 : BigInt(randomInt(1, 1 << 30)) * 10n ** 9n;
      const payee = k % 2 ? checksumAddress(rndAddr()) : rndAddr();
      const sig = sign(rnd32(), rnd32(), 0, rnd32());
      const proof = Array.from({ length: k % 6 }, rnd32);
      expect(calldata.mint(key)).toBe(W.calldata.mint(key));
      expect(calldata.claimBmap(id, key)).toBe(W.calldata.claimBmap(id, key));
      expect(calldata.claimFounder(id % 500, key, proof)).toBe(W.calldata.claimFounder(id % 500, key, proof));
      expect(calldata.transfer(id, key, sig)).toBe(W.calldata.transfer(id, key, sig));
      expect(calldata.list(id, price, payee, key, sig)).toBe(W.calldata.list(id, price, payee, key, sig));
      expect(calldata.acceptBid(id, price, payee, key, sig)).toBe(W.calldata.acceptBid(id, price, payee, key, sig));
      expect(calldata.buy(id, key)).toBe(W.calldata.buy(id, key));
      expect(calldata.bid(id, key)).toBe(W.calldata.bid(id, key));
      expect(calldata.withdrawBid(id)).toBe(W.calldata.withdrawBid(id));
      expect(calldata.vaultBuy(id, price)).toBe(W.encodeCall("buy(uint256,uint256)", [W.u256(id), W.u256(price)]));
    }
    expect(calldata.withdraw()).toBe(W.calldata.withdraw());
  });
  it("refuses bad input instead of encoding something else", () => {
    const sig = sign(rnd32(), rnd32(), 0, rnd32());
    expect(code(() => calldata.list(1, MAX_U96 + 1n, rndAddr(), rnd32(), sig))).toBe("BAD_INT");
    expect(code(() => calldata.transfer(1, rnd32(), sig.slice(1)))).toBe("BAD_SIGNATURE");
    expect(code(() => calldata.mint("0x1234"))).toBe("BAD_BYTES32");
    expect(code(() => calldata.list(1, 1n, "0x31eF8489aad3F94bB08D5659d55137c0AB1614D4", rnd32(), sig))).toBe("BAD_ADDRESS");
    expect(code(() => calldata.buy(-1, rnd32()))).toBe("BAD_INT");
  });
  it("transactions carry destination and value", () => {
    const c = rndAddr();
    const key = rnd32();
    expect(txs.mint(c, key, 5n)).toEqual({ to: c, data: calldata.mint(key), value: 5n });
    expect(txs.withdraw(checksumAddress(c))).toEqual({ to: c, data: calldata.withdraw(), value: 0n });
  });
});
