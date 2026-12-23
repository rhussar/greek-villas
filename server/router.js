import { timingSafeEqual, randomUUID } from "node:crypto";
import { requireIdentity } from "../cursor/identity.js";
import { sql } from "./db.js";
import { addListingRequest, fulfillListingRequest, listingRequestForIngest, LISTING_REQUEST_INSTRUCTIONS, pendingListingRequests } from "./listing-requests.js";
import { BOT_SETTINGS_INSTRUCTIONS, getBotSettings, saveBotSettings } from "./bot-settings.js";
import { getEurUsdRate } from "./exchange-rate.js";
import { priceLabel, specLine } from "./format.js";

const MAX_BODY_BYTES = 6_000_000;
const MAX_IMAGE_BYTES = 2_500_000;
const MAX_PHOTOS = 40;
const MAX_BLUEPRINTS = 12;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LOCAL_INGEST_TOKEN = "local-dev-ingest";
const SEARCH_INSTRUCTIONS = [BOT_SETTINGS_INSTRUCTIONS, LISTING_REQUEST_INSTRUCTIONS].join(" ");

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
}

function published() {
  return (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
}

function ingestToken() {
  const token = process.env.INGEST_API_TOKEN?.trim() ?? "";
  if (token) return token;
  return published() ? "" : LOCAL_INGEST_TOKEN;
}

function tokensMatch(provided, expected) {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function bearer(request) {
  const header = request.headers.get("authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function reactionStage(identity) {
  return identity.stage === "preview" ? "preview" : "production";
}

function safeHttpsUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function safeMediaSrc(value) {
  const src = String(value || "").trim();
  if (/^\/photos\/[a-z0-9-]+\/[A-Za-z0-9._-]+$/.test(src)) return src;
  if (/^\/api\/media\/[a-z0-9-]+$/.test(src)) return src;
  return safeHttpsUrl(src);
}

function asNumber(value, { min = 0, max = 1_000_000_000, integer = false } = {}) {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < min || number > max) return null;
  if (integer && !Number.isInteger(number)) return null;
  return number;
}

function asText(value, max = 4000) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > max) return null;
  return text;
}

function decodeImage(input) {
  if (typeof input !== "string") return null;
  const match = input.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/);
  const raw = match ? match[2] : input;
  const contentType = match ? match[1] : "image/jpeg";
  if (!/^[A-Za-z0-9+/=\s]+$/.test(raw) || raw.length > 4_000_000) return null;
  const bytes = Buffer.from(raw.replace(/\s+/g, ""), "base64");
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return null;
  return { contentType, bytes };
}

async function storeImage(image) {
  const id = randomUUID();
  await sql("insert into media (id, content_type, bytes) values ($1, $2, $3)", [
    id,
    image.contentType,
    image.bytes,
  ]);
  return `/api/media/${id}`;
}

async function normalizePhotos(items, limit) {
  if (!Array.isArray(items) || items.length === 0 || items.length > limit) {
    throw Object.assign(new Error("photos must be a non-empty array within the limit"), { status: 400 });
  }
  const photos = [];
  for (const item of items) {
    if (typeof item === "string") {
      const src = safeMediaSrc(item);
      if (src) {
        photos.push({ src, caption: "" });
        continue;
      }
      const image = decodeImage(item);
      if (!image) throw Object.assign(new Error("photo must be an https URL, local path, or image data"), { status: 400 });
      photos.push({ src: await storeImage(image), caption: "" });
      continue;
    }
    if (!item || typeof item !== "object") {
      throw Object.assign(new Error("invalid photo"), { status: 400 });
    }
    const caption = typeof item.caption === "string" ? item.caption.trim().slice(0, 80) : "";
    const metadata = { caption };
    if (typeof item.roomLabel === "string") metadata.roomLabel = item.roomLabel.trim().slice(0, 60) || null;
    else if (item.roomLabel === null) metadata.roomLabel = null;
    if (item.src) {
      const src = safeMediaSrc(item.src);
      if (!src) throw Object.assign(new Error("photo src must be an https URL or local path"), { status: 400 });
      const photo = { src, ...metadata };
      const width = asNumber(item.width, { min: 1, max: 10000, integer: true });
      const height = asNumber(item.height, { min: 1, max: 10000, integer: true });
      if (width) photo.width = width;
      if (height) photo.height = height;
      photos.push(photo);
      continue;
    }
    const image = decodeImage(item.data || item.base64 || "");
    if (!image) throw Object.assign(new Error("photo must include src or image data"), { status: 400 });
    photos.push({ src: await storeImage(image), ...metadata });
  }
  return photos;
}

