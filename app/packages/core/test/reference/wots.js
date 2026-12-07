// wots.js: offline Winternitz signing for the collection.
// ES module with no dependencies. Everything that touches the phrase stays in this file
// and makes no network call. It reproduces bit for bit the `Signer` contract of
// test/Collection.t.sol and the verifier src/WOTS.sol.
//
// Conventions: bytes32 values and addresses are 0x-prefixed hexadecimal strings,
// integers are BigInt (numbers and decimal strings are accepted as input).

// ───────────────────────── bytes and hexadecimal ─────────────────────────

const HEX = [];
for (let i = 0; i < 256; i++) HEX.push(i.toString(16).padStart(2, "0"));

export function bytesToHex(bytes) {
  let s = "0x";
  for (let i = 0; i < bytes.length; i++) s += HEX[bytes[i]];
  return s;
}

export function hexToBytes(hex) {
  if (typeof hex !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(hex)) throw new WotsError("BAD_HEX", "hexadécimal invalide");
  const out = new Uint8Array((hex.length - 2) / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(2 + 2 * i, 2), 16);
  return out;
}

export function utf8(str) {
  return new TextEncoder().encode(str);
}

function concat(parts) {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export class WotsError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = "WotsError";
    this.code = code;
    this.detail = detail;
  }
}

// ───────────────────────── keccak256 ─────────────────────────
// Keccak-f[1600] on 32-bit half-words. The constants are computed at load time
// rather than copied in, and the whole is checked against known vectors in the tests.

const RC = new Uint32Array(48);  // round constants, (low, high)
const ROT = new Uint8Array(25);  // rho rotations
const DEST = new Uint8Array(25); // pi permutation
(function init() {
  let r = 1;
  for (let round = 0; round < 24; round++) {
    for (let j = 0; j < 7; j++) {
      r = ((r << 1) ^ ((r >> 7) * 0x71)) & 0xff;
      if (r & 2) {
        const bit = (1 << j) - 1;
        if (bit < 32) RC[2 * round] ^= 1 << bit; else RC[2 * round + 1] ^= 1 << (bit - 32);
      }
    }
  }
  let x = 1, y = 0;
  for (let t = 0; t < 24; t++) {
    ROT[x + 5 * y] = ((t + 1) * (t + 2) / 2) % 64;
    const ny = (2 * x + 3 * y) % 5;
    x = y; y = ny;
  }
  for (let px = 0; px < 5; px++) for (let py = 0; py < 5; py++) DEST[px + 5 * py] = py + 5 * ((2 * px + 3 * py) % 5);
})();

const KC = new Uint32Array(10);
const KB = new Uint32Array(50);

function keccakF(s) {
  for (let round = 0; round < 24; round++) {
    for (let x = 0; x < 5; x++) {
      KC[2 * x] = s[2 * x] ^ s[2 * x + 10] ^ s[2 * x + 20] ^ s[2 * x + 30] ^ s[2 * x + 40];
      KC[2 * x + 1] = s[2 * x + 1] ^ s[2 * x + 11] ^ s[2 * x + 21] ^ s[2 * x + 31] ^ s[2 * x + 41];
    }
    for (let x = 0; x < 5; x++) {
      const p = 2 * ((x + 4) % 5), n = 2 * ((x + 1) % 5);
      const dl = KC[p] ^ ((KC[n] << 1) | (KC[n + 1] >>> 31));
      const dh = KC[p + 1] ^ ((KC[n + 1] << 1) | (KC[n] >>> 31));
      for (let y = 0; y < 50; y += 10) { s[2 * x + y] ^= dl; s[2 * x + y + 1] ^= dh; }
    }
    for (let i = 0; i < 25; i++) {
      const lo = s[2 * i], hi = s[2 * i + 1], n = ROT[i], d = 2 * DEST[i];
      if (n === 0) { KB[d] = lo; KB[d + 1] = hi; }
      else if (n < 32) { KB[d] = (lo << n) | (hi >>> (32 - n)); KB[d + 1] = (hi << n) | (lo >>> (32 - n)); }
      else if (n === 32) { KB[d] = hi; KB[d + 1] = lo; }
      else { const m = n - 32; KB[d] = (hi << m) | (lo >>> (32 - m)); KB[d + 1] = (lo << m) | (hi >>> (32 - m)); }
    }
    for (let y = 0; y < 50; y += 10) {
      for (let x = 0; x < 10; x += 2) {
        const a = y + x, b = y + (x + 2) % 10, c = y + (x + 4) % 10;
        s[a] = KB[a] ^ (~KB[b] & KB[c]);
        s[a + 1] = KB[a + 1] ^ (~KB[b + 1] & KB[c + 1]);
      }
    }
    s[0] ^= RC[2 * round];
    s[1] ^= RC[2 * round + 1];
  }
}

const RATE = 136;

function absorb(s, data, off) {
  for (let i = 0; i < RATE / 4; i++) {
    const o = off + 4 * i;
    s[i] ^= data[o] | (data[o + 1] << 8) | (data[o + 2] << 16) | (data[o + 3] << 24);
  }
}

/** keccak256 of a Uint8Array, returns a 32-byte Uint8Array. */
export function keccak256(data) {
  const s = new Uint32Array(50);
  let off = 0;
  while (data.length - off >= RATE) { absorb(s, data, off); keccakF(s); off += RATE; }
  const last = new Uint8Array(RATE);
  last.set(data.subarray(off));
  last[data.length - off] ^= 0x01;
  last[RATE - 1] ^= 0x80;
  absorb(s, last, 0);
  keccakF(s);
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    out[4 * i] = s[i] & 0xff; out[4 * i + 1] = (s[i] >>> 8) & 0xff;
    out[4 * i + 2] = (s[i] >>> 16) & 0xff; out[4 * i + 3] = s[i] >>> 24;
  }
  return out;
}

