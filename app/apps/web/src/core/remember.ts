// "Remember on this device": the phrase's 32 bytes of entropy (Session.seed), kept in localStorage
// either encrypted under a passkey (WebAuthn PRF -> HKDF-SHA256 -> AES-256-GCM, unlocked with Face ID /
// fingerprint / device PIN), or, only after an explicit choice where PRF is unavailable, in clear.
// Nothing here ever leaves the browser: no server is involved, the passkey stays with the
// authenticator, and the PRF output is used only in memory to derive the AES key.
import { entropyToPhrase, hexToBytes } from "@core";
import { SITE } from "@/site";

const KEY = "schrodingers:remember:v1";

export type Remembered =
  | { kind: "passkey"; tag: string; credentialId: string; iv: string; ct: string }
  | { kind: "plain"; tag: string; entropy: string };

const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const buf = (u: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(u);
const unb64u = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const utf8 = (s: string) => new TextEncoder().encode(s);

/** the RP id: the site's domain in production, the page's host elsewhere (localhost tests) */
function rpId(): string {
  const h = location.hostname;
  return h === SITE.domain || h.endsWith("." + SITE.domain) ? SITE.domain : h;
}

/** fixed per-site PRF input: the same passkey always yields the same secret for this site */
async function prfSalt(): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(`${SITE.domain} remember-phrase v1`)));
}

async function aesKey(prfOut: ArrayBuffer): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey("raw", prfOut, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: utf8(`${SITE.domain}/remember`), info: utf8("aes-gcm phrase entropy v1") },
    ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

export function loadRemembered(): Remembered | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Remembered | null;
    return v && (v.kind === "passkey" || v.kind === "plain") && typeof v.tag === "string" ? v : null;
  } catch { return null; }
}

function save(r: Remembered): void {
  localStorage.setItem(KEY, JSON.stringify(r));
}

export function forgetDevice(): void {
  try { localStorage.removeItem(KEY); } catch { /* nothing stored */ }
}

/** WebAuthn exists here (PRF support is only known once a passkey is made) */
export const webauthnAvailable = () => typeof window !== "undefined" && !!window.PublicKeyCredential && !!navigator.credentials && window.isSecureContext;

/** a hint, when the browser can tell in advance: false = surely no PRF, null = unknown */
export async function prfHint(): Promise<boolean | null> {
  if (!webauthnAvailable()) return false;
  const pkc = PublicKeyCredential as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> };
  try {
    const caps = await pkc.getClientCapabilities?.();
    if (caps && "extension:prf" in caps) return !!caps["extension:prf"];
  } catch { /* unknown */ }
  return null;
}

async function prfEval(credentialId: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: rand(32), rpId: rpId(), userVerification: "required", timeout: 120_000,
      allowCredentials: [{ type: "public-key", id: credentialId }],
      extensions: { prf: { eval: { first: await prfSalt() } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  const out = (cred?.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } } | undefined)?.prf?.results?.first;
  if (!out) throw new NoPrf();
  return out;
}

export class NoPrf extends Error {
  constructor() { super("This passkey or browser cannot protect the phrase (no PRF support)."); }
}

/** makes a passkey for this site and stores the entropy encrypted under it; throws NoPrf when unsupported */
export async function rememberWithPasskey(seed: string, tag: string): Promise<void> {
  const created = (await navigator.credentials.create({
    publicKey: {
      rp: { id: rpId(), name: SITE.name },
      user: { id: rand(16), name: `${SITE.name} phrase ${tag.slice(2, 10)}`, displayName: `${SITE.name} phrase` },
      challenge: rand(32),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      timeout: 120_000,
      extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!created) throw new Error("No passkey was made.");
  const prf = (created.getClientExtensionResults() as { prf?: { enabled?: boolean } }).prf;
  if (!prf?.enabled) throw new NoPrf();
  const id = new Uint8Array(created.rawId);
  const key = await aesKey(await prfEval(id));
  const iv = rand(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8(tag) }, key, buf(hexToBytes(seed)));
  save({ kind: "passkey", tag, credentialId: b64u(id), iv: b64u(iv), ct: b64u(ct) });
}

/** stores the entropy in clear (only after the user ticked the warning) */
export function rememberPlain(seed: string, tag: string): void {
  save({ kind: "plain", tag, entropy: seed });
}

/** the remembered phrase (asks for the passkey when it is protected by one) */
export async function unlockRemembered(r: Remembered): Promise<string> {
  if (r.kind === "plain") return entropyToPhrase(hexToBytes(r.entropy));
  const key = await aesKey(await prfEval(unb64u(r.credentialId)));
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(r.iv), additionalData: utf8(r.tag) }, key, unb64u(r.ct));
  return entropyToPhrase(new Uint8Array(plain));
}

