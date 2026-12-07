"use client";
import { useEffect, useRef } from "react";
import { drawDiagrams } from "./diagrams";

const VIEW: Record<string, number> = { timeline: 170, owners: 260, transfer: 250, chain: 150, derive: 330, sign: 320, reveal: 170, paths: 230, next: 120 };

/** one diagram card; the SVG is filled in the browser by drawDiagrams */
export function Diagram({ name, title }: { name: keyof typeof VIEW; title: string }) {
  return (
    <figure className="docs-fig">
      <svg data-diagram={name} viewBox={`0 0 920 ${VIEW[name]}`} role="img" aria-label={title} />
    </figure>
  );
}

export function DocsDiagrams({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ref.current) drawDiagrams(ref.current); }, []);
  return <div ref={ref}>{children}</div>;
}
