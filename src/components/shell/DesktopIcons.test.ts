import { describe, expect, it } from "vitest";
import { findNearestIconInDirection, type IconRect } from "./DesktopIcons";

function rect(left: number, top: number, size = 80): IconRect {
  return { left, top, right: left + size, bottom: top + size, width: size, height: size };
}

describe("findNearestIconInDirection", () => {
  const grid = [
    { id: "a", rect: rect(0, 0) },
    { id: "b", rect: rect(0, 100) },
    { id: "c", rect: rect(0, 200) },
    { id: "d", rect: rect(100, 0) },
    { id: "e", rect: rect(100, 100) },
  ];

  it("moves down, up, right, and left to the geometrically nearest icon", () => {
    expect(findNearestIconInDirection(grid[0].rect, grid.slice(1), "ArrowDown")).toBe("b");
    expect(findNearestIconInDirection(grid[1].rect, grid.filter((x) => x.id !== "b"), "ArrowUp")).toBe("a");
    expect(findNearestIconInDirection(grid[0].rect, grid.slice(1), "ArrowRight")).toBe("d");
    expect(findNearestIconInDirection(grid[4].rect, grid.filter((x) => x.id !== "e"), "ArrowLeft")).toBe("b");
  });

  it("returns null when no icon exists in the requested direction", () => {
    expect(findNearestIconInDirection(grid[0].rect, grid.slice(1), "ArrowUp")).toBeNull();
    expect(findNearestIconInDirection(grid[0].rect, grid.slice(1), "ArrowLeft")).toBeNull();
    expect(findNearestIconInDirection(grid[3].rect, grid.filter((x) => x.id !== "d"), "ArrowRight")).toBeNull();
  });
});
