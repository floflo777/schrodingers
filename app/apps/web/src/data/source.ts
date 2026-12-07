import { CONFIG } from "@/config";
import type { DataSource } from "./types";

// The one data-access seam. Components never import fixtures.ts or http.ts directly.
// Switching to the real indexer: build with NEXT_PUBLIC_DATA_SOURCE=api (and NEXT_PUBLIC_API_BASE
// if the API is not served at /api). The fixtures are a separate chunk, only loaded in fixture mode.

let pending: Promise<DataSource> | null = null;

export function dataSource(): Promise<DataSource> {
  pending ??= CONFIG.DATA_SOURCE === "fixtures"
    ? import("./fixtures").then((m) => m.fixtureSource)
    : import("./http").then((m) => m.httpSource);
  return pending;
}