export function keccakHex(data) {
  return bytesToHex(keccak256(typeof data === "string" ? hexToBytes(data) : data));
}

// ───────────────────────── sha256 (BIP-39 checksum only) ─────────────────────────

const SHA_K = new Uint32Array(64);
const SHA_H = new Uint32Array(8);
(function init() {
  const frac = (v) => ((v - Math.floor(v)) * 4294967296) >>> 0;
  let n = 0;
  for (let p = 2; n < 64; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) if (p % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (n < 8) SHA_H[n] = frac(Math.sqrt(p));
    SHA_K[n++] = frac(Math.cbrt(p));
  }
})();

export function sha256(data) {
  const h = new Uint32Array(SHA_H);
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const bits = BigInt(data.length) * 8n;
  for (let i = 0; i < 8; i++) padded[padded.length - 1 - i] = Number((bits >> BigInt(8 * i)) & 0xffn);
  const w = new Uint32Array(64);
  const rotr = (v, n) => (v >>> n) | (v << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = (padded[off + 4 * i] << 24) | (padded[off + 4 * i + 1] << 16) | (padded[off + 4 * i + 2] << 8) | padded[off + 4 * i + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + SHA_K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    out[4 * i] = h[i] >>> 24; out[4 * i + 1] = (h[i] >>> 16) & 0xff; out[4 * i + 2] = (h[i] >>> 8) & 0xff; out[4 * i + 3] = h[i] & 0xff;
  }
  return out;
}

// ───────────────────────── ABI encoding ─────────────────────────

const MAX_U256 = (1n << 256n) - 1n;
export const MAX_U96 = (1n << 96n) - 1n;

function toBig(v) {
  if (typeof v === "bigint") return v;
  if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v);
  if (typeof v === "string" && /^(0x[0-9a-fA-F]+|[0-9]+)$/.test(v)) return BigInt(v);
  throw new WotsError("BAD_INT", "entier invalide");
}

/** unsigned integer on 32 bytes, big-endian */
export function u256(v, max = MAX_U256) {
  let n = toBig(v);
  if (n < 0n || n > max) throw new WotsError("BAD_INT", "entier hors bornes");
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0 && n > 0n; i--) { out[i] = Number(n & 0xffn); n >>= 8n; }
  return out;
}

export function b32(hex) {
  const b = hex instanceof Uint8Array ? hex : hexToBytes(hex);
  if (b.length !== 32) throw new WotsError("BAD_BYTES32", "valeur de 32 octets attendue");
  return b;
}

/** address left-padded to 32 bytes. Rejects a mixed-case address whose EIP-55 checksum is wrong. */
export function addr(address) {
  const a = normalizeAddress(address);
  const out = new Uint8Array(32);
  out.set(hexToBytes(a), 12);
  return out;
}

export function normalizeAddress(address) {
  if (typeof address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(address)) throw new WotsError("BAD_ADDRESS", "adresse invalide");
  const lower = address.toLowerCase();
  const body = address.slice(2);
  if (body !== body.toLowerCase() && body !== body.toUpperCase() && checksumAddress(lower) !== address) {
    throw new WotsError("BAD_ADDRESS", "adresse invalide (somme de contrôle)");
  }
  return lower;
}

export function checksumAddress(address) {
  const lower = address.toLowerCase().slice(2);
  const h = keccak256(utf8(lower));
  let out = "0x";
  for (let i = 0; i < 40; i++) {
    const nibble = (h[i >> 1] >> (i % 2 === 0 ? 4 : 0)) & 15;
    out += nibble >= 8 ? lower[i].toUpperCase() : lower[i];
  }
  return out;
}

export function selector(signature) {
  return keccak256(utf8(signature)).subarray(0, 4);
}

/** call whose arguments are all static: selector followed by the 32-byte words */
export function encodeCall(signature, words = []) {
  return bytesToHex(concat([selector(signature), ...words]));
}

// ───────────────────────── batched reads (Multicall3) ─────────────────────────
// aggregate3((address target, bool allowFailure, bytes callData)[]) returns (bool success, bytes returnData)[].
// A single eth_call thus carries hundreds of reads. Each call tolerates failure: it is up to the
// caller to decide what to do with a missing read.

const hexWord = (n) => n.toString(16).padStart(64, "0");

/** `calls`: array of { to, data } where data is the encoded call (0x…) */
export function encodeAggregate3(calls) {
  const tuples = calls.map((c) => {
    const data = bytesToHex(hexToBytes(c.data)).slice(2);
    const len = data.length / 2;
    return bytesToHex(addr(c.to)).slice(2) + hexWord(1) + hexWord(96) + hexWord(len) + data.padEnd(Math.ceil(len / 32) * 64, "0");
  });
  let head = "", offset = 32 * tuples.length;
  for (const t of tuples) { head += hexWord(offset); offset += t.length / 2; }
  return bytesToHex(selector("aggregate3((address,bool,bytes)[])")) + hexWord(32) + hexWord(tuples.length) + head + tuples.join("");
}

