import { describe, expect, test } from "bun:test";
import { gridLayout, savedLayout } from "../grid-layout";

const widget = (id: string, position?: object) => ({
  id,
  position_config: position ? JSON.stringify(position) : null,
});

describe("gridLayout", () => {
  test("gives every widget a size from the first draw, never the grid's 1×1 default", () => {
    const layout = gridLayout([widget("a", { x: 6, y: 0, w: 6, h: 4 }), widget("b")], [], null);
    expect(layout.map(({ i, x, w, h }) => ({ i, x, w, h }))).toEqual([
      { i: "a", x: 6, w: 6, h: 4 },
      { i: "b", x: 0, w: 4, h: 4 },
    ]);
  });

  test("prefers what was moved, then what the dashboard saved", () => {
    const saved = [{ i: "a", x: 0, y: 0, w: 3, h: 3 }];
    const widgets = [widget("a", { w: 6, h: 4 }), widget("new", { w: 6, h: 2 })];
    expect(gridLayout(widgets, saved, null).map((item) => item.w)).toEqual([3, 6]);
    const moved = [{ i: "a", x: 1, y: 0, w: 8, h: 3 }];
    expect(gridLayout(widgets, saved, moved).map((item) => item.w)).toEqual([8, 6]);
  });
});

describe("savedLayout", () => {
  test("reads the large layout and ignores anything it cannot read", () => {
    const items = [{ i: "a", x: 0, y: 0, w: 4, h: 4 }];
    expect(savedLayout(JSON.stringify({ layouts: { lg: items } }))).toEqual(items);
    expect(savedLayout("{}")).toEqual([]);
    expect(savedLayout("not json")).toEqual([]);
    expect(savedLayout(null)).toEqual([]);
  });
});
