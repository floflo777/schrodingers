import type { CatSummary } from "@shared/api";
import { TYPE_LABEL } from "./catalog";

/** alt text: "Cat 123, Ginger, beanie, bell" */
export function catAlt(c: Pick<CatSummary, "id" | "type" | "traits">): string {
  const traits = Object.values(c.traits).filter((v): v is string => !!v);
  return [`Cat ${c.id}`, TYPE_LABEL[c.type], ...traits].join(", ");
}
