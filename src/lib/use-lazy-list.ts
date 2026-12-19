"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export interface UseLazyListOptions<T> {
  pageSize?: number;
  query?: string;
  filter?: (item: T, needle: string) => boolean;
}

export interface UseLazyListResult<T> {
  filtered: readonly T[];
  visible: readonly T[];
  hasMore: boolean;
  totalCount: number;
  visibleCount: number;
  loadMore(): void;
  reset(): void;
  sentinelRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Progressive lazy renderer for large lists and tables. Renders `pageSize` rows
 * up front and automatically appends batches when the bottom sentinel enters
 * the scroll viewport via `IntersectionObserver`.
 */
export function useLazyList<T>(
  items: readonly T[],
  options: UseLazyListOptions<T> = {},
): UseLazyListResult<T> {
  const pageSize = Math.max(10, Math.min(200, options.pageSize ?? 40));
  const needle = (options.query ?? "").trim().toLowerCase();
  const [limit, setLimit] = useState(pageSize);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    if (!needle || !options.filter) return items;
    return items.filter((item) => options.filter!(item, needle));
  }, [items, needle, options.filter]);

  useEffect(() => {
    setLimit(pageSize);
  }, [needle, pageSize, items.length]);

  const effectiveLimit = Math.min(filtered.length, limit);
  const visible = useMemo(() => filtered.slice(0, effectiveLimit), [filtered, effectiveLimit]);
  const hasMore = effectiveLimit < filtered.length;

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setLimit((current) => Math.min(filtered.length, current + pageSize));
        }
      },
      { rootMargin: "120px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [filtered.length, hasMore, pageSize]);

  return {
    filtered,
    visible,
    hasMore,
    totalCount: filtered.length,
    visibleCount: visible.length,
    loadMore: () => setLimit((current) => Math.min(filtered.length, current + pageSize)),
    reset: () => setLimit(pageSize),
    sentinelRef,
  };
}
