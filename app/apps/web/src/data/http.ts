import type { CatDetail, PunkFloor, Stats } from "@shared/api";
import { CONFIG } from "@/config";
import { NotFoundError, type ActivityPage, type CatsResponse, type DataSource, type TraitCounts } from "./types";

// The indexer (app/services/indexer) behind nginx: GET-only, cacheable JSON. See app/shared/api.ts.

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${CONFIG.API_BASE}${path}`, { headers: { accept: "application/json" } });
  if (res.status === 404) throw new NotFoundError(path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const httpSource: DataSource = {
  stats: () => get<Stats>("/stats.json"),
  cats: () => get<CatsResponse>("/cats.json"),
  cat: (id) => get<CatDetail>(`/cat/${id}.json`),
  activity: (before, kind) => {
    const q = [before === undefined ? "" : `before=${before}`, kind ? `kind=${kind}` : ""].filter(Boolean).join("&");
    return get<ActivityPage>(q ? `/activity.json?${q}` : "/activity.json");
  },
  traits: () => get<TraitCounts>("/traits.json"),
  punkFloor: () => get<PunkFloor>("/punk-floor.json"),
};