async function normalizeBlueprints(items) {
  if (items == null) return [];
  if (!Array.isArray(items) || items.length > MAX_BLUEPRINTS) {
    throw Object.assign(new Error("blueprints must be an array within the limit"), { status: 400 });
  }
  if (items.length === 0) return [];
  return normalizePhotos(items, MAX_BLUEPRINTS);
}

function normalizeFacts(body) {
  const source = body.facts && typeof body.facts === "object" ? body.facts : body.criteria;
  const facts = {
    windSpot: "",
    villageWalk: "",
    airport: "",
    orientation: "",
    architecture: "",
    caveats: "",
    verifyWithBroker: "Floor plans, exact pin, and current asking price.",
  };
  if (source && typeof source === "object" && !Array.isArray(source)) {
    for (const key of Object.keys(facts)) {
      if (typeof source[key] === "string" && source[key].trim()) facts[key] = source[key].trim().slice(0, 800);
    }
  } else if (typeof source === "string" && source.trim()) {
    facts.caveats = source.trim().slice(0, 800);
  }
  if (!/floor plan/i.test(facts.verifyWithBroker)) {
    facts.verifyWithBroker = `${facts.verifyWithBroker.replace(/\.*$/, "")}, and floor plans.`;
  }
  return facts;
}

function normalizeResearchedBy(value, identity) {
  const requester = asText(identity.requestedBy?.name, 72);
  const callerName = identity.kind === "key" ? asText(identity.name, 80) : null;
  const fallback = {
    name: requester ? `${requester}’s bot` : callerName || "Unknown bot",
    icon: "initials",
    accent: "#3d7f90",
  };
  if (!value || typeof value !== "object") return fallback;
  const name = asText(value.name, 80) || fallback.name;
  const icon = asText(value.icon, 40) || fallback.icon;
  const accent = typeof value.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(value.accent) ? value.accent : fallback.accent;
  return { name, icon, accent };
}

function normalizeAgentContact(value) {
  if (!value || typeof value !== "object") return null;
  const contact = {};
  for (const [key, max] of [["name", 120], ["role", 120], ["reference", 80]]) {
    const text = asText(value[key], max);
    if (text) contact[key] = text;
  }
  const phone = asText(value.phone, 40);
  if (phone && /^\+?[\d().\s-]{5,39}$/.test(phone) && /\d{5}/.test(phone.replace(/\D/g, ""))) {
    contact.phone = phone;
  }
  const email = asText(value.email, 160);
  if (email && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) contact.email = email;
  const contactUrl = safeHttpsUrl(value.contactUrl);
  if (contactUrl) contact.contactUrl = contactUrl;
  return Object.keys(contact).length ? contact : null;
}

function normalizeMap(body) {
  const map = body.map && typeof body.map === "object" ? body.map : body;
  const lat = asNumber(map.lat ?? body.lat, { min: -90, max: 90 });
  const lng = asNumber(map.lng ?? body.lng, { min: -180, max: 180 });
  if (lat == null || lng == null) {
    throw Object.assign(new Error("map coordinates are required"), { status: 400 });
  }
  const island = asText(map.island || body.island, 40)?.toLowerCase();
  if (!island) throw Object.assign(new Error("island is required"), { status: 400 });
  const approximate = Boolean(map.approximate ?? body.approximate ?? true);
  return {
    island,
    lat,
    lng,
    approximate,
    approxLabel: approximate ? asText(map.approxLabel, 120) || "Approximate area — pin pending broker" : null,
    approxRadiusM: approximate ? asNumber(map.approxRadiusM, { min: 50, max: 5000 }) || 900 : null,
    pinType: asText(map.pinType || body.pinType, 40) || "property",
  };
}