/** returns an array of { success, data }; throws BAD_ABI if the response does not have the expected shape or does not have `count` elements */
export function decodeAggregate3(hex, count) {
  const bad = () => new WotsError("BAD_ABI", "réponse de lecture groupée illisible");
  if (typeof hex !== "string" || !/^0x([0-9a-fA-F]{64})+$/.test(hex)) throw bad();
  const body = hex.slice(2).toLowerCase(), words = body.length / 64;
  const num = (w) => { if (w < 0 || w >= words) throw bad(); const v = BigInt("0x" + body.substr(64 * w, 64)); if (v > 0xffffffffn) throw bad(); return Number(v); };
  if (num(0) !== 32) throw bad();
  const n = num(1);
  if (n !== count) throw bad();
  const out = [];
  for (let i = 0; i < n; i++) {
    const off = num(2 + i);
    if (off % 32 !== 0) throw bad();
    const t = 2 + off / 32; // first word of the (success, returnData) pair
    const success = num(t);
    if (success > 1 || num(t + 1) !== 64) throw bad();
    const len = num(t + 2);
    if (t + 3 + Math.ceil(len / 32) > words) throw bad();
    out.push({ success: success === 1, data: "0x" + body.substr(64 * (t + 3), 2 * len) });
  }
  return out;
}

// ───────────────────────── 24-word phrase ─────────────────────────
// English BIP-39 list (2048 words). The phrase encodes 256 bits of entropy and 8 bits of sha256
// checksum, exactly like BIP-39. The seed is the entropy itself (32 bytes): it is the `seed`
// of the reference derivation. The contract binds each context to the chain and to its own address,
// so the same phrase yields unrelated keys from one deployment to the next.

