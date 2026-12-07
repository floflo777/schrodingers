"use client";
import { useMemo } from "react";
import type { CatSummary } from "@shared/api";
import { useCats } from "./queries";

export function useCatMap(): Map<number, CatSummary> {
  const { data } = useCats();
  return useMemo(() => new Map((data?.cats ?? []).map((c) => [c.id, c])), [data]);
}
