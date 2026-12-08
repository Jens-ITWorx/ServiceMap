import { describe, expect, it } from "vitest";
import { changedFields, filterSuggestions } from "./auditViewModel";
import type { TopologySuggestion } from "./api";

describe("change explanation", () => {
  it("shows only changed fields with their before and after values", () => {
    expect(changedFields(
      { name: "API", lifecycle: "active", depends_on: ["db"] },
      { name: "API", lifecycle: "stale", depends_on: ["db", "cache"] },
    )).toEqual([
      { field: "lifecycle", before: "active", after: "stale" },
      { field: "depends_on", before: "db", after: "db, cache" },
    ]);
  });
});

describe("discovery review", () => {
  const suggestion = (id: string, confidence: "low" | "high" | "confirmed", evidence: string[]): TopologySuggestion => ({
    id, confidence, evidence, suggestion_type: "relation", status: "open",
    run_id: "run", source_ref: "source", source_service_id: null,
    target_ref: "target", target_service_id: null, proposed_name: null,
    proposed_kind: null, proposed_url: null, proposed_host: null,
    proposed_port: null, proposed_category: "unknown", proposed_group: null,
    relation_type: null, created_at: "", updated_at: "",
  });

  it("filters by confidence and evidence text", () => {
    const items = [suggestion("low", "low", ["Shared Docker network hint: bridge"]), suggestion("high", "high", ["Explicit link"] )];
    expect(filterSuggestions(items, { query: "bridge", confidence: "all", type: "all" }).map((item) => item.id)).toEqual(["low"]);
    expect(filterSuggestions(items, { query: "", confidence: "high", type: "all" }).map((item) => item.id)).toEqual(["high"]);
  });

  it("keeps the actionable queue focused on high-confidence findings", () => {
    const items = [suggestion("low", "low", []), suggestion("high", "high", []), suggestion("confirmed", "confirmed", [])];
    expect(filterSuggestions(items, { query: "", confidence: "actionable", type: "all" }).map((item) => item.id)).toEqual(["high", "confirmed"]);
  });
});
