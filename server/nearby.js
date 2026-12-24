import { sql } from "#lookbook-db";
import { KITE_SPOTS } from "./kite-spots.js";
import { distanceLabel } from "../src/distances.js";
import { readCoordinates } from "../src/geo.js";

const CACHE_MS = 30 * 24 * 60 * 60 * 1000;
const PARTIAL_CACHE_MS = 10 * 60 * 1000;
const USER_AGENT = "GreeceHouseScout/1.0 (nearby lookup; https://github.com/Dataweigh-Dhussar/greek-villas)";
const OVERPASS_URLS = [
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter",
];
const SEARCH_RADII_M = [15000, 35000];
const inflight = new Map();

export function distanceKm(aLat, aLng, bLat, bLng) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const lat1 = toRad(aLat);
  const lat2 = toRad(bLat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function mapsUrl(name, lat, lng) {
  const query = name ? `${name} ${lat},${lng}` : `${lat},${lng}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function httpsUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function placeName(tags, fallback) {
  const name = (tags?.name || tags?.["name:en"] || tags?.["name:el"] || "").trim();
  return name || fallback;
}

function coordsOf(element) {
  const lat = element.lat ?? element.center?.lat;
  const lng = element.lon ?? element.center?.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function isTaverna(tags) {
  const name = `${tags?.name || ""} ${tags?.["name:en"] || ""} ${tags?.["name:el"] || ""}`.toLowerCase();
  const cuisine = String(tags?.cuisine || "").toLowerCase();
  return /taverna|taberna|ταβέρν|ταβερν/.test(name) || cuisine.includes("greek");
}

function nearestSpot(lat, lng, spots) {
  let best = null;
  for (const spot of spots) {
    const km = distanceKm(lat, lng, spot.lat, spot.lng);
    if (!best || km < best.distanceKm) {
      best = {
        name: spot.name,
        distanceKm: Number(km.toFixed(2)),
        distanceLabel: distanceLabel(km * 1000),
        url: httpsUrl(spot.url) || mapsUrl(spot.name, spot.lat, spot.lng),
        lat: spot.lat,
        lng: spot.lng,
        source: "catalog",
      };
    }
  }
  return best;
}

function nearestElement(lat, lng, elements, predicate) {
  let best = null;
  for (const element of elements) {
    const tags = element.tags || {};
    if (!predicate(tags, element)) continue;
    const point = coordsOf(element);
    if (!point) continue;
    const km = distanceKm(lat, lng, point.lat, point.lng);
    const named = Boolean((tags.name || tags["name:en"] || "").trim());
    if (
      !best ||
      km < best.distanceKm - 0.0001 ||
      (Math.abs(km - best.distanceKm) < 0.0001 && named && !best.named)
    ) {
      best = { element, tags, point, distanceKm: km, named };
    }
  }
  return best;
}

function serializePlace(match, fallbackName) {
  if (!match) return null;
  const name = placeName(match.tags, fallbackName);
  const website = httpsUrl(match.tags.website || match.tags["contact:website"] || match.tags.url);
  return {
    name,
    distanceKm: Number(match.distanceKm.toFixed(2)),
    distanceLabel: distanceLabel(match.distanceKm * 1000),
    url: website || mapsUrl(name, match.point.lat, match.point.lng),
    lat: match.point.lat,
    lng: match.point.lng,
    source: "openstreetmap",
  };
}

function overpassQuery(lat, lng, radiusM) {
  return `[out:json][timeout:20];
(
  nwr["amenity"="restaurant"](around:${radiusM},${lat},${lng});
  nwr["shop"="bakery"](around:${radiusM},${lat},${lng});
  nwr["shop"="pastry"](around:${radiusM},${lat},${lng});
  nwr["natural"="beach"](around:${radiusM},${lat},${lng});
);
out center tags;`;
}

async function fetchOverpass(query) {
  let lastError = null;
  for (const endpoint of OVERPASS_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
          accept: "application/json",
          "user-agent": USER_AGENT,
        },
        body: new URLSearchParams({ data: query }),
        signal: controller.signal,
      });
      if (!response.ok) {
        lastError = new Error(`overpass ${response.status}`);
        continue;
      }
      const data = await response.json();
      if (!Array.isArray(data?.elements)) {
        lastError = new Error("overpass returned no elements");
        continue;
      }
      return data.elements;
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error("overpass unavailable");
}

async function lookupOsmPlaces(lat, lng) {
  const found = { taverna: null, bakery: null, beach: null };
  let lastError = null;
  for (const radius of SEARCH_RADII_M) {
    try {
      const elements = await fetchOverpass(overpassQuery(lat, lng, radius));
      if (!found.taverna) {
        const taverna = nearestElement(lat, lng, elements, (tags) => tags.amenity === "restaurant" && isTaverna(tags));
        const restaurant = nearestElement(
          lat,
          lng,
          elements,
          (tags) => tags.amenity === "restaurant" && Boolean((tags.name || tags["name:en"] || "").trim()),
        );
        found.taverna = serializePlace(taverna || restaurant, "Taverna");
      }
      if (!found.bakery) {
        const bakery = nearestElement(
          lat,
          lng,
          elements,
          (tags) => tags.shop === "bakery" || tags.shop === "pastry",
        );
        found.bakery = serializePlace(bakery, "Bakery");
      }
      if (!found.beach) {
        const beach = nearestElement(lat, lng, elements, (tags) => tags.natural === "beach");
        found.beach = serializePlace(beach, "Beach");
      }
      if (found.taverna && found.bakery && found.beach) return found;
    } catch (error) {
      lastError = error;
    }
  }
  if (!found.taverna && !found.bakery && !found.beach && lastError) throw lastError;
  return found;
}

function samePin(row, lat, lng) {
  return Math.abs(Number(row.lat) - lat) < 0.00001 && Math.abs(Number(row.lng) - lng) < 0.00001;
}

function cacheFresh(row) {
  const fetched = new Date(row.fetched_at).getTime();
  const lifetime = row.payload?.status === "ok" ? CACHE_MS : PARTIAL_CACHE_MS;
  return Number.isFinite(fetched) && Date.now() - fetched < lifetime;
}

function completeNearby(nearby) {
  return Boolean(nearby?.kiteBeach && nearby?.taverna && nearby?.bakery && nearby?.beach);
}

function normalizeOverridePlace(value) {
  if (!value || typeof value !== "object") return null;
  const name = typeof value.name === "string" ? value.name.trim().slice(0, 120) : "";
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  const distanceKmValue = Number(value.distanceKm);
  const url = httpsUrl(value.url) || (Number.isFinite(lat) && Number.isFinite(lng) ? mapsUrl(name, lat, lng) : null);
  if (!name || !url) return null;
  const km = Number.isFinite(distanceKmValue) && distanceKmValue >= 0 ? distanceKmValue : null;
  return {
    name,
    distanceKm: km,
    distanceLabel: km == null ? null : distanceLabel(km * 1000),
    url,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    source: "override",
  };
}

export function normalizeNearbyOverride(value) {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const nearby = {
    kiteBeach: normalizeOverridePlace(value.kiteBeach || value.kite),
    taverna: normalizeOverridePlace(value.taverna),
    bakery: normalizeOverridePlace(value.bakery),
    beach: normalizeOverridePlace(value.beach),
  };
  if (!nearby.kiteBeach && !nearby.taverna && !nearby.bakery && !nearby.beach) return null;
  return nearby;
}

function mergeNearby(computed, override) {
  if (!override) return computed;
  return {
    kiteBeach: override.kiteBeach || computed.kiteBeach,
    taverna: override.taverna || computed.taverna,
    bakery: override.bakery || computed.bakery,
    beach: override.beach || computed.beach,
  };
}

async function readCache(slug, lat, lng) {
  const rows = await sql("select lat, lng, payload, fetched_at from nearby_cache where slug = $1", [slug]);
  const row = rows[0];
  if (!row || !samePin(row, lat, lng) || !cacheFresh(row)) return null;
  return row.payload;
}

async function writeCache(slug, lat, lng, payload) {
  await sql(
    `insert into nearby_cache (slug, lat, lng, payload, fetched_at)
     values ($1, $2, $3, $4::jsonb, now())
     on conflict (slug) do update set lat = excluded.lat, lng = excluded.lng, payload = excluded.payload, fetched_at = now()`,
    [slug, lat, lng, JSON.stringify(payload)],
  );
}

async function computeNearby(property) {
  const point = readCoordinates(property);
  if (!point) {
    return {
      status: "no-coordinates",
      approximate: Boolean(property?.map?.approximate),
      nearby: null,
      message: "This home has no map pin yet, so nearby distances cannot be measured.",
    };
  }
  const { lat, lng } = point;

  const override = property.nearbyOverride;
  if (completeNearby(override)) {
    return {
      status: "ok",
      approximate: Boolean(property.map?.approximate),
      nearby: override,
      message: property.map?.approximate
        ? "Straight-line distances from the approximate pin."
        : "Straight-line distances from the pin.",
    };
  }

  const kiteBeach = nearestSpot(lat, lng, KITE_SPOTS);
  let osm = { taverna: null, bakery: null, beach: null };
  let osmError = null;
  try {
    osm = await lookupOsmPlaces(lat, lng);
  } catch (error) {
    osmError = error;
  }

  const nearby = mergeNearby(
    {
      kiteBeach,
      taverna: osm.taverna,
      bakery: osm.bakery,
      beach: osm.beach,
    },
    override,
  );

  if (!nearby.taverna || !nearby.bakery || !nearby.beach) {
    return {
      status: osmError ? "unavailable" : "partial",
      approximate: Boolean(property.map?.approximate),
      nearby,
      message: osmError
        ? "Nearby tavernas, bakeries, and beaches could not be loaded right now."
        : "Some nearby places could not be found from this pin.",
    };
  }

  return {
    status: "ok",
    approximate: Boolean(property.map?.approximate),
    nearby,
    message: property.map?.approximate
      ? "Straight-line distances from the approximate pin."
      : "Straight-line distances from the pin.",
  };
}

// Refresh display labels on older cached results and stored listing overrides.
export async function getNearby(property, options) {
  const result = await loadNearby(property, options);
  for (const place of Object.values(result.nearby ?? {})) {
    if (Number.isFinite(place?.distanceKm)) place.distanceLabel = distanceLabel(place.distanceKm * 1000);
  }
  return result;
}

async function loadNearby(property, { refresh = false } = {}) {
  const slug = property?.slug;
  const point = readCoordinates(property);
  if (!slug || !point) {
    return computeNearby(property);
  }
  const { lat, lng } = point;

  if (!refresh && !completeNearby(property.nearbyOverride)) {
    const cached = await readCache(slug, lat, lng);
    if (cached?.nearby) {
      const approximate = Boolean(property.map?.approximate);
      const nearby = mergeNearby(cached.nearby, property.nearbyOverride);
      const status = completeNearby(nearby) ? "ok" : cached.status;
      return {
        ...cached,
        approximate,
        nearby,
        status,
        message: status !== "ok" ? cached.message : approximate
          ? "Straight-line distances from the approximate pin." : "Straight-line distances from the pin.",
      };
    }
  }

  const pending = inflight.get(slug);
  if (pending) return pending;

  const task = (async () => {
    const result = await computeNearby(property);
    if (result.nearby) {
      await writeCache(slug, lat, lng, result);
    }
    return result;
  })().finally(() => {
    inflight.delete(slug);
  });

  inflight.set(slug, task);
  return task;
}
