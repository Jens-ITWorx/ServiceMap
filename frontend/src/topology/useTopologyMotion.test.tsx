// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Edge, NodeProps } from "@xyflow/react";

import { useDisplayPreferences } from "../shell/displayPreferences";
import { ServiceNodeView, type ServiceNode } from "./ServiceNode";
import { topologyMotion, useTopologyMotion } from "./useTopologyMotion";

vi.mock("@xyflow/react", () => ({
  Handle: () => null,
  Position: { Left: "left", Right: "right" },
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function node(id: string): ServiceNode {
  return {
    id, type: "service", position: { x: 0, y: 0 }, className: "service-node",
    data: {
      name: id, status: "down", kind: "http", dependencyCount: 0, latency: null,
      rootCause: id === "source", impacted: id === "middle" || id === "consumer",
      group: null, criticality: "high", flapping: false, category: "application",
    },
  };
}
const nodes = ["source", "middle", "consumer", "isolated"].map(node);
const edges: Edge[] = [
  { id: "a", source: "source", target: "middle", data: { pulse: true } },
  { id: "b", source: "middle", target: "consumer", data: { pulse: true } },
  { id: "c", source: "consumer", target: "middle", data: { pulse: true } },
  { id: "d", source: "consumer", target: "isolated" },
];
const options = { hoveredNodeId: null, selectedId: null, selectedEdgeId: null, animateLayout: true };

describe("topology motion", () => {
  it("propagates in dependency order, stops at nonincident links and handles cycles", () => {
    const graph = topologyMotion(nodes, edges, options, null);
    expect(graph.nodes.map(n => n.data.incidentDelay)).toEqual([0, 240, 480, 0]);
    expect(graph.edges[1].data.delay).toBe(240);
    expect(graph.edges[3].data.pulse).toBeUndefined();
    expect(graph.nodes[0].className).toContain("layout-motion");
    const edit = topologyMotion(nodes, edges, { ...options, animateLayout: false }, null);
    expect(edit.nodes[0].className).not.toContain("layout-motion");
    expect(edit.edges[0].className).not.toContain("layout-motion");
  });

  it("highlights direct neighbors only and ignores stale focus after filtering", () => {
    const graph = topologyMotion(nodes, edges, { ...options, hoveredNodeId: "source" }, "isolated");
    expect(graph.nodes[0].className).toContain("is-focal");
    expect(graph.nodes[1].className).toContain("is-connected");
    expect(graph.nodes[2].className).toContain("is-muted");
    expect(graph.edges[0].data.highlighted).toBe(true);
    expect(graph.edges[1].data.dimmed).toBe(true);
    const filtered = topologyMotion(nodes, edges, options, "missing");
    expect(filtered.nodes.every(n => !n.className.includes("is-muted"))).toBe(true);
    const relation = topologyMotion(nodes, edges, { ...options, selectedEdgeId: "b" }, null);
    expect(relation.edges.filter(e => e.data.highlighted).map(e => e.id)).toEqual(["b"]);
  });

  it("restores selection after keyboard focus leaves", () => {
    const { result } = renderHook(() => useTopologyMotion(nodes, edges, { ...options, selectedId: "isolated" }));
    const target = document.createElement("button");
    target.className = "react-flow__node";
    target.dataset.id = "source";
    document.body.append(target);
    target.focus();
    act(() => result.current.onFocusCapture({ target } as unknown as React.FocusEvent<HTMLDivElement>));
    expect(result.current.nodes[0].className).toContain("is-focal");
    act(() => result.current.onBlurCapture());
    expect(result.current.nodes[3].className).toContain("is-focal");
    target.remove();
  });

  it("shows recovery only on a live transition and clears it after one pass", () => {
    vi.useFakeTimers();
    const props = {
      ...node("middle"), type: "service", dragging: false, selected: false, draggable: false,
      selectable: true, deletable: false, zIndex: 0, isConnectable: false,
      positionAbsoluteX: 0, positionAbsoluteY: 0,
    } satisfies NodeProps<ServiceNode>;
    const view = render(<ServiceNodeView {...props} />);
    expect(view.container.querySelector(".node-change")).toBeNull();
    view.rerender(<ServiceNodeView {...props} data={{ ...props.data, status: "healthy" }} />);
    expect(view.container.querySelector(".is-recovery")).not.toBeNull();
    act(() => vi.advanceTimersByTime(1800));
    expect(view.container.querySelector(".node-change")).toBeNull();
  });
});

describe("motion preference", () => {
  it("follows live OS changes, supports explicit overrides and remembers the chosen mode", () => {
    const query = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal("matchMedia", () => query);
    const { result } = renderHook(useDisplayPreferences);
    expect(result.current.motionMode).toBe("system");
    expect(result.current.motion).toBe(false);
    act(() => { query.matches = false; query.dispatchEvent(new Event("change")); });
    expect(result.current.motion).toBe(true);
    act(() => result.current.setMotionMode("off"));
    expect(result.current.motion).toBe(false);
    act(() => { query.matches = true; query.dispatchEvent(new Event("change")); });
    act(() => result.current.setMotionMode("on"));
    expect(result.current.motion).toBe(true);
    expect(localStorage.getItem("servicemap.motion")).toBe("on");
    act(() => result.current.setMotionMode("system"));
    expect(result.current.motion).toBe(false);
  });

  it.each([["1", "on"], ["0", "off"]])("respects legacy motion preference %s", (saved, mode) => {
    localStorage.setItem("servicemap.motion", saved);
    const { result } = renderHook(useDisplayPreferences);
    expect(result.current.motionMode).toBe(mode);
  });
});