async function readBody(request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    throw Object.assign(new Error("request body is too large"), { status: 413 });
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error("body must be JSON"), { status: 400 });
  }
}

async function listLandmarks() {
  const rows = await sql("select island, places from landmarks");
  const landmarks = {};
  for (const row of rows) landmarks[row.island] = row.places;
  return landmarks;
}

async function reactionMap(stage) {
  const rows = await sql("select slug, reaction, updated_at from reactions where stage = $1", [stage]);
  const map = new Map();
  for (const row of rows) map.set(row.slug, row);
  return map;
}

function withReaction(payload, reactionRow) {
  const reaction = reactionRow?.reaction ?? null;
  return {
    ...payload,
    reaction,
    likes: reaction === "like" ? 1 : 0,
    dislikes: reaction === "dislike" ? 1 : 0,
  };
}

async function getProperties(stage) {
  const rows = await sql("select payload from properties order by sort_order nulls last, created_at asc, slug asc");
  const reactions = await reactionMap(stage);
  return rows.map((row) => withReaction(row.payload, reactions.get(row.payload.slug)));
}

async function getProperty(slug, stage) {
  const rows = await sql("select payload from properties where slug = $1", [slug]);
  if (!rows[0]) return null;
  const reactions = await sql("select reaction, updated_at from reactions where slug = $1 and stage = $2", [slug, stage]);
  return withReaction(rows[0].payload, reactions[0]);
}

