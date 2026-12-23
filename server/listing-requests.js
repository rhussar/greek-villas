import { randomUUID } from "node:crypto";
import { sql } from "./db.js";

export const LISTING_REQUEST_INSTRUCTIONS = "Before searching for new homes, research the pendingListings returned by GET /api/feedback. Open each submitted listing URL and gather the normal property details, photographs, location and agent contact. Submit the result to POST /api/properties with listingRequestId set to the request's id. Keep the original listing URL unless it redirects to the canonical listing. Leave requests pending when the necessary details cannot be verified.";

export function listingKey(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    url.hash = "";
    url.hostname = url.hostname.replace(/^www\./i, "");
    url.pathname = url.pathname.replace(/\/+$/, "");
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|gclid$|fbclid$)/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return url.href;
  } catch {
    return null;
  }
}

function publicRequest(row) {
  return { id: row.id, url: row.listing_url, submittedAt: row.created_at };
}

async function propertyListings() {
  return sql("select slug, payload->>'listingUrl' as url from properties");
}

export async function pendingListingRequests(stage) {
  const existing = new Set((await propertyListings()).map(row => listingKey(row.url)));
  const rows = await sql(
    "select id, listing_url, listing_key, created_at from listing_requests where stage = $1 and property_slug is null order by created_at, id",
    [stage],
  );
  return rows.filter(row => !existing.has(row.listing_key)).map(publicRequest);
}

export async function addListingRequest(stage, value) {
  let url;
  try {
    if (typeof value !== "string" || value.length > 2000) throw new Error();
    url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password) throw new Error();
  } catch {
    throw Object.assign(new Error("Paste a valid HTTPS listing link."), { status: 400 });
  }
  url.hash = "";
  const key = listingKey(url.href);
  const existing = (await propertyListings()).find(row => listingKey(row.url) === key);
  if (existing) return { status: "already_added", slug: existing.slug };

  const [created] = await sql(
    `insert into listing_requests (id, stage, listing_url, listing_key)
     values ($1, $2, $3, $4)
     on conflict (stage, listing_key) do nothing returning id, listing_url, created_at`,
    [randomUUID(), stage, url.href, key],
  );
  if (created) return { status: "queued", request: publicRequest(created) };
  const [request] = await sql("select * from listing_requests where stage = $1 and listing_key = $2", [stage, key]);
  if (request.property_slug) return { status: "already_added", slug: request.property_slug };
  return { status: "already_queued", request: publicRequest(request) };
}

export async function listingRequestForIngest(stage, id, url) {
  if (id != null && (typeof id !== "string" || !id || id.length > 80)) {
    throw Object.assign(new Error("Invalid listing request ID."), { status: 400 });
  }
  const [request] = id == null
    ? await sql("select * from listing_requests where stage = $1 and listing_key = $2 and property_slug is null", [stage, listingKey(url)])
    : await sql("select * from listing_requests where stage = $1 and id = $2", [stage, id]);
  if (id != null && !request) throw Object.assign(new Error("Listing request not found."), { status: 404 });
  if (!request || request.property_slug) return request;

  const existing = (await propertyListings()).find(row => listingKey(row.url) === request.listing_key || listingKey(row.url) === listingKey(url));
  if (!existing) return request;
  const [completed] = await sql(
    "update listing_requests set property_slug = $2 where id = $1 and property_slug is null returning *",
    [request.id, existing.slug],
  );
  if (completed) return completed;
  const [current] = await sql("select * from listing_requests where id = $1", [request.id]);
  return current;
}

// Commit the property and its request together so two scouts cannot fulfill one request twice.
export async function fulfillListingRequest(request, property, sortOrder) {
  const [completed] = await sql(
    `with locked as (
       select id from listing_requests where id = $4 and property_slug is null for update
     ), saved as (
       insert into properties (slug, payload, sort_order, updated_at)
       select $1, $2::jsonb, $3, now() from locked
       on conflict (slug) do update set payload = excluded.payload, updated_at = now()
       returning slug
     )
     update listing_requests set property_slug = saved.slug from saved
     where listing_requests.id = $4 returning property_slug`,
    [property.slug, JSON.stringify(property), sortOrder, request.id],
  );
  if (completed) return { property, saved: true };
  const [existing] = await sql(
    "select p.payload from listing_requests r join properties p on p.slug = r.property_slug where r.id = $1",
    [request.id],
  );
  if (!existing) throw Object.assign(new Error("Listing request is no longer available."), { status: 409 });
  return { property: existing.payload, saved: false };
}
