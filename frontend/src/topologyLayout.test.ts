import { describe, expect, it } from "vitest";
import type { Edge, Node } from "@xyflow/react";

import { arrangeTopology, clearTopologyLayoutCache, topologyStructureKey } from "./topologyLayout";

const node = (id: string): Node => ({ id, position: { x: 0, y: 0 }, data: {} });

describe("topology layout", () => {
  it("lays out in-thread without Worker support and reuses cached results", async () => {
    clearTopologyLayoutCache();
    const nodes = [node("a"), node("b")];
    const edges: Edge[] = [{ id: "a-b", source: "a", target: "b" }];
    const first = await arrangeTopology(nodes, edges);
    expect(Object.keys(first.positions).sort()).toEqual(["a", "b"]);
    expect(await arrangeTopology(nodes, edges)).toBe(first);
  });

  it("routes a multi-level graph in the fallback solver", async () => {
    const graph = await arrangeTopology([node("db"), node("api"), node("ui")], [
      { id: "one", source: "db", target: "api" },
      { id: "two", source: "api", target: "ui" },
    ]);
    expect(graph.positions.db.x).toBeLessThan(graph.positions.api.x);
    expect(graph.positions.api.x).toBeLessThan(graph.positions.ui.x);
    expect(graph.routes.one.length).toBeGreaterThan(1);
    const vertical = await arrangeTopology([node("db"), node("api"), node("ui")], [
      { id: "one", source: "db", target: "api" },
      { id: "two", source: "api", target: "ui" },
    ], true);
    expect(vertical.positions.db.y).toBeLessThan(vertical.positions.api.y);
    expect(vertical.positions.api.y).toBeLessThan(vertical.positions.ui.y);
  }, 30_000);

  it("keeps the layout cache bounded", async () => {
    clearTopologyLayoutCache();
    const firstNodes = [node("n0")];
    const first = await arrangeTopology(firstNodes, []);
    for (let index = 1; index <= 40; index += 1) {
      await arrangeTopology([node(`n${index}`)], []);
    }
    // The oldest entry was evicted, so a fresh object is computed.
    expect(await arrangeTopology(firstNodes, [])).not.toBe(first);
    expect(topologyStructureKey(firstNodes, [])).toBe("n0|");
    // 42 ELK layouts can exceed the 5 s default on a busy CI runner.
  }, 30_000);
});
