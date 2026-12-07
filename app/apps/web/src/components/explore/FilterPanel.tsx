"use client";
import { useId } from "react";
import { SLOTS, TYPES, traitLabel } from "@/lib/catalog";
import { num } from "@/lib/format";
import { GROUPS, NONE, type FilterState, type Group } from "./filters";

const GROUP_LABEL: Record<Group, string> = {
  type: "Type", ...Object.fromEntries(SLOTS.map((s) => [s.key, s.label])) as Record<(typeof SLOTS)[number]["key"], string>, count: "Number of traits",
};
const TYPE_ORDER = TYPES.map((t) => t.key as string);

function optionLabel(g: Group, v: string): string {
  if (g === "type") return TYPES.find((t) => t.key === v)?.label ?? v;
  if (g === "count") return v === "1" ? "1 trait" : `${v} traits`;
  return v === NONE ? "None" : traitLabel(v);
}

function ordered(g: Group, counts: Map<string, number>): string[] {
  const vals = [...counts.keys()];
  if (g === "type") return vals.sort((a, b) => TYPE_ORDER.indexOf(a) - TYPE_ORDER.indexOf(b));
  if (g === "count") return vals.sort((a, b) => Number(a) - Number(b));
  return vals.sort((a, b) => (a === NONE ? 1 : b === NONE ? -1 : counts.get(b)! - counts.get(a)! || a.localeCompare(b)));
}

export function FilterPanel({ f, counts, toggle }: {
  f: FilterState;
  counts: Record<Group, Map<string, number>>;
  toggle(g: Group, v: string): void;
}) {
  const uid = useId();
  return (
    <div>
      {GROUPS.map((g) => {
        const sel = f.sel[g];
        return (
          <details key={g} className="fgroup" open={g === "type" || sel.size > 0 || undefined}>
            <summary>{GROUP_LABEL[g]}<span>{sel.size ? `${sel.size} selected` : ""}</span></summary>
            <ul>
              {ordered(g, counts[g]).map((v) => {
                const n = counts[g].get(v) ?? 0;
                const id = `${uid}-${g}-${v}`;
                return (
                  <li key={v}>
                    <label className={`fopt${n === 0 && !sel.has(v) ? " zero" : ""}`} htmlFor={id}>
                      <input id={id} type="checkbox" checked={sel.has(v)} onChange={() => toggle(g, v)} />
                      {optionLabel(g, v)}
                      <span className="n">{num(n)}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

export { optionLabel, GROUP_LABEL };
