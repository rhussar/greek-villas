import { setTimeout as delay } from "node:timers/promises";
import { readCoordinates } from "../src/geo.js";
import { sql } from "#lookbook-db";
import { getNearby } from "./nearby.js";

const places = new Set(["kiteBeach", "taverna", "bakery", "beach"]);
const profiles = { walking: "foot", driving: "car" };
const inflight = new Map();
const unavailable = { status: "unavailable" };

async function reserveProviderSlot() {
  // FOSSGIS allows one request per second. Share the limit across app instances.
  const [slot] = await sql(`
    insert into nearby_route_rate (singleton, available_at)
    values (true, clock_timestamp() + interval '1100 milliseconds')
    on conflict (singleton) do update
    set available_at = greatest(nearby_route_rate.available_at, clock_timestamp()) + interval '1100 milliseconds'
    where nearby_route_rate.available_at <= clock_timestamp() + interval '4 seconds'
    returning greatest(0, extract(epoch from available_at - interval '1100 milliseconds' - clock_timestamp()) * 1000)::integer as wait_ms
  `);
  if (!slot) return false;
  if (slot.wait_ms) await delay(slot.wait_ms);
  return true;
}

async function computeRoute(profile, origin, destination) {
  if (!await reserveProviderSlot()) return unavailable;
  const points = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;
  // The hosted graph is selected by the routed-foot or routed-car service.
  const url = `https://routing.openstreetmap.de/routed-${profile}/route/v1/driving/${points}?geometries=geojson&overview=simplified&steps=false&radiuses=400;400`;
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json", "user-agent": "GreeceHouseScout/1.0 (property map directions)" },
      signal: AbortSignal.timeout(6500),
    });
    const result = await response.json();
    if (result.code === "NoRoute" || result.code === "NoSegment") return { status: "no-route" };
    const route = result.routes?.[0];
    const coordinates = route?.geometry?.coordinates;
    if (!response.ok || result.code !== "Ok" || !Number.isFinite(route?.distance) || route.distance < 0 ||
        route.geometry?.type !== "LineString" || !Array.isArray(coordinates) || coordinates.length < 2 ||
        !coordinates.every(point => Array.isArray(point) && readCoordinates({ map: { lng: point[0], lat: point[1] } }))) {
      return unavailable;
    }
    return {
      status: "ok",
      distanceMeters: route.distance,
      coordinates,
      accessOffsetMeters: Math.max(0, ...((result.waypoints ?? []).map(point => point.distance).filter(Number.isFinite))),
    };
  } catch {
    return unavailable;
  }
}

async function cachedRoute(slug, place, mode, origin, destination) {
  const params = [slug, place, mode, origin.lat, origin.lng, destination.lat, destination.lng];
  const key = params.join("|");
  if (inflight.has(key)) return inflight.get(key);
  const task = (async () => {
    const [row] = await sql(`
      select payload, fetched_at > now() - interval '7 days' as fresh from nearby_route_cache
      where slug = $1 and place = $2 and mode = $3
        and origin_lat = $4 and origin_lng = $5 and destination_lat = $6 and destination_lng = $7
    `, params);
    if (row?.fresh) return row.payload;

    const route = await computeRoute(profiles[mode], origin, destination);
    if (route.status === "unavailable") return row?.payload.status === "ok" ? row.payload : route;
    await sql(`
      insert into nearby_route_cache (slug, place, mode, origin_lat, origin_lng, destination_lat, destination_lng, payload)
      values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
      on conflict (slug, place, mode) do update set
        origin_lat = excluded.origin_lat, origin_lng = excluded.origin_lng,
        destination_lat = excluded.destination_lat, destination_lng = excluded.destination_lng,
        payload = excluded.payload, fetched_at = now()
    `, [...params, JSON.stringify(route)]);
    return route;
  })().finally(() => inflight.delete(key));
  inflight.set(key, task);
  return task;
}

async function routeDestination(property, place) {
  if (places.has(place)) {
    const { nearby } = await getNearby(property);
    return readCoordinates({ map: nearby?.[place] });
  }
  const landmark = /^landmark-(0|[1-9]\d*)$/.exec(place);
  if (!landmark) return null;
  const [row] = await sql("select places from landmarks where island = $1", [property.map.island]);
  return readCoordinates({ map: row?.places?.[Number(landmark[1])] });
}

export async function getNearbyRoutes(property, place) {
  const origin = readCoordinates(property);
  if (!origin) return null;
  const destination = await routeDestination(property, place);
  if (!destination) return null;
  const [walking, driving] = await Promise.all([
    cachedRoute(property.slug, place, "walking", origin, destination),
    cachedRoute(property.slug, place, "driving", origin, destination),
  ]);
  return { destination, walking, driving };
}
