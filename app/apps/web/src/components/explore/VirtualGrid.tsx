"use client";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

// Window-scrolled virtual grid: only the rows near the viewport exist in the DOM, so 10,000 cats
// stay smooth on a phone. Cells are square art plus a fixed caption, so every row has the same
// height and the layout is pure arithmetic (no measuring, no layout shift). Rendered client-side
// only, so the inline positions are set through the CSSOM and stay compatible with a strict CSP.

interface Props<T> {
  items: readonly T[];
  keyOf(item: T): string | number;
  render(item: T): ReactNode;
  minCell: number;      // px
  gap: number;          // px
  captionRem: number;   // fixed caption height under the square art
  overscan?: number;    // rows
  label: string;
}

const useIso = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function VirtualGrid<T>({ items, keyOf, render, minCell, gap, captionRem, overscan = 4, label }: Props<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [range, setRange] = useState<[number, number]>([0, 8]);

  useIso(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rem = typeof window === "undefined" ? 16 : parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const cols = Math.max(2, Math.floor((width + gap) / (minCell + gap)));
  const cell = width ? (width - gap * (cols - 1)) / cols : minCell;
  const rowH = cell + captionRem * rem + gap;
  const rows = Math.ceil(items.length / cols);

  useEffect(() => {
    const update = () => {
      const el = ref.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const first = Math.max(0, Math.floor(-top / rowH) - overscan);
      const last = Math.min(rows, Math.ceil((window.innerHeight - top) / rowH) + overscan);
      setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => { window.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, [rowH, rows, overscan]);

  const out: ReactNode[] = [];
  for (let r = range[0]; r < Math.min(range[1], rows); r++) {
    const slice = items.slice(r * cols, r * cols + cols);
    out.push(
      <div key={r} role="presentation" className="vrow"
        style={{ transform: `translateY(${r * rowH}px)`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, ["--gap" as string]: `${gap}px` }}>
        {slice.map((it) => <div key={keyOf(it)} role="listitem">{render(it)}</div>)}
      </div>,
    );
  }
  return (
    <div ref={ref} className="vgrid" role="list" aria-label={label} style={{ height: Math.max(0, rows * rowH - gap) }}>
      {width ? out : null}
    </div>
  );
}