async function upsertProperty(body, identity, stage) {
  const title = asText(body.title, 160);
  const slug = asText(body.slug, 80);
  const island = asText(body.island, 40);
  const area = asText(body.area, 80);
  const agency = asText(body.agency, 120);
  const listingUrl = safeHttpsUrl(body.listingUrl);
  const overview = asText(body.overview, 4000);
  const priceEur = asNumber(body.priceEur, { min: 1, max: 100_000_000 });
  const bedrooms = asNumber(body.bedrooms, { min: 0, max: 30 });
  const bathrooms = asNumber(body.bathrooms, { min: 0, max: 30 });
  const interiorSqm = asNumber(body.interiorSqm, { min: 1, max: 20000 });
  const plotSqm = asNumber(body.plotSqm, { min: 1, max: 1_000_000 });
  if (!title || !slug || !SLUG_RE.test(slug) || !island || !area || !agency || !listingUrl || !overview) {
    throw Object.assign(new Error("title, slug, island, area, agency, listingUrl, and overview are required"), { status: 400 });
  }
  if ([priceEur, bedrooms, bathrooms, interiorSqm, plotSqm].some((value) => value == null)) {
    throw Object.assign(new Error("priceEur, bedrooms, bathrooms, interiorSqm, and plotSqm are required"), { status: 400 });
  }

  const listingRequest = await listingRequestForIngest(stage, body.listingRequestId, listingUrl);
  if (listingRequest?.property_slug) {
    const [saved] = await sql("select payload from properties where slug = $1", [listingRequest.property_slug]);
    if (saved) return saved.payload;
  }

  const photos = await normalizePhotos(body.photos, MAX_PHOTOS);
  const blueprints = await normalizeBlueprints(body.blueprints);
  const map = normalizeMap(body);
  const existing = await sql("select payload from properties where slug = $1", [slug]);
  const previous = existing[0]?.payload || {};
  const previousRooms = new Map((previous.photos || [])
    .filter(photo => Object.hasOwn(photo, "roomLabel"))
    .map(photo => [photo.src, photo.roomLabel]));
  for (const photo of photos) {
    if (!Object.hasOwn(photo, "roomLabel") && previousRooms.has(photo.src)) {
      photo.roomLabel = previousRooms.get(photo.src);
    }
  }
  const heroIndex = asNumber(body.heroIndex, { min: 0, max: photos.length - 1, integer: true }) ?? previous.heroIndex ?? 0;
  const viewPhotoIndex =
    body.viewPhotoIndex == null
      ? previous.viewPhotoIndex ?? null
      : asNumber(body.viewPhotoIndex, { min: 0, max: photos.length - 1, integer: true });

  const property = {
    slug,
    title,
    island,
    area,
    locationLine: `${island} · ${area}`,
    priceEur,
    priceLabel: priceLabel(priceEur),
    bedrooms,
    bathrooms,
    interiorSqm,
    plotSqm,
    pool: typeof body.pool === "string" ? body.pool.trim().slice(0, 80) : previous.pool || "",
    timeline: typeof body.timeline === "string" ? body.timeline.trim().slice(0, 80) : previous.timeline || "",
    specLine: specLine({ bedrooms, bathrooms, interiorSqm, plotSqm }),
    listingUrl,
    note: typeof body.note === "string" ? body.note.trim().slice(0, 240) || null : previous.note ?? null,
    heroIndex: Math.min(heroIndex, photos.length - 1),
    viewPhotoIndex,
    viewNote: typeof body.viewNote === "string" ? body.viewNote.trim().slice(0, 240) : previous.viewNote || "",
    facts: normalizeFacts(body),
    map,
    photos,
    blueprints,
    agency,
    agencyShort: asText(body.agencyShort, 80) || agency,
    agentContact: normalizeAgentContact(body.agentContact ?? (previous.listingUrl === listingUrl ? previous.agentContact : null)),
    overview,
    researchedBy: normalizeResearchedBy(body.researchedBy ?? previous.researchedBy, identity),
  };

  const orderRows = await sql("select coalesce(max(sort_order), 0) as max_order from properties");
  const sortOrder = existing[0] ? null : Number(orderRows[0]?.max_order || 0) + 1;
  if (listingRequest) {
    const result = await fulfillListingRequest(listingRequest, property, sortOrder);
    if (!result.saved) return result.property;
  } else {
    await sql(
      `insert into properties (slug, payload, sort_order, updated_at)
       values ($1, $2::jsonb, $3, now())
       on conflict (slug) do update set payload = excluded.payload, updated_at = now()`,
      [slug, JSON.stringify(property), sortOrder],
    );
  }

  if (Array.isArray(body.landmarks)) {
    const places = body.landmarks.slice(0, 20).map((place) => ({
      name: asText(place?.name, 80) || "Landmark",
      shortName: asText(place?.shortName, 40) || asText(place?.name, 40) || "Landmark",
      lat: asNumber(place?.lat, { min: -90, max: 90 }),
      lng: asNumber(place?.lng, { min: -180, max: 180 }),
      labelDir: ["left", "right", "top", "bottom"].includes(place?.labelDir) ? place.labelDir : "right",
      kind: ["wind", "village", "airport"].includes(place?.kind) ? place.kind : "village",
    })).filter((place) => place.lat != null && place.lng != null);
    await sql(
      `insert into landmarks (island, places) values ($1, $2::jsonb)
       on conflict (island) do update set places = excluded.places`,
      [map.island, JSON.stringify(places)],
    );
  }

  return property;
}

async function setReaction(slug, stage, reaction) {
  const exists = await sql("select slug from properties where slug = $1", [slug]);
  if (!exists[0]) throw Object.assign(new Error("property not found"), { status: 404 });
  if (reaction == null) {
    await sql("delete from reactions where slug = $1 and stage = $2", [slug, stage]);
    return null;
  }
  if (reaction !== "like" && reaction !== "dislike") {
    throw Object.assign(new Error("reaction must be like, dislike, or null"), { status: 400 });
  }
  await sql(
    `insert into reactions (slug, stage, reaction, updated_at)
     values ($1, $2, $3, now())
     on conflict (slug, stage) do update set reaction = excluded.reaction, updated_at = now()`,
    [slug, stage, reaction],
  );
  return reaction;
}

