/** Combine per-office scores without re-scoring; use the oldest timestamp and surface stale results. */
export function combineCampusRisk(results) {
  return {
    ...(results[0] ?? {}),
    items: results.flatMap((r) => r.items ?? []),
    stale: results.some((r) => r.stale),
    as_of: results.map((r) => r.as_of).filter(Boolean).sort()[0] ?? null,
  };
}
