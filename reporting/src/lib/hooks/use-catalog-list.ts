import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { toast } from "sonner";

export type CatalogListKind = "reports" | "charts" | "dashboards";

export const CATALOG_PAGE_SIZE = 20;

export interface CatalogListState {
  page: number;
  setPage: (page: number) => void;
  search: string;
  setSearch: (search: string) => void;
  onlyMobile: boolean;
  setOnlyMobile: (only: boolean) => void;
  total: number;
  totalPages: number;
  /** Nothing narrows the list, so an empty one means there is nothing at all. */
  unfiltered: boolean;
}

/** One page of a catalogue, narrowed by a search and by the phone app's switch. */
export function useCatalogList<Row>(kind: CatalogListKind) {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [onlyMobile, setOnlyMobile] = useState(false);
  const q = useDeferredValue(search.trim());

  const { data, isLoading } = useQuery<{ items: Row[]; meta: { total: number; totalPages: number } }>({
    queryKey: [kind, { page, q, onlyMobile }],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), pageSize: String(CATALOG_PAGE_SIZE) });
      if (q) params.set("q", q);
      if (onlyMobile) params.set("mobile", "true");
      const res = await fetch(`/api/${kind}?${params}`);
      const body = await res.json();
      return body.data ?? { items: [], meta: { total: 0, totalPages: 0 } };
    },
    placeholderData: keepPreviousData,
  });

  // A page past the end — the last row of it was deleted, or switched off under the filter.
  const totalPages = data?.meta.totalPages ?? 0;
  if (data && page > 0 && page >= totalPages) setPage(Math.max(totalPages - 1, 0));

  const state: CatalogListState = {
    page,
    setPage,
    search,
    setSearch: (value) => {
      setSearch(value);
      setPage(0);
    },
    onlyMobile,
    setOnlyMobile: (only) => {
      setOnlyMobile(only);
      setPage(0);
    },
    total: data?.meta.total ?? 0,
    totalPages,
    unfiltered: !q && !onlyMobile,
  };
  return { items: data?.items, isLoading, state };
}

/** Switch one report, chart or dashboard on or off in the phone app. */
export function useMobileSwitch(kind: CatalogListKind) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, isMobile }: { id: string; name: string; isMobile: boolean }) => {
      const res = await fetch(`/api/${kind}/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isMobile }),
      });
      const body = await res.json();
      if (!body.success) throw new Error(body.error?.message || "Could not change it");
    },
    onSuccess: (_done, { name, isMobile }) => {
      toast.success(`${name} is ${isMobile ? "now" : "no longer"} in the mobile app`);
      queryClient.invalidateQueries({ queryKey: [kind] });
    },
    onError: (error) => toast.error(error.message),
  });
}
