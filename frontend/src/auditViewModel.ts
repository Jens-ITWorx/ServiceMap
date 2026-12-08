import type { TopologySuggestion } from "./api";

const displayValue = (value: unknown): string => {
  if (value == null || value === "") return "—";
  if (Array.isArray(value)) return value.map(displayValue).join(", ") || "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

export function changedFields(before: Record<string, unknown> | null, after: Record<string, unknown> | null) {
  if (!before || !after) return [];
  return Array.from(new Set([...Object.keys(before), ...Object.keys(after)]))
    .filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]))
    .map((field) => ({ field, before: displayValue(before[field]), after: displayValue(after[field]) }));
}

export function filterSuggestions(
  suggestions: TopologySuggestion[],
  filters: { query: string; confidence: string; type: string },
) {
  const query = filters.query.trim().toLowerCase();
  return suggestions.filter((item) =>
    (filters.confidence === "all" ||
      (filters.confidence === "actionable"
        ? ["high", "confirmed"].includes(item.confidence)
        : item.confidence === filters.confidence)) &&
    (filters.type === "all" || item.suggestion_type === filters.type) &&
    (!query || [item.proposed_name, item.source_ref, item.target_ref, ...item.evidence]
      .some((value) => value?.toLowerCase().includes(query))),
  );
}
