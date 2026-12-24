import { test } from "node:test";
import assert from "node:assert/strict";
import { distanceLabel, distanceText } from "../src/distances.js";
import { getNearby } from "../server/nearby.js";

test("walking and driving distances display miles, including short routes", () => {
  assert.equal(distanceLabel(1609.344), "1.0 mi");
  assert.equal(distanceLabel(805), "0.5 mi");
  assert.equal(distanceLabel(3540), "2.2 mi");
  assert.equal(distanceLabel(5000), "3.1 mi");
  assert.equal(distanceLabel(200), "0.1 mi");
  assert.equal(distanceLabel(8), "0.0 mi");
  assert.equal(distanceLabel(0), "0.0 mi");
  assert.equal(distanceLabel(null), null);
});

test("listing distances convert without changing area, speed, time or prices", () => {
  assert.equal(distanceText("Orkos is 0.2 km away. Airport 7 km, 10–15 minutes."), "Orkos is 0.12 mi away. Airport 4.3 mi, 10–15 minutes.");
  assert.equal(distanceText("2–3 km, 1,4km or 13 kilometres"), "1.2–1.9 mi, 0.87 mi or 8.1 mi");
  const other = "285 m², 2 km², 5 km/h, €2.35M, 35 minutes";
  assert.equal(distanceText(other), other);
});

test("nearby labels update for existing saved distances without changing numeric units", async () => {
  const place = { name: "Beach", distanceKm: 3.2, distanceLabel: "3.2 km" };
  const result = await getNearby({
    map: { lat: 37, lng: 25 },
    nearbyOverride: { beach: place, bakery: place, taverna: place, kiteBeach: place },
  });
  assert.equal(result.nearby.beach.distanceLabel, "2.0 mi");
  assert.equal(result.nearby.beach.distanceKm, 3.2);
});