const WORDS = "abandon ability able about above absent absorb abstract absurd abuse access accident account accuse achieve acid acoustic acquire across act action actor actress actual adapt add addict address adjust admit adult advance advice aerobic affair afford afraid again age agent agree ahead aim air airport aisle alarm album alcohol alert alien all alley allow almost alone alpha already also alter always amateur amazing among amount amused analyst anchor ancient anger angle angry animal ankle announce annual another answer antenna antique anxiety any apart apology appear apple approve april arch arctic area arena argue arm armed armor army around arrange arrest arrive arrow art artefact artist artwork ask aspect assault asset assist assume asthma athlete atom attack attend attitude attract auction audit august aunt author auto autumn average avocado avoid awake aware away awesome awful awkward axis baby bachelor bacon badge bag balance balcony ball bamboo banana banner bar barely bargain barrel base basic basket battle beach bean beauty because become beef before begin behave behind believe below belt bench benefit best betray better between beyond bicycle bid bike bind biology bird birth bitter black blade blame blanket blast bleak bless blind blood blossom blouse blue blur blush board boat body boil bomb bone bonus book boost border boring borrow boss bottom bounce box boy bracket brain brand brass brave bread breeze brick bridge brief bright bring brisk broccoli broken bronze broom brother brown brush bubble buddy budget buffalo build bulb bulk bullet bundle bunker burden burger burst bus business busy butter buyer buzz cabbage cabin cable cactus cage cake call calm camera camp can canal cancel candy cannon canoe canvas canyon capable capital captain car carbon card cargo carpet carry cart case cash casino castle casual cat catalog catch category cattle caught cause caution cave ceiling celery cement census century cereal certain chair chalk champion change chaos chapter charge chase chat cheap check cheese chef cherry chest chicken chief child chimney choice choose chronic chuckle chunk churn cigar cinnamon circle citizen city civil claim clap clarify claw clay clean clerk clever click client cliff climb clinic clip clock clog close cloth cloud clown club clump cluster clutch coach coast coconut code coffee coil coin collect color column combine come comfort comic common company concert conduct confirm congress connect consider control convince cook cool copper copy coral core corn correct cost cotton couch country couple course cousin cover coyote crack cradle craft cram crane crash crater crawl crazy cream credit creek crew cricket crime crisp critic crop cross crouch crowd crucial cruel cruise crumble crunch crush cry crystal cube culture cup cupboard curious current curtain curve cushion custom cute cycle dad damage damp dance danger daring dash daughter dawn day deal debate debris decade december decide decline decorate decrease deer defense define defy degree delay deliver demand demise denial dentist deny depart depend deposit depth deputy derive describe desert design desk despair destroy detail detect develop device devote diagram dial diamond diary dice diesel diet differ digital dignity dilemma dinner dinosaur direct dirt disagree discover disease dish dismiss disorder display distance divert divide divorce dizzy doctor document dog doll dolphin domain donate donkey donor door dose double dove draft dragon drama drastic draw dream dress drift drill drink drip drive drop drum dry duck dumb dune during dust dutch duty dwarf dynamic eager eagle early earn earth easily east easy echo ecology economy edge edit educate effort egg eight either elbow elder electric elegant element elephant elevator elite else embark embody embrace emerge emotion employ empower empty enable enact end endless endorse enemy energy enforce engage engine enhance enjoy enlist enough enrich enroll ensure enter entire entry envelope episode equal equip era erase erode erosion error erupt escape essay essence estate eternal ethics evidence evil evoke evolve exact example excess exchange excite exclude excuse execute exercise exhaust exhibit exile exist exit exotic expand expect expire explain expose express extend extra eye eyebrow fabric face faculty fade faint faith fall false fame family famous fan fancy fantasy farm fashion fat fatal father fatigue fault favorite feature february federal fee feed feel female fence festival fetch fever few fiber fiction field figure file film filter final find fine finger finish fire firm first fiscal fish fit fitness fix flag flame flash flat flavor flee flight flip float flock floor flower fluid flush fly foam focus fog foil fold follow food foot force forest forget fork fortune forum forward fossil foster found fox fragile frame frequent fresh friend fringe frog front frost frown frozen fruit fuel fun funny furnace fury future gadget gain galaxy gallery game gap garage garbage garden garlic garment gas gasp gate gather gauge gaze general genius genre gentle genuine gesture ghost giant gift giggle ginger giraffe girl give glad glance glare glass glide glimpse globe gloom glory glove glow glue goat goddess gold good goose gorilla gospel gossip govern gown grab grace grain grant grape grass gravity great green grid grief grit grocery group grow grunt guard guess guide guilt guitar gun gym habit hair half hammer hamster hand happy harbor hard harsh harvest hat have hawk hazard head health heart heavy hedgehog height hello helmet help hen hero hidden high hill hint hip hire history hobby hockey hold hole holiday hollow home honey hood hope horn horror horse hospital host hotel hour hover hub huge human humble humor hundred hungry hunt hurdle hurry hurt husband hybrid ice icon idea identify idle ignore ill illegal illness image imitate immense immune impact impose improve impulse inch include income increase index indicate indoor industry infant inflict inform inhale inherit initial inject injury inmate inner innocent input inquiry insane insect inside inspire install intact interest into invest invite involve iron island isolate issue item ivory jacket jaguar jar jazz jealous jeans jelly jewel job join joke journey joy judge juice jump jungle junior junk just kangaroo keen keep ketchup key kick kid kidney kind kingdom kiss kit kitchen kite kitten kiwi knee knife knock know lab label labor ladder lady lake lamp language laptop large later latin laugh laundry lava law lawn lawsuit layer lazy leader leaf learn leave lecture left leg legal legend leisure lemon lend length lens leopard lesson letter level liar liberty library license life lift light like limb limit link lion liquid list little live lizard load loan lobster local lock logic lonely long loop lottery loud lounge love loyal lucky luggage lumber lunar lunch luxury lyrics machine mad magic magnet maid mail main major make mammal man manage mandate mango mansion manual maple marble march margin marine market marriage mask mass master match material math matrix matter maximum maze meadow mean measure meat mechanic medal media melody melt member memory mention menu mercy merge merit merry mesh message metal method middle midnight milk million mimic mind minimum minor minute miracle mirror misery miss mistake mix mixed mixture mobile model modify mom moment monitor monkey monster month moon moral more morning mosquito mother motion motor mountain mouse move movie much muffin mule multiply muscle museum mushroom music must mutual myself mystery myth naive name napkin narrow nasty nation nature near neck need negative neglect neither nephew nerve nest net network neutral never news next nice night noble noise nominee noodle normal north nose notable note nothing notice novel now nuclear number nurse nut oak obey object oblige obscure observe obtain obvious occur ocean october odor off offer office often oil okay old olive olympic omit once one onion online only open opera opinion oppose option orange orbit orchard order ordinary organ orient original orphan ostrich other outdoor outer output outside oval oven over own owner oxygen oyster ozone pact paddle page pair palace palm panda panel panic panther paper parade parent park parrot party pass patch path patient patrol pattern pause pave payment peace peanut pear peasant pelican pen penalty pencil people pepper perfect permit person pet phone photo phrase physical piano picnic picture piece pig pigeon pill pilot pink pioneer pipe pistol pitch pizza place planet plastic plate play please pledge pluck plug plunge poem poet point polar pole police pond pony pool popular portion position possible post potato pottery poverty powder power practice praise predict prefer prepare present pretty prevent price pride primary print priority prison private prize problem process produce profit program project promote proof property prosper protect proud provide public pudding pull pulp pulse pumpkin punch pupil puppy purchase purity purpose purse push put puzzle pyramid quality quantum quarter question quick quit quiz quote rabbit raccoon race rack radar radio rail rain raise rally ramp ranch random range rapid rare rate rather raven raw razor ready real reason rebel rebuild recall receive recipe record recycle reduce reflect reform refuse region regret regular reject relax release relief rely remain remember remind remove render renew rent reopen repair repeat replace report require rescue resemble resist resource response result retire retreat return reunion reveal review reward rhythm rib ribbon rice rich ride ridge rifle right rigid ring riot ripple risk ritual rival river road roast robot robust rocket romance roof rookie room rose rotate rough round route royal rubber rude rug rule run runway rural sad saddle sadness safe sail salad salmon salon salt salute same sample sand satisfy satoshi sauce sausage save say scale scan scare scatter scene scheme school science scissors scorpion scout scrap screen script scrub sea search season seat second secret section security seed seek segment select sell seminar senior sense sentence series service session settle setup seven shadow shaft shallow share shed shell sheriff shield shift shine ship shiver shock shoe shoot shop short shoulder shove shrimp shrug shuffle shy sibling sick side siege sight sign silent silk silly silver similar simple since sing siren sister situate six size skate sketch ski skill skin skirt skull slab slam sleep slender slice slide slight slim slogan slot slow slush small smart smile smoke smooth snack snake snap sniff snow soap soccer social sock soda soft solar soldier solid solution solve someone song soon sorry sort soul sound soup source south space spare spatial spawn speak special speed spell spend sphere spice spider spike spin spirit split spoil sponsor spoon sport spot spray spread spring spy square squeeze squirrel stable stadium staff stage stairs stamp stand start state stay steak steel stem step stereo stick still sting stock stomach stone stool story stove strategy street strike strong struggle student stuff stumble style subject submit subway success such sudden suffer sugar suggest suit summer sun sunny sunset super supply supreme sure surface surge surprise surround survey suspect sustain swallow swamp swap swarm swear sweet swift swim swing switch sword symbol symptom syrup system table tackle tag tail talent talk tank tape target task taste tattoo taxi teach team tell ten tenant tennis tent term test text thank that theme then theory there they thing this thought three thrive throw thumb thunder ticket tide tiger tilt timber time tiny tip tired tissue title toast tobacco today toddler toe together toilet token tomato tomorrow tone tongue tonight tool tooth top topic topple torch tornado tortoise toss total tourist toward tower town toy track trade traffic tragic train transfer trap trash travel tray treat tree trend trial tribe trick trigger trim trip trophy trouble truck true truly trumpet trust truth try tube tuition tumble tuna tunnel turkey turn turtle twelve twenty twice twin twist two type typical ugly umbrella unable unaware uncle uncover under undo unfair unfold unhappy uniform unique unit universe unknown unlock until unusual unveil update upgrade uphold upon upper upset urban urge usage use used useful useless usual utility vacant vacuum vague valid valley valve van vanish vapor various vast vault vehicle velvet vendor venture venue verb verify version very vessel veteran viable vibrant vicious victory video view village vintage violin virtual virus visa visit visual vital vivid vocal voice void volcano volume vote voyage wage wagon wait walk wall walnut want warfare warm warrior wash wasp waste water wave way wealth weapon wear weasel weather web wedding weekend weird welcome west wet whale what wheat wheel when where whip whisper wide width wife wild will win window wine wing wink winner winter wire wisdom wise wish witness wolf woman wonder wood wool word work world worry worth wrap wreck wrestle wrist write wrong yard year yellow you young youth zebra zero zone zoo".split(" ");

