// SVG diagrams of the /docs page, drawn in the browser. Only presentation attributes are set (fill,
// stroke…), never `style`, so the strict CSP (style-src-attr 'none') is respected.

const NS = "http://www.w3.org/2000/svg";
export const C = {
  ink: "#151318", soft: "#5a554d", line: "#d6cfc0", secret: "#3a3550", sig: "#c2410c", ver: "#2f7d4f", top: "#1d4ed8", bad: "#b4381f",
};
type Attrs = Record<string, string | number>;

function el(svg: SVGSVGElement, tag: string, attrs: Attrs, text?: string): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  if (text !== undefined) e.textContent = text;
  svg.appendChild(e);
  return e;
}
function defs(svg: SVGSVGElement): void {
  const d = el(svg, "defs", {});
  for (const [id, col] of [["a", C.ink], ["av", C.ver], ["as", C.soft]] as const) {
    const m = document.createElementNS(NS, "marker");
    for (const [k, v] of Object.entries({ id: id + svg.id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" })) m.setAttribute(k, String(v));
    const p = document.createElementNS(NS, "path"); p.setAttribute("d", "M0 0L10 5L0 10z"); p.setAttribute("fill", col);
    m.appendChild(p); d.appendChild(m);
  }
}
function arrow(svg: SVGSVGElement, x1: number, y1: number, x2: number, y2: number, kind: "a" | "av" | "as" = "a", dash = false): void {
  el(svg, "line", { x1, y1, x2, y2, stroke: kind === "av" ? C.ver : kind === "as" ? C.soft : C.ink, "stroke-width": 2, "marker-end": `url(#${kind}${svg.id})`, ...(dash ? { "stroke-dasharray": "5 4" } : {}) });
}
function box(svg: SVGSVGElement, x: number, y: number, w: number, h: number, fill: string, stroke = C.ink, sw = 2): void {
  el(svg, "rect", { x, y, width: w, height: h, fill, stroke, "stroke-width": sw, rx: 3 });
}
function label(svg: SVGSVGElement, x: number, y: number, t: string, o: { size?: number; bold?: boolean; color?: string; anchor?: string } = {}): void {
  el(svg, "text", { x, y, "font-size": o.size ?? 14, "font-weight": o.bold ? 700 : 400, fill: o.color ?? C.ink, "text-anchor": o.anchor ?? "middle", "font-family": "inherit" }, t);
}

const DRAW: Record<string, (s: SVGSVGElement) => void> = {
  timeline(s) {
    el(s, "line", { x1: 60, y1: 70, x2: 860, y2: 70, stroke: C.ink, "stroke-width": 3 });
    const ev: [number, string, string, string][] = [[110, "Dec 2", "The NSA", "migrate now"], [340, "same week", "9 tech giants", "migrate “as soon as possible”"], [580, "Dec 5", "OpenAI and Anthropic", "weaknesses found"], [810, "", "Bitcoin", "down as much as 50% in a month"]];
    ev.forEach(([x, d, t, sub], i) => {
      el(s, "circle", { cx: x, cy: 70, r: 9, fill: i === 3 ? C.sig : C.ink });
      label(s, x, 44, d, { size: 13, color: C.soft });
      label(s, x, 104, t, { bold: true, size: 15, color: i === 3 ? C.sig : C.ink });
      label(s, x, 126, sub, { size: 13, color: C.soft });
    });
  },
  owners(s) {
    const row = (y: number, items: [string, string, string][]) => items.forEach(([t, sub, fill], i) => {
      const x = 20 + i * 225; const white = fill !== "#fff";
      box(s, x, y, 180, 70, fill); label(s, x + 90, y + 30, t, { bold: true, color: white ? "#fff" : C.ink }); label(s, x + 90, y + 52, sub, { size: 13, color: white ? "#f1efe9" : C.soft });
      if (i < items.length - 1) arrow(s, x + 182, y + 35, x + 223, y + 35);
    });
    label(s, 20, 26, "Classic NFT", { anchor: "start", bold: true, color: C.bad });
    row(38, [["Private key", "one number (ECDSA)", "#fff"], ["Public key", "visible after 1 tx", C.bad], ["Address", "owns the NFT", "#fff"], ["NFT", "", "#fff"]]);
    label(s, 20, 156, "Schrodinger", { anchor: "start", bold: true, color: C.ver });
    row(168, [["Phrase", "24 words, secret", "#fff"], ["WOTS key", "67 hash chains", C.secret], ["Fingerprint", "owns the cat", C.top], ["Cat", "", "#fff"]]);
  },
  transfer(s) {
    const col: [string, string, string, string][] = [["Recipient", "makes a receiving code", "#fff", "cat #3991 + a fresh fingerprint"], ["You", "sign with your phrase", C.sig, "“#3991 → this fingerprint”"], ["Any wallet", "sends it, pays the gas", "#fff", "whichever"], ["The contract", "checks the signature", C.ver, "then changes the owner"]];
    col.forEach(([t, sub, c, small], i) => {
      const x = 15 + i * 228; const white = c !== "#fff";
      box(s, x, 50, 190, 90, c);
      label(s, x + 95, 84, t, { bold: true, size: 17, color: white ? "#fff" : C.ink });
      label(s, x + 95, 110, sub, { size: 13.5, color: white ? "#f3efe8" : C.soft });
      label(s, x + 95, 170, small, { size: 13, color: C.soft });
      if (i < 3) arrow(s, x + 192, 95, x + 226, 95);
    });
    box(s, 270, 200, 380, 40, C.top); label(s, 460, 226, "keyOf[3991] = the recipient's fingerprint", { size: 14, color: "#fff", bold: true });
    arrow(s, 794, 140, 660, 215, "av", true);
    label(s, 460, 28, "the contract never looks at who sends, only at the signature", { size: 14, color: C.soft });
  },
  chain(s) {
    const w = 40, gap = 14, x0 = 20, y = 50;
    for (let i = 0; i < 16; i++) {
      const x = x0 + i * (w + gap);
      box(s, x, y, w, 40, i === 0 ? C.secret : i === 15 ? C.top : "#fff");
      label(s, x + w / 2, y + 26, String(i), { bold: true, color: i === 0 || i === 15 ? "#fff" : C.ink });
      if (i < 15) arrow(s, x + w + 1, y + 20, x + w + gap - 1, y + 20);
    }
    label(s, x0 + 20, 120, "secret start", { size: 13, color: C.soft });
    label(s, x0 + 15 * (w + gap) + 20, 120, "end", { size: 13, color: C.soft });
    label(s, 460, 30, "each → is one keccak256: easy to the right, impossible to the left", { size: 14, color: C.soft });
  },
  derive(s) {
    box(s, 10, 120, 150, 70, "#fff"); label(s, 85, 148, "Phrase", { bold: true }); label(s, 85, 170, "24 words", { color: C.soft });
    arrow(s, 160, 155, 200, 155);
    box(s, 202, 120, 130, 70, C.secret); label(s, 267, 148, "Seed", { bold: true, color: "#fff" }); label(s, 267, 170, "32 bytes", { color: "#cfcae0" });
    arrow(s, 332, 155, 372, 155);
    const rows = [30, 85, 140, 250]; const names = ["chain 1", "chain 2", "chain 3", "chain 67"];
    rows.forEach((y, r) => {
      el(s, "line", { x1: 372, y1: 155, x2: 400, y2: y + 15, stroke: C.ink, "stroke-width": 1.5 });
      box(s, 400, y, 26, 30, C.secret); label(s, 413, y - 6, names[r]!, { size: 12, color: C.soft });
      for (let k = 1; k <= 6; k++) { const x = 400 + k * 38; arrow(s, x - 11, y + 15, x - 1, y + 15); if (k < 6) box(s, x, y, 26, 30, "#e7e3f0"); }
      label(s, 400 + 5 * 38 + 13, y + 20, "…", { size: 18 });
      box(s, 400 + 6 * 38, y, 26, 30, C.top);
      arrow(s, 400 + 6 * 38 + 26, y + 15, 690, 160, "as");
    });
    label(s, 413 + 3 * 38, 215, "⋮", { size: 22, color: C.soft });
    label(s, 400 + 3 * 38 + 13, 318, "15 hashes per chain", { size: 13, color: C.soft });
    box(s, 692, 125, 90, 70, "#fff"); label(s, 737, 155, "hash", { bold: true }); label(s, 737, 175, "of the 67 ends", { size: 12, color: C.soft });
    arrow(s, 782, 160, 812, 160);
    box(s, 814, 115, 100, 90, C.top); label(s, 864, 150, "Fingerprint", { bold: true, color: "#fff", size: 13 }); label(s, 864, 170, "keyOf[id]", { color: "#cfe0ff", size: 13 }); label(s, 864, 190, "on chain", { color: "#cfe0ff", size: 11 });
  },
  sign(s) {
    label(s, 20, 26, "message = hash(network, contract, cat id, current key, action, new key)", { anchor: "start", size: 14, color: C.soft });
    const ex = [{ n: "chain 1", d: 3 }, { n: "chain 2", d: 12 }, { n: "chain 3", d: 0 }, { n: "chain 67", d: 9 }];
    const w = 30, gap = 10, x0 = 250;
    ex.forEach((c, r) => {
      const y = 50 + r * 60 + (r === 3 ? 20 : 0);
      label(s, 20, y + 22, c.n, { anchor: "start", size: 14 });
      box(s, 190, y + 2, 34, 30, "#fff"); label(s, 207, y + 23, c.d.toString(16).toUpperCase(), { bold: true });
      for (let i = 0; i < 16; i++) {
        const x = x0 + i * (w + gap);
        const fill = i < c.d ? C.secret : i === c.d ? C.sig : i === 15 ? C.top : "#e4f1e8";
        box(s, x, y, w, 34, fill, i === c.d ? C.sig : C.ink, i === c.d ? 3 : 2);
        if (i < 15) arrow(s, x + w + 1, y + 17, x + w + gap - 1, y + 17, i >= c.d ? "av" : "a");
      }
      if (r === 2) label(s, 120, y + 56, "⋮", { size: 20, color: C.soft });
    });
    label(s, 207, 44, "digit", { size: 12, color: C.soft });
  },
  reveal(s) {
    const w = 40, gap = 14, x0 = 20, y = 45, d = 3;
    for (let i = 0; i < 16; i++) {
      const x = x0 + i * (w + gap);
      box(s, x, y, w, 40, i < d ? C.secret : i === d ? C.sig : "#e4f1e8", i === d ? C.sig : C.ink, i === d ? 3 : 2);
      label(s, x + w / 2, y + 26, String(i), { bold: true, color: i <= d ? "#fff" : C.ink });
      if (i < 15) arrow(s, x + w + 1, y + 20, x + w + gap - 1, y + 20, i >= d ? "av" : "a");
    }
    const xs = (i: number) => x0 + i * (w + gap);
    el(s, "line", { x1: xs(0), y1: 110, x2: xs(d) - 6, y2: 110, stroke: C.secret, "stroke-width": 3 });
    label(s, (xs(0) + xs(d)) / 2, 132, "stays secret", { size: 14, bold: true, color: C.secret });
    el(s, "line", { x1: xs(d), y1: 110, x2: xs(15) + w, y2: 110, stroke: C.ver, "stroke-width": 3 });
    label(s, (xs(d) + xs(15) + w) / 2, 132, "public once signed (digit 3 shown)", { size: 14, bold: true, color: C.ver });
    label(s, 460, 26, "one chain where the message digit is 3", { size: 14, color: C.soft });
  },
  paths(s) {
    box(s, 20, 80, 200, 70, C.top); label(s, 120, 110, "Current key", { bold: true, color: "#fff" }); label(s, 120, 132, "signs an action", { size: 13, color: "#cfe0ff" });
    arrow(s, 222, 100, 330, 50); arrow(s, 222, 130, 330, 180);
    box(s, 332, 15, 270, 70, "#fff"); label(s, 467, 44, "You keep the cat", { bold: true }); label(s, 467, 66, "list, reprice, unlist", { size: 13, color: C.soft });
    box(s, 332, 145, 270, 70, "#fff"); label(s, 467, 174, "It changes hands", { bold: true }); label(s, 467, 196, "give, sale, accepted offer", { size: 13, color: C.soft });
    arrow(s, 604, 50, 660, 50); arrow(s, 604, 180, 660, 180);
    box(s, 662, 15, 240, 70, C.top); label(s, 782, 44, "your next key", { bold: true, color: "#fff" }); label(s, 782, 66, "67 fresh chains", { size: 13, color: "#cfe0ff" });
    box(s, 662, 145, 240, 70, C.ver); label(s, 782, 174, "the new owner's key", { bold: true, color: "#fff", size: 14 }); label(s, 782, 196, "nothing left for you to do", { size: 13, color: "#e4f1e8" });
  },
  next(s) {
    const keys: [string, string, string][] = [["key 1", "used", C.line], ["key 2", "used", C.line], ["key 3", "holds the cat", C.top], ["key 4", "next", "#fff"]];
    keys.forEach(([t, sub, col], i) => {
      const x = 40 + i * 220; const white = col === C.top;
      box(s, x, 25, 150, 60, col);
      label(s, x + 75, 52, t, { bold: true, color: white ? "#fff" : C.ink }); label(s, x + 75, 72, sub, { size: 13, color: white ? "#cfe0ff" : C.soft });
      if (i < 3) { arrow(s, x + 152, 55, x + 218, 55); label(s, x + 185, 45, "signs", { size: 12, color: C.soft }); }
    });
    label(s, 460, 112, "all from the same phrase: each action signs with the current key and names the next one", { size: 13, color: C.soft });
  },
};

/** draws every <svg data-diagram="name"> under `root` (idempotent) */
export function drawDiagrams(root: ParentNode): void {
  root.querySelectorAll<SVGSVGElement>("svg[data-diagram]").forEach((s) => {
    if (s.childNodes.length) return;
    const draw = DRAW[s.dataset.diagram!];
    if (!draw) return;
    s.id = "d-" + s.dataset.diagram;
    defs(s); // arrow heads
    draw(s);
  });
}
