import type { ReactNode } from "react";
import { core } from "@/core";

/**
 * Where a packages/core-driven flow mounts. Until core is plugged in it shows `preview` (the steps,
 * with disabled controls) and a short note; afterwards `children` (the live flow) replaces it.
 */
export function CoreSlot({ name, preview, children }: { name: string; preview: ReactNode; children?: ReactNode }) {
  if (core.available && children) return <div data-slot={name}>{children}</div>;
  return (
    <div className="box slot" data-slot={name}>
      {preview}
      <p className="slot-note small">Opens with the signing module. Until then nothing here can be used.</p>
    </div>
  );
}