export function wordlist() {
  return WORDS.slice();
}

export function entropyToPhrase(entropy) {
  if (!(entropy instanceof Uint8Array) || entropy.length !== 32) throw new WotsError("BAD_ENTROPY", "32 octets attendus");
  let bits = 0n;
  for (const b of entropy) bits = (bits << 8n) | BigInt(b);
  bits = (bits << 8n) | BigInt(sha256(entropy)[0]);
  const words = [];
  for (let i = 23; i >= 0; i--) words.push(WORDS[Number((bits >> BigInt(11 * i)) & 2047n)]);
  return words.join(" ");
}

export function normalizePhrase(phrase) {
  return String(phrase).toLowerCase().trim().split(/\s+/).filter(Boolean);
}

/** returns the 32-byte entropy, or throws a WotsError (BAD_PHRASE_LENGTH, BAD_PHRASE_WORD, BAD_PHRASE_CHECKSUM) */
export function phraseToEntropy(phrase) {
  const words = normalizePhrase(phrase);
  if (words.length !== 24) throw new WotsError("BAD_PHRASE_LENGTH", "la phrase doit compter 24 mots", { count: words.length });
  let bits = 0n;
  for (let i = 0; i < 24; i++) {
    const idx = WORDS.indexOf(words[i]);
    if (idx < 0) throw new WotsError("BAD_PHRASE_WORD", "mot inconnu", { position: i + 1, word: words[i] });
    bits = (bits << 11n) | BigInt(idx);
  }
  const check = Number(bits & 0xffn);
  const entropy = u256(bits >> 8n);
  if (sha256(entropy)[0] !== check) throw new WotsError("BAD_PHRASE_CHECKSUM", "somme de contrôle incorrecte");
  return entropy;
}

export function generatePhrase() {
  const entropy = new Uint8Array(32);
  globalThis.crypto.getRandomValues(entropy);
  return entropyToPhrase(entropy);
}

/** seed (bytes32) of a phrase */
export function masterSeed(phrase) {
  return bytesToHex(phraseToEntropy(phrase));
}

/** public tag of a seed, to find the local journal without revealing anything about the seed */
export function seedTag(seed) {
  return bytesToHex(keccak256(concat([b32(seed), utf8("journal")])).subarray(0, 8));
}

// ───────────────────────── contexts ─────────────────────────

// Every context is keccak256(abi.encode(uint256 chainid, address contract, uint256 raw)), where raw
// is the piece number, (1 << 255) | minter address, or (1 << 254) | founder slot.
// `where` is { chainId, collection }. These functions return the same values as the contract's
// receivingContext, mintContext and founderContext views.

const MINT_CTX = 1n << 255n;
const FOUNDER_CTX = 1n << 254n;

function context(where, raw) {
  return bytesToHex(keccak256(concat([u256(where.chainId), addr(where.collection), u256(raw)])));
}

export function mintContext(where, minter) {
  return context(where, MINT_CTX | BigInt(normalizeAddress(minter)));
}

export function founderContext(where, slot) {
  const s = toBig(slot);
  if (s < 0n || s >= FOUNDER_CTX) throw new WotsError("BAD_INT", "emplacement hors bornes");
  return context(where, FOUNDER_CTX | s);
}

/** context of any new key of a piece: recipient of a gift, purchase, bid, next key */
export function pieceContext(where, id) {
  const n = toBig(id);
  if (n < 0n || n >= FOUNDER_CTX) throw new WotsError("BAD_INT", "numéro hors bornes");
  return context(where, n);
}

// ───────────────────────── Winternitz ─────────────────────────

export const CHAINS = 67;
const STEPS = 15;

// sk = keccak256(abi.encodePacked(seed, ctx, uint256 n, uint256 i))
function skBytes(seed, ctx, n, i) {
  return keccak256(concat([seed, ctx, u256(n), u256(i)]));
}

// h = keccak256(abi.encodePacked(h, ctx, uint8(i), uint8(s))) for s from `from` to `to` exclusive
function walkBytes(h, ctx, i, from, to) {
  const buf = new Uint8Array(66);
  buf.set(ctx, 32);
  buf[64] = i;
  for (let s = from; s < to; s++) {
    buf.set(h, 0);
    buf[65] = s;
    h = keccak256(buf);
  }
  return h;
}

export function secretKey(seed, ctx, n, i) {
  return bytesToHex(skBytes(b32(seed), b32(ctx), n, i));
}

/** fingerprint of key number n of a seed in a context: this is what owns a piece */
export function fingerprint(seed, ctx, n) {
  const s = b32(seed), c = b32(ctx);
  const tops = new Uint8Array(32 * CHAINS);
  for (let i = 0; i < CHAINS; i++) tops.set(walkBytes(skBytes(s, c, n, i), c, i, 0, STEPS), 32 * i);
  return bytesToHex(keccak256(tops));
}

