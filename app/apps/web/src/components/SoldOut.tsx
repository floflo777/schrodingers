"use client";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useStats } from "@/lib/queries";
import { num } from "@/lib/format";
import { Modal, type ModalHandle } from "./Modal";

// Shown once per device, the first time the site is open after the public mint sold out (or at the
// moment it does, if the page is open). On localhost, /?soldout previews it.
const SEEN = "schrodingers:soldout-seen";
const COLORS = ["#e08a3c", "#f3efe6", "#638596", "#2f5bd8", "#c8401a", "#a9d2b2", "#f2c14e"];

interface Spark { x: number; y: number; vx: number; vy: number; life: number; age: number; size: number; color: string }

/** square "pixel" fireworks on a full-screen canvas; stops by itself after `seconds` */
function fireworks(canvas: HTMLCanvasElement, seconds = 9): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  let raf = 0, last = performance.now(), nextBurst = 0;
  const start = last;
  const sparks: Spark[] = [];
  const fit = () => { canvas.width = window.innerWidth; canvas.height = window.innerHeight; };
  fit();
  window.addEventListener("resize", fit);
  const burst = () => {
    const x = canvas.width * (0.12 + Math.random() * 0.76), y = canvas.height * (0.12 + Math.random() * 0.4);
    const color = COLORS[Math.floor(Math.random() * COLORS.length)]!, other = COLORS[Math.floor(Math.random() * COLORS.length)]!;
    const n = 46 + Math.floor(Math.random() * 30), power = 170 + Math.random() * 190;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.2, v = power * (0.45 + Math.random() * 0.55);
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1.1 + Math.random() * 0.8, age: 0, size: 5 + Math.floor(Math.random() * 2) * 2, color: i % 4 === 0 ? other : color });
    }
  };
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const t = (now - start) / 1000;
    if (t < seconds && now >= nextBurst) { burst(); nextBurst = now + 280 + Math.random() * 520; }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]!;
      s.age += dt;
      if (s.age >= s.life) { sparks.splice(i, 1); continue; }
      s.vx *= 1 - 1.6 * dt; s.vy = s.vy * (1 - 1.6 * dt) + 260 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt;
      const left = 1 - s.age / s.life, size = left < 0.35 ? Math.max(2, Math.round(s.size * left / 0.35)) : s.size;
      ctx.fillStyle = s.color;
      // snapped to a pixel grid, like the cats
      ctx.fillRect(Math.round(s.x / 2) * 2, Math.round(s.y / 2) * 2, size, size);
    }
    if (t < seconds || sparks.length) raf = requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
  raf = requestAnimationFrame(frame);
  return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", fit); ctx.clearRect(0, 0, canvas.width, canvas.height); };
}

export function SoldOut() {
  const { data: s } = useStats();
  const modal = useRef<ModalHandle>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef(false);
  const soldOut = !!s && (s.publicMinted ?? s.minted.public) >= s.publicSupply;

  useEffect(() => {
    if (shown.current || !s) return;
    const preview = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) && new URLSearchParams(window.location.search).has("soldout");
    if (!preview) {
      if (!soldOut) return;
      try { if (window.localStorage.getItem(SEEN)) return; window.localStorage.setItem(SEEN, "1"); } catch { /* no storage: shown at each visit */ }
    }
    shown.current = true;
    modal.current?.open();
    if (!canvas.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const stop = fireworks(canvas.current);
    const dialog = canvas.current.closest("dialog");
    dialog?.addEventListener("close", stop, { once: true });
  }, [s, soldOut]);

  return (
    <Modal ref={modal} title="Sold out" className="modal soldout">
      <canvas ref={canvas} className="fireworks" aria-hidden="true" />
      {s ? (
        <>
          <p className="soldout-big">All {num(s.publicSupply)} cats of the public mint have found an owner.</p>
          <p>Thank you to everyone who minted one.</p>
          <p>Nothing stops here. The cats keep trading on the contract&rsquo;s own market, with no fee and no royalties.</p>
          <div className="row-btns">
            <Link className="btn" href="/explore" onClick={() => modal.current?.close()}>See the market</Link>
          </div>
        </>
      ) : null}
    </Modal>
  );
}
