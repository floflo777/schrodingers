"use client";
import type { ActivityGroup } from "@shared/api";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { CONFIG } from "@/config";
import { dataSource } from "@/data/source";
import { publicClient, punksDataAbi } from "./rpc";

// TanStack Query hooks over the data seam. Polling periods match the indexer's cache lifetimes.

export const useStats = () =>
  useQuery({ queryKey: ["stats"], queryFn: async () => (await dataSource()).stats(), refetchInterval: CONFIG.POLL_MS });

/** the indexer reads it every ten minutes: one minute here is plenty */
export const usePunkFloor = () =>
  useQuery({ queryKey: ["punk-floor"], queryFn: async () => (await dataSource()).punkFloor(), refetchInterval: 60_000, staleTime: 30_000 });

export const useCats = () =>
  useQuery({ queryKey: ["cats"], queryFn: async () => (await dataSource()).cats(), refetchInterval: 30_000, staleTime: 15_000 });

export const useCat = (id: number | null) =>
  useQuery({
    queryKey: ["cat", id],
    queryFn: async () => (await dataSource()).cat(id!),
    enabled: id !== null,
    refetchInterval: 15_000,
    retry: (n, e) => e.name !== "NotFoundError" && n < 2,
  });

export const useTraits = () =>
  useQuery({ queryKey: ["traits"], queryFn: async () => (await dataSource()).traits(), refetchInterval: 60_000, staleTime: 30_000 });

export const useActivity = (kind?: ActivityGroup) =>
  useInfiniteQuery({
    queryKey: ["activity", kind ?? "all"],
    queryFn: async ({ pageParam }) => (await dataSource()).activity(pageParam, kind),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.items.length < 50 ? undefined : last.items[last.items.length - 1]!.block),
    refetchInterval: CONFIG.POLL_MS,
  });

/** a punk's image, read on chain from CryptoPunksData; never changes, cached for the session */
export const usePunkImage = (index: number) =>
  useQuery({
    queryKey: ["punk", index],
    queryFn: () => publicClient().readContract({ address: CONFIG.PUNKS_DATA, abi: punksDataAbi, functionName: "punkImageSvg", args: [index] }),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 1,
  });