function integrationPayload(request, botSettings) {
  const url = new URL(request.url);
  return {
    name: "Greece House Scout",
    post: `${url.origin}/api/properties`,
    auth: "Authorization: Bearer <INGEST_API_TOKEN>",
    ingestConfigured: Boolean(ingestToken()),
    botSettings,
    searchInstructions: SEARCH_INSTRUCTIONS,
    listingRequestInstructions: LISTING_REQUEST_INSTRUCTIONS,
    note: "This lookbook is private. A caller also needs Grok Bot sign-in or an API key that can open the app. Use the ingest token from App Secrets for property submissions.",
    workflow: [
      "GET /api/integration to learn the current contract.",
      "GET /api/bot-settings, GET /api/feedback and GET /api/properties before each search. Apply the current brief, and prioritize pendingListings.",
      "POST /api/properties with verified property information and actual photographs. Include listingRequestId for a requested home.",
      "GET the returned property URL or GET /api/properties/:slug to confirm the saved property.",
    ],
    endpoints: {
      list: "GET /api/properties",
      property: "GET /api/properties/:slug",
      upsert: "POST /api/properties",
      reaction: "POST /api/properties/:slug/reaction",
      feedback: "GET /api/feedback",
      listingRequests: "GET /api/listing-requests",
      botSettings: "GET /api/bot-settings",
    },
    schema: {
      title: "string",
      slug: "lowercase-hyphenated",
      island: "string",
      area: "string",
      priceEur: "number",
      bedrooms: "number",
      bathrooms: "number",
      interiorSqm: "number",
      plotSqm: "number",
      pool: "string optional",
      timeline: "string optional",
      agency: "string",
      listingUrl: "https URL",
      listingRequestId: "optional id from pendingListings",
      agentContact: { name: "optional string", role: "optional string", phone: "optional international phone", email: "optional email", contactUrl: "optional https URL", reference: "optional listing reference" },
      overview: "string",
      criteria: "object of key facts, or facts",
      map: { lat: "number", lng: "number", approximate: "boolean", island: "string" },
      photos: "array of https URLs, local paths, or { src | data, caption, roomLabel? }; use roomLabel (e.g. Bedroom #2, master bedroom, guest bathroom) only when confidently identified, repeat it for photos of the same room, and use null to clear it",
      blueprints: "optional array of floor-plan images",
      researchedBy: { name: "string", icon: "optional: ronan | compass | arch | initials", accent: "#RRGGBB" },
      landmarks: "optional array for the island map",
    },
  };
}