/** the 64 base-16 digits of the message, then the 3 checksum digits */
export function digits(message) {
  const m = b32(message);
  const d = new Array(CHAINS);
  let c = 0;
  for (let i = 0; i < 64; i++) {
    d[i] = (m[i >> 1] >> (i % 2 === 0 ? 4 : 0)) & 15;
    c += 15 - d[i];
  }
  for (let j = 0; j < 3; j++) d[64 + j] = (c >> (8 - 4 * j)) & 15;
  return d;
}

/**
 * Raw signature, with no safeguard whatsoever. A key (seed, ctx, n) must sign ONE message only:
 * two signatures of different messages make it possible to forge others. The interface always
 * goes through `signOnce`, which keeps the journal; `sign` is exported only for the tests.
 */
export function sign(seed, ctx, n, message) {
  const s = b32(seed), c = b32(ctx);
  const d = digits(message);
  const sig = new Array(CHAINS);
  for (let i = 0; i < CHAINS; i++) sig[i] = bytesToHex(walkBytes(skBytes(s, c, n, i), c, i, 0, d[i]));
  return sig;
}

/** mirror of WOTS.fingerprint: the fingerprint of the key that produced `sig` on `message` in `ctx` */
export function recover(message, sig, ctx) {
  if (!Array.isArray(sig) || sig.length !== CHAINS) throw new WotsError("BAD_SIGNATURE", "signature de 67 éléments attendue");
  const c = b32(ctx);
  const d = digits(message);
  const tops = new Uint8Array(32 * CHAINS);
  for (let i = 0; i < CHAINS; i++) tops.set(walkBytes(b32(sig[i]), c, i, d[i], STEPS), 32 * i);
  return bytesToHex(keccak256(tops));
}

// ───────────────────────── signed messages ─────────────────────────
// Same abi.encode calls as Collection.sol. `currentKey` is keyOf(id) at signing time.

export function messageTransfer({ chainId, collection, id, currentKey, newKey }) {
  return bytesToHex(keccak256(concat([u256(chainId), addr(collection), u256(id), b32(currentKey), u256(1), b32(newKey)])));
}

export function messageList({ chainId, collection, id, currentKey, price, payee, nextKey }) {
  return bytesToHex(keccak256(concat([
    u256(chainId), addr(collection), u256(id), b32(currentKey), u256(2), u256(price, MAX_U96), addr(payee), b32(nextKey),
  ])));
}

export function messageAcceptBid({ chainId, collection, id, currentKey, minPrice, payee, nextKey }) {
  return bytesToHex(keccak256(concat([
    u256(chainId), addr(collection), u256(id), b32(currentKey), u256(3), u256(minPrice, MAX_U96), addr(payee), b32(nextKey),
  ])));
}

// ───────────────────────── calldata ─────────────────────────

function sigWords(sig) {
  if (!Array.isArray(sig) || sig.length !== CHAINS) throw new WotsError("BAD_SIGNATURE", "signature de 67 éléments attendue");
  return sig.map(b32);
}

export const calldata = {
  mint: (key) => encodeCall("mint(bytes32)", [b32(key)]),
  claimBmap: (bmapId, key) => encodeCall("claimBmap(uint256,bytes32)", [u256(bmapId), b32(key)]),
  claimFounder: (slot, key, proof) => encodeCall("claimFounder(uint256,bytes32,bytes32[])", [
    u256(slot), b32(key), u256(96), u256(proof.length), ...proof.map(b32),
  ]),
  transfer: (id, newKey, sig) => encodeCall("transfer(uint256,bytes32,bytes32[67])", [u256(id), b32(newKey), ...sigWords(sig)]),
  list: (id, price, payee, nextKey, sig) => encodeCall("list(uint256,uint96,address,bytes32,bytes32[67])", [
    u256(id), u256(price, MAX_U96), addr(payee), b32(nextKey), ...sigWords(sig),
  ]),
  acceptBid: (id, minPrice, payee, nextKey, sig) => encodeCall("acceptBid(uint256,uint96,address,bytes32,bytes32[67])", [
    u256(id), u256(minPrice, MAX_U96), addr(payee), b32(nextKey), ...sigWords(sig),
  ]),
  buy: (id, key) => encodeCall("buy(uint256,bytes32)", [u256(id), b32(key)]),
  bid: (id, key) => encodeCall("bid(uint256,bytes32)", [u256(id), b32(key)]),
  withdrawBid: (id) => encodeCall("withdrawBid(uint256)", [u256(id)]),
  withdraw: () => encodeCall("withdraw()"),
};

// ───────────────────────── founder reserve: Merkle tree ─────────────────────────
// leaf = keccak256(abi.encodePacked(uint256 slot, bytes32 key)), pairs hashed in ascending
// order as in claimFounder. A node with no sibling moves up unchanged to the next level.

export function founderLeaf(slot, key) {
  return bytesToHex(keccak256(concat([u256(slot), b32(key)])));
}

function hashPair(a, b) {
  return BigInt(a) < BigInt(b) ? keccakHex(concat([b32(a), b32(b)])) : keccakHex(concat([b32(b), b32(a)]));
}

function merkleLevels(leaves) {
  if (leaves.length === 0) throw new WotsError("BAD_TREE", "arbre vide");
  const levels = [leaves.map((l) => bytesToHex(b32(l)))];
  while (levels[levels.length - 1].length > 1) {
    const cur = levels[levels.length - 1], next = [];
    for (let i = 0; i < cur.length; i += 2) next.push(i + 1 < cur.length ? hashPair(cur[i], cur[i + 1]) : cur[i]);
    levels.push(next);
  }
  return levels;
}

export function merkleRoot(leaves) {
  const levels = merkleLevels(leaves);
  return levels[levels.length - 1][0];
}

