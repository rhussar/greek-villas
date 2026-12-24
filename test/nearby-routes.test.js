import { test } from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "production";
for (const key of ["DATABASE_URL", "CURSOR_APP_ID", "VERCEL"]) delete process.env[key];
const { handleApi } = await import("../server/router.js");
const { sql } = await import("../server/db.js");

test("nearby routes use separate walking and driving graphs and cache each destination", async (t) => {
  t.after(async () => (await globalThis.dbLocal)?.close());
  const slug = "kamari";
  const [{ payload: property }] = await sql("select payload from properties where slug = $1", [slug]);
  const { lat, lng } = property.map;
  const bakery = { name: "Bakery", lat: lat - 0.01, lng };
  const moved = { ...bakery, lat: bakery.lat + 0.005 };
  async function setBakery(destination) {
    const overrides = { bakery: destination, beach: bakery, taverna: bakery, kiteBeach: bakery };
    await sql("update properties set payload = jsonb_set(payload, '{nearbyOverride}', $2::jsonb) where slug = $1", [slug, JSON.stringify(overrides)]);
  }
  await setBakery(bakery);

  const requests = [];
  let providerOffline = false;
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://routing.openstreetmap.de");
    assert.equal(url.searchParams.get("geometries"), "geojson");
    const walking = url.pathname.startsWith("/routed-foot/");
    assert.ok(walking || url.pathname.startsWith("/routed-car/"));
    requests.push(url.pathname);
    if (providerOffline) return new Response(null, { status: 503 });
    const destination = url.pathname.split(";").at(-1).split(",").map(Number);
    if (destination[1] === moved.lat && !walking) return Response.json({ code: "NoRoute" }, { status: 400 });
    const coordinates = [[lng, lat], [lng + (walking ? 0.002 : 0.004), lat - 0.005], destination];
    return Response.json({
      code: "Ok",
      routes: [{ distance: walking ? 1450 : 1900, geometry: { type: "LineString", coordinates } }],
      waypoints: [{ distance: 63 }, { distance: 10 }],
    });
  });

  const nearbyUrl = `http://localhost/api/properties?slug=${slug}&nearby=1`;
  const nearbyResponse = await handleApi(new Request(nearbyUrl));
  assert.equal(nearbyResponse.status, 200);
  assert.deepEqual((await nearbyResponse.json()).nearby.bakery, bakery);
  const request = (place) => handleApi(new Request(`${nearbyUrl}&place=${place}`));
  const response = await request("bakery");
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.destination, { lat: bakery.lat, lng: bakery.lng });
  assert.equal(result.walking.distanceMeters, 1450);
  assert.equal(result.driving.distanceMeters, 1900);
  assert.equal(result.walking.accessOffsetMeters, 63);
  assert.notDeepEqual(result.walking.coordinates, result.driving.coordinates);
  assert.equal(requests.length, 2);
  assert.deepEqual(await (await request("bakery")).json(), result);
  const legacyResponse = await handleApi(new Request(`http://localhost/api/properties/${slug}/nearby/bakery/routes`));
  assert.deepEqual(await legacyResponse.json(), result);
  assert.equal((await request("other")).status, 404);
  assert.equal(requests.length, 2);

  await setBakery(moved);
  const updated = await (await request("bakery")).json();
  assert.deepEqual(updated.destination, { lat: moved.lat, lng: moved.lng });
  assert.deepEqual(updated.driving, { status: "no-route" });
  assert.equal(updated.walking.status, "ok");
  assert.deepEqual(updated.walking.coordinates.at(-1), [moved.lng, moved.lat]);
  assert.equal(requests.length, 4);

  const [{ places }] = await sql("select places from landmarks where island = $1", [property.map.island]);
  const index = places.findIndex(place => place.kind === "airport");
  assert.ok(index >= 0);
  const airport = places[index];
  const airportResponse = await request(`landmark-${index}`);
  assert.equal(airportResponse.status, 200);
  const airportRoutes = await airportResponse.json();
  assert.deepEqual(airportRoutes.destination, { lat: airport.lat, lng: airport.lng });
  assert.equal(airportRoutes.walking.status, "ok");
  assert.equal(airportRoutes.driving.status, "ok");
  assert.equal((await request(`landmark-${places.length}`)).status, 404);
  assert.equal(requests.length, 6);

  await sql("update nearby_route_cache set fetched_at = now() - interval '8 days' where slug = $1", [slug]);
  providerOffline = true;
  assert.deepEqual(await (await request(`landmark-${index}`)).json(), airportRoutes);
  const uncached = await (await request("beach")).json();
  assert.equal(uncached.walking.status, "unavailable");
  assert.equal(uncached.driving.status, "unavailable");
  const [cached] = await sql("select count(*)::integer as count from nearby_route_cache where slug = $1 and place = 'beach'", [slug]);
  assert.equal(cached.count, 0);
});
