import { test } from "node:test";
import assert from "node:assert/strict";
import { priceGroups, priceOffsets } from "../src/geo.js";

test("overlapping and coincident price targets separate and return to their anchors at higher zoom", () => {
  const points = [{ x: 60, y: 240 }, { x: 73, y: 232 }, { x: 73, y: 232 }, { x: 170, y: 235 }];
  const offsets = priceOffsets(points, 80, 38);
  assert.equal(offsets[3], 0);
  for (const [i, a] of points.entries()) {
    for (const [j, b] of points.slice(0, i).entries()) {
      assert.ok(Math.abs(a.x - b.x) >= 80 || Math.abs(a.y + offsets[i] - b.y - offsets[j]) >= 38);
    }
  }
  assert.deepEqual(priceOffsets([{ x: 60, y: 240 }, { x: 158, y: 179 }], 80, 38), [0, 0]);
});

test("dense overview groups split into individual homes without duplicating a pin", () => {
  const points = Array.from({ length: 15 }, (_, i) => ({ x: i * 2, y: i }));
  const distant = { x: 264, y: 240 };
  assert.deepEqual(priceGroups([...points, distant], 76, 32), [points]);
  assert.deepEqual(priceGroups(points.slice(0, 3), 76, 32), []);
  assert.deepEqual(priceGroups(points.map(({ x, y }) => ({ x: x * 60, y })), 76, 32), []);
});