export function merkleProof(leaves, index) {
  if (!Number.isInteger(index) || index < 0 || index >= leaves.length) throw new WotsError("BAD_TREE", "indice hors de l'arbre");
  const levels = merkleLevels(leaves);
  const proof = [];
  for (let l = 0; l < levels.length - 1; l++) {
    const sibling = index ^ 1;
    if (sibling < levels[l].length) proof.push(levels[l][sibling]);
    index >>= 1;
  }
  return proof;
}

export function merkleVerify(leaf, proof, root) {
  let node = bytesToHex(b32(leaf));
  for (const s of proof) node = hashPair(node, s);
  return node === bytesToHex(b32(root));
}

/** full tree of the founder slots: keys[slot] is the fingerprint of slot `slot` */
export function founderTree(keys) {
  const leaves = keys.map((k, slot) => founderLeaf(slot, k));
  return { leaves, root: merkleRoot(leaves), proof: (slot) => merkleProof(leaves, slot) };
}

// ───────────────────────── key index rule ─────────────────────────
// No local state: the chain says which keys have been used. `isTaken(fp)` queries the chain.
//   piece context: fp === keyOf(id) || keyUsed(id, fp)
//   mint context:  mintKeyUsed(ctx, fp)

export const MAX_KEY_INDEX = 4096;

/** first index n whose fingerprint is not taken: the next key to hand to someone */
export async function nextKeyIndex({ seed, ctx, isTaken, derive = fingerprint }) {
  for (let n = 0; n < MAX_KEY_INDEX; n++) {
    const fp = derive(seed, ctx, n);
    if (!(await isTaken(fp))) return { n, fingerprint: fp };
  }
  throw new WotsError("INDEX_OVERFLOW", "trop de clés déjà utilisées dans ce contexte");
}

/**
 * For each piece { id, ctx, currentKey }, finds whether its current key is a key of this seed.
 * For each piece we walk n = 0, 1, 2… as long as the derived fingerprint is marked as already
 * used on chain. `areUsed` receives a batch of { id, ctx, fingerprint } and returns an array of
 * booleans: keyUsed(id, fp) in a piece context, mintKeyUsed(ctx, fp) in a mint context.
 * Returns an array aligned with `pieces`: { n, fingerprint } or null.
 */
export async function findOwnedKeys({ seed, pieces, areUsed, derive = fingerprint, tick = null }) {
  const out = new Array(pieces.length).fill(null);
  let pending = pieces.map((p, index) => ({ index, id: p.id, ctx: p.ctx, target: bytesToHex(b32(p.currentKey)), n: 0 }));
  while (pending.length) {
    const ask = [];
    for (const p of pending) {
      const fp = derive(seed, p.ctx, p.n);
      if (fp === p.target) out[p.index] = { n: p.n, fingerprint: fp };
      else ask.push({ ...p, fingerprint: fp });
      if (tick) await tick();
    }
    if (!ask.length) break;
    const used = await areUsed(ask.map(({ id, ctx, fingerprint: fp }) => ({ id, ctx, fingerprint: fp })));
    pending = ask.filter((p, i) => used[i] === true && p.n + 1 < MAX_KEY_INDEX).map((p) => ({ ...p, n: p.n + 1 }));
  }
  return out;
}

/** the same search for a single piece; `isUsed(fp)` queries the chain */
export async function findOwnedKey({ seed, ctx, currentKey, isUsed, derive = fingerprint }) {
  const [found] = await findOwnedKeys({
    seed, derive, pieces: [{ id: null, ctx, currentKey }],
    areUsed: (asks) => Promise.all(asks.map((a) => isUsed(a.fingerprint))),
  });
  return found;
}

/**
 * Can a key receive this piece? The contract rejects (and the signature would remain public
 * without ever being executable) a zero key, the current key, or a key already retired on this
 * piece. To be checked before signing, for any destination key or next key.
 */
export function receivableProblem({ key, currentKey, usedOnChain }) {
  const k = bytesToHex(b32(key));
  if (BigInt(k) === 0n) return "ZERO_KEY";
  if (k === bytesToHex(b32(currentKey))) return "CURRENT_KEY";
  if (usedOnChain !== false) return "USED_KEY";
  return null;
}

// ───────────────────────── receive code ─────────────────────────
// What the recipient hands to the giver: piece number, fingerprint and a checksum
// bound to the chain and the contract. A typo in a bare fingerprint would lose the piece.

function receiveCheck(chainId, collection, id, key) {
  return bytesToHex(keccak256(concat([u256(chainId), addr(collection), u256(id), b32(key)])).subarray(0, 4)).slice(2);
}

export function receiveCode({ chainId, collection, id, key }) {
  return `${toBig(id)}-${bytesToHex(b32(key)).slice(2)}-${receiveCheck(chainId, collection, id, key)}`;
}

export function parseReceiveCode(code, { chainId, collection }) {
  const m = /^\s*([0-9]{1,6})-([0-9a-fA-F]{64})-([0-9a-fA-F]{8})\s*$/.exec(String(code));
  if (!m) throw new WotsError("BAD_CODE", "code de réception illisible");
  const id = BigInt(m[1]), key = "0x" + m[2].toLowerCase();
  if (receiveCheck(chainId, collection, id, key) !== m[3].toLowerCase()) {
    throw new WotsError("BAD_CODE_CHECKSUM", "code de réception incorrect ou prévu pour un autre contrat");
  }
  return { id, key };
}

// ───────────────────────── signature journal ─────────────────────────
// A one-time key signs a single message only. The journal keeps, per fingerprint, the signed message.
// `storage` follows the localStorage interface (getItem, setItem). Without storage, the journal lives
// only as long as the page and `available` is false.