export async function handleApi(request) {
  try {
    const identity = await requireIdentity(request);
    if (identity instanceof Response) return identity;

    const url = new URL(request.url);
    const parts = url.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
    if (parts[0] !== "api") return json({ error: "not found" }, 404);
    const stage = reactionStage(identity);

    if (request.method === "GET" && parts[1] === "exchange-rate" && parts.length === 2) {
      return json(await getEurUsdRate());
    }

    if (parts[1] === "bot-settings" && parts.length === 2) {
      if (request.method === "GET") {
        return json({ botSettings: await getBotSettings(stage), searchInstructions: SEARCH_INSTRUCTIONS, integrationUrl: `${url.origin}/api/integration` });
      }
      if (request.method === "POST") {
        if (identity.kind !== "person") return json({ error: "Sign in as a family member to edit bot settings." }, 403);
        return json({ botSettings: await saveBotSettings(stage, await readBody(request)) });
      }
    }

    if (parts[1] === "listing-requests" && parts.length === 2) {
      if (request.method === "GET") {
        return json({ pendingListings: await pendingListingRequests(stage), listingRequestInstructions: LISTING_REQUEST_INSTRUCTIONS });
      }
      if (request.method === "POST") {
        if (identity.kind !== "person") return json({ error: "Sign in as a family member to request a listing." }, 403);
        const body = await readBody(request);
        const result = await addListingRequest(stage, body?.url);
        return json({ ...result, pendingListings: await pendingListingRequests(stage) }, result.status === "queued" ? 201 : 200);
      }
    }

    if (request.method === "GET" && parts[1] === "properties" && parts.length === 2) {
      return json({
        title: "Greece House Scout",
        botSettings: await getBotSettings(stage),
        searchInstructions: SEARCH_INSTRUCTIONS,
        pendingListings: await pendingListingRequests(stage),
        listingRequestInstructions: LISTING_REQUEST_INSTRUCTIONS,
        properties: await getProperties(stage),
        landmarks: await listLandmarks(),
      });
    }

    if (request.method === "GET" && parts[1] === "properties" && parts.length === 3) {
      const property = await getProperty(decodeURIComponent(parts[2]), stage);
      if (!property) return json({ error: "not found" }, 404);
      return json({ property, landmarks: await listLandmarks() });
    }

    if (request.method === "POST" && parts[1] === "properties" && parts.length === 2) {
      const expected = ingestToken();
      if (!expected) return json({ error: "ingest is not configured" }, 503);
      if (!tokensMatch(bearer(request), expected)) return json({ error: "unauthorized" }, 401);
      const property = await upsertProperty(await readBody(request), identity, stage);
      return json({
        ok: true,
        slug: property.slug,
        url: `/property/${property.slug}`,
        property: withReaction(property, null),
      });
    }

    if (request.method === "POST" && parts[1] === "properties" && parts[3] === "reaction" && parts.length === 4) {
      const body = await readBody(request);
      const reaction = body.reaction === undefined ? undefined : body.reaction;
      if (reaction !== "like" && reaction !== "dislike" && reaction !== null) {
        return json({ error: "reaction must be like, dislike, or null" }, 400);
      }
      const slug = decodeURIComponent(parts[2]);
      const saved = await setReaction(slug, stage, reaction);
      return json({ slug, reaction: saved, likes: saved === "like" ? 1 : 0, dislikes: saved === "dislike" ? 1 : 0 });
    }

    if (request.method === "GET" && parts[1] === "feedback" && parts.length === 2) {
      const properties = await getProperties(stage);
      return json({
        botSettings: await getBotSettings(stage),
        searchInstructions: SEARCH_INSTRUCTIONS,
        pendingListings: await pendingListingRequests(stage),
        listingRequestInstructions: LISTING_REQUEST_INSTRUCTIONS,
        feedback: properties.map((property) => ({
          slug: property.slug,
          title: property.title,
          reaction: property.reaction,
          likes: property.likes,
          dislikes: property.dislikes,
          researchedBy: property.researchedBy,
        })),
      });
    }

    if (request.method === "GET" && parts[1] === "integration" && parts.length === 2) {
      return json(integrationPayload(request, await getBotSettings(stage)));
    }

    if (request.method === "GET" && parts[1] === "media" && parts.length === 3) {
      const id = decodeURIComponent(parts[2]);
      if (!/^[a-z0-9-]+$/.test(id)) return json({ error: "not found" }, 404);
      const rows = await sql("select content_type, bytes from media where id = $1", [id]);
      if (!rows[0]) return json({ error: "not found" }, 404);
      return new Response(rows[0].bytes, {
        headers: {
          "content-type": rows[0].content_type,
          "cache-control": "private, max-age=3600",
        },
      });
    }

    return json({ error: "not found" }, 404);
  } catch (error) {
    const status = error.status || 500;
    const message = status === 500 ? "server error" : error.message;
    return json({ error: message }, status);
  }
}