const JOURNAL_PREFIX = "pqwots:v1:";

export function createJournal(storage) {
  const memory = new Map();
  let available = false;
  if (storage) {
    try {
      const probe = JOURNAL_PREFIX + "probe";
      storage.setItem(probe, "1");
      available = storage.getItem(probe) === "1";
      if (storage.removeItem) storage.removeItem(probe);
    } catch { available = false; }
  }
  const read = (k) => {
    if (memory.has(k)) return memory.get(k);
    if (!available) return null;
    try { return storage.getItem(k); } catch { return null; }
  };
  const write = (k, v) => {
    memory.set(k, v);
    if (!available) return false;
    try { storage.setItem(k, v); return storage.getItem(k) === v; } catch { return false; }
  };
  const keyName = (fp) => JOURNAL_PREFIX + "key:" + bytesToHex(b32(fp));
  return {
    get available() { return available; },
    /** what this key has already signed, or null */
    get(fp) {
      const raw = read(keyName(fp));
      if (raw === null || raw === undefined) return null;
      try {
        const entry = JSON.parse(raw);
        if (entry && typeof entry.message === "string") return entry;
      } catch { /* unreadable entry: treated as an unknown message, so everything is refused */ }
      return { message: null, corrupt: true };
    },
    put(fp, entry) { return write(keyName(fp), JSON.stringify(entry)); },
    /**
     * Is this device's journal complete for this seed? Only if the phrase was born
     * here (`markSeed` at its creation) and the storage has not been cleared since. A typed-in phrase
     * may have signed elsewhere, or here before a wipe: the device can then guarantee nothing,
     * for any of its keys, and the warning is required at every signature.
     */
    knowsSeed(tag) { const v = available ? read(JOURNAL_PREFIX + "seed:" + tag) : null; return typeof v === "string" && v.startsWith("born:"); },
    markSeed(tag) { return write(JOURNAL_PREFIX + "seed:" + tag, "born:" + Date.now()); },
    /** all signature entries, for backup: [{ fingerprint, entry }] */
    entries() {
      const out = [], seen = new Set();
      const push = (k, raw) => {
        if (!k.startsWith(JOURNAL_PREFIX + "key:") || seen.has(k)) return;
        seen.add(k);
        try { const e = JSON.parse(raw); if (e && typeof e.message === "string") out.push({ fingerprint: k.slice((JOURNAL_PREFIX + "key:").length), entry: e }); } catch { /* unreadable: skipped here, refused at signing */ }
      };
      for (const [k, v] of memory) push(k, v);
      if (available && typeof storage.length === "number" && storage.key) {
        for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k) push(k, storage.getItem(k)); }
      }
      return out;
    },
    /** restores saved entries without ever replacing an existing entry; returns the number of entries added and of conflicts */
    merge(list) {
      let added = 0, conflicts = 0;
      for (const item of list) {
        if (!item || !item.entry || typeof item.entry.message !== "string" || !/^0x[0-9a-f]{64}$/.test(item.entry.message)) continue;
        const k = keyName(item.fingerprint), raw = read(k);
        if (raw === null || raw === undefined) { if (write(k, JSON.stringify(item.entry)) || !available) added++; continue; }
        let same = false;
        try { same = JSON.parse(raw).message === item.entry.message; } catch { /* unreadable local entry: conflict */ }
        if (!same) conflicts++;
      }
      return { added, conflicts };
    },
  };
}

/** what `signOnce` would do, without signing anything: "new", "same" (same message already signed) or "conflict" */
export function signingStatus({ journal, seed, ctx, n, message }) {
  const fp = fingerprint(seed, ctx, n);
  const existing = journal.get(fp);
  const fresh = !journal.available || !journal.knowsSeed(seedTag(seed));
  if (!existing) return { status: "new", fingerprint: fp, fresh, existing: null };
  if (existing.message === bytesToHex(b32(message))) return { status: "same", fingerprint: fp, fresh: false, existing };
  return { status: "conflict", fingerprint: fp, fresh, existing };
}

/**
 * The interface's only signing path.
 *  - refuses (KEY_ALREADY_SIGNED) if this key has already signed another message;
 *  - returns the same signature if it is the same message (resend of a pending action);
 *  - refuses (FRESH_DEVICE) if the phrase was not born on this device, or if the device cannot keep
 *    a journal, until the caller has had the warning confirmed (`acknowledgedFresh`),
 *    and this for every new key: a confirmed signature says nothing about the other keys;
 *  - records the message in the journal BEFORE computing the signature.
 */
export function signOnce({ journal, seed, ctx, n, message, action = null, acknowledgedFresh = false }) {
  if (!journal) throw new WotsError("NO_JOURNAL", "journal requis");
  const m = bytesToHex(b32(message));
  const { status, fingerprint: fp, fresh, existing } = signingStatus({ journal, seed, ctx, n, message: m });
  if (status === "conflict") {
    throw new WotsError("KEY_ALREADY_SIGNED", "cette clé a déjà signé un autre message", existing);
  }
  if (status === "new") {
    if (fresh && acknowledgedFresh !== true) {
      throw new WotsError("FRESH_DEVICE", "aucun historique de signature sur cet appareil pour cette phrase");
    }
    const stored = journal.put(fp, { message: m, action, time: Date.now() });
    if (journal.available && !stored) throw new WotsError("JOURNAL_WRITE_FAILED", "impossible d'inscrire la signature au journal");
  }
  const sig = sign(seed, ctx, n, m);
  if (recover(m, sig, ctx) !== fp) throw new WotsError("SELF_CHECK", "la signature ne se vérifie pas");
  return { signature: sig, fingerprint: fp, message: m, resent: status === "same" };
}
