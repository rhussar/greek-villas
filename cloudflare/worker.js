import { DurableObject } from "cloudflare:workers";
import { viewerAccess } from "../server/access.js";
import { handleApi } from "../server/router.js";
import { listingKey } from "../server/listing-requests.js";
import { coverSlug, propertyPageSlug, propertyPreview, renderCover, renderPropertyPage } from "../server/property-page.js";
import { readLimitedText } from "../server/request-body.js";
import { withDatabase } from "./database.js";
import { ENTRY_ASSETS, familyEntry, isFamilyPage, ownerSignInUrl, signInDestination } from "./family-entry.js";
import { validSecret } from "./platform.js";
import { schema } from "./schema.js";

const MAX_IMAGE_BYTES = 1_850_000;
const stage = "production";

async function sendFamilyAccessRequest(env, { name, phone, path }) {
  const site = "https://greek-villas.ronanhussar.workers.dev";
  const text = [
    "Someone requested access to Greek Villas.",
    `Name: ${name}`,
    `Phone: ${phone}`,
    path && `Shared house: ${site}${path}`,
    path ? "Open the shared house above and choose Family profiles → Invite family. The link will open this house."
      : "Open Family profiles → Invite family.",
    "Choose their existing profile if they’re returning. Copy the link and text it to this number.",
    site,
  ].filter(Boolean).join("\n\n");
  await env.EMAIL.send({
    from: { email: "access@greek-villas.ronanhussar.com", name: "Greek Villas" },
    to: env.GREEK_VILLAS_ACCESS_EMAIL,
    subject: "Greek Villas access request",
    text,
  });
}

function secured(upstream) {
  const response = new Response(upstream.body, upstream);
  const headers = response.headers;
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "SAMEORIGIN");
  headers.set("x-robots-tag", "noindex");
  headers.set("strict-transport-security", "max-age=31536000");
  if (!headers.has("referrer-policy")) headers.set("referrer-policy", "no-referrer");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  if (!headers.has("cache-control")) headers.set("cache-control", "private, no-store");
  if (!headers.has("content-security-policy")) {
    headers.set("content-security-policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  }
  return response;
}

async function canBrowse(request) {
  const access = await viewerAccess(request);
  return access.family || access.scout;
}

function ownerForm(destination, message = "", status = 200) {
  return new Response(`<!doctype html>
    <html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <title>Family owner sign-in</title>
    <main><h1>Family owner sign-in</h1>
    <p>${message}</p>
    <form method="post" action="${ownerSignInUrl(destination)}"><label>Owner key <input name="key" type="password" autocomplete="off" required></label>
    <button type="submit">Sign in</button></form><p><a href="${destination}">Back to Greek Villas</a></p></main></html>`,
  { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "same-origin",
    "content-security-policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'" } });
}

async function ownerSession(request, url, ownerToken) {
  const destination = signInDestination(url.searchParams.get("return_to"));
  if (request.method === "GET") return ownerForm(destination);
  if (request.method !== "POST" || request.headers.get("origin") !== url.origin ||
      !request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
    return ownerForm(destination, "Reload the page and try again.", 403);
  }
  let body;
  try {
    body = await readLimitedText(request, 4096);
  } catch (error) {
    if (error.status === 413) return ownerForm(destination, "The owner key is too long.", 413);
    throw error;
  }
  const key = new URLSearchParams(body).get("key")?.trim();
  if (!validSecret(key, ownerToken)) return ownerForm(destination, "The owner key was not accepted.", 403);
  const response = await handleApi(new Request(new URL("/api/owner-session", request.url), {
    method: "POST",
    headers: { "content-type": "application/json", "x-greek-villas-owner-key": key },
    body: "{}",
  }));
  if (!response.ok) return ownerForm(destination, "The owner key was not accepted.", 403);
  return new Response(null, { status: 303, headers: {
    location: destination, "set-cookie": response.headers.get("set-cookie"), "cache-control": "no-store",
  } });
}

async function importBackup(request, url, storage) {
  if (storage.sql.exec("select id from migration_state").toArray().length) return new Response(null, { status: 409 });
  if (url.pathname === "/_migration/media") {
    const id = url.searchParams.get("id");
    const contentType = request.headers.get("content-type");
    if (!/^[a-z0-9-]{1,80}$/.test(id || "") || !["image/jpeg", "image/png", "image/webp"].includes(contentType) ||
        Number(request.headers.get("content-length")) > MAX_IMAGE_BYTES) return new Response(null, { status: 400 });
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MAX_IMAGE_BYTES) return new Response(null, { status: 413 });
    storage.sql.exec(`insert into media (id,content_type,bytes,ai_generated) values (?1,?2,?3,?4)
      on conflict (id) do nothing`, id, contentType, bytes, Number(url.searchParams.get("ai") === "1"));
    return new Response(null, { status: 204 });
  }
  if (url.pathname !== "/_migration/gallery") return new Response(null, { status: 404 });
  if (Number(request.headers.get("content-length")) > 1_000_000) return new Response(null, { status: 413 });
  const body = await request.text();
  if (body.length > 1_000_000) return new Response(null, { status: 413 });
  const snapshot = JSON.parse(body);
  return storage.transactionSync(() => {
    if (storage.sql.exec("select id from migration_state").toArray().length) return new Response(null, { status: 409 });
    if (storage.sql.exec("select slug from properties limit 1").toArray().length) return new Response(null, { status: 409 });
    const sql = storage.sql;
    const voters = new Map();
    for (const [index, listing] of snapshot.properties.entries()) {
      const { votes, reaction, likes, dislikes, comment, ...property } = listing;
      sql.exec("insert into properties (slug, payload, sort_order) values (?1,?2,?3)", property.slug, JSON.stringify(property), index + 1);
      for (const vote of votes) voters.set(vote.profile.id, vote.profile);
      for (const photo of [...property.photos, ...property.blueprints]) {
        const id = /^\/api\/media\?id=([a-z0-9-]+)$/.exec(photo.src)?.[1];
        if (id && !sql.exec("select 1 from media where id = ?1", id).toArray().length) throw new Error("Missing imported image");
      }
    }
    for (const [island, places] of Object.entries(snapshot.landmarks)) {
      sql.exec("insert into landmarks (island,places) values (?1,?2)", island, JSON.stringify(places));
    }
    if (snapshot.botSettings?.version > 0) {
      const { requirements, version, updatedAt } = snapshot.botSettings;
      sql.exec("insert into bot_settings (stage,requirements,version,updated_at) values (?1,?2,?3,?4)", stage, JSON.stringify(requirements), version, updatedAt);
    }
    for (const profile of voters.values()) {
      const primary = profile.id === snapshot.ownerProfileId;
      sql.exec(`insert into profiles (stage,id,name,owner_sub,is_primary,color_index)
        values (?1,?2,?3,?4,?5,?6)`, stage, profile.id, profile.name, "family:owner", Number(primary), profile.colorIndex ?? null);
    }
    let count = 0;
    for (const listing of snapshot.properties) {
      for (const vote of listing.votes) {
        sql.exec("insert into reactions (slug,stage,profile_id,reaction,comment) values (?1,?2,?3,?4,?5)",
          listing.slug, stage, vote.profile.id, vote.reaction, vote.comment || "");
        count++;
      }
    }
    for (const entry of snapshot.pendingListings || []) {
      sql.exec(`insert into listing_requests (id,stage,listing_url,listing_key,created_at)
        values (?1,?2,?3,?4,?5)`, entry.id, stage, entry.url, listingKey(entry.url), entry.createdAt);
    }
    sql.exec("insert into migration_state (id) values (1)");
    return Response.json({ listings: snapshot.properties.length, votes: count, imported: true });
  });
}

export class Lookbook extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec(schema);
  }

  canBrowse(request) {
    return withDatabase(this.ctx.storage, () => canBrowse(request));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/_migration/")) {
      if (request.method !== "POST" || !validSecret(request.headers.get("x-greek-villas-migration-key"), this.env.GREEK_VILLAS_MIGRATION_TOKEN)) {
        return new Response(null, { status: 404 });
      }
      try {
        return await importBackup(request, url, this.ctx.storage);
      } catch {
        return Response.json({ error: "The imported data failed validation." }, { status: 422 });
      }
    }
    return withDatabase(this.ctx.storage, async () => {
      if (url.pathname === "/owner") return ownerSession(request, url, this.env.GREEK_VILLAS_OWNER_TOKEN);
      const cover = coverSlug(request, url.pathname);
      if (cover) return renderCover(request, cover, path => this.env.ASSETS.fetch(new Request(new URL(path, url))));
      const slug = propertyPageSlug(request, url.pathname);
      if (slug) {
        if (!await canBrowse(request)) return familyEntry(request, { preview: await propertyPreview(slug) });
        return renderPropertyPage(request, slug, this.env.ASSETS.fetch(new Request(new URL("/", url))));
      }
      const response = await handleApi(request, {
        requireFamilyAccess: true,
        notifyFamilyAccess: details => sendFamilyAccessRequest(this.env, details),
      });
      if (!response.headers.get("content-type")?.startsWith("image/")) return response;
      const image = new Response(response.body, response);
      image.headers.set("cache-control", "private, no-store");
      return image;
    });
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const lookbook = env.LOOKBOOK.getByName("primary");
    if (pathname.startsWith("/api/") || pathname.startsWith("/_migration/") || pathname === "/owner" ||
        propertyPageSlug(request, pathname) || coverSlug(request, pathname)) {
      return secured(await lookbook.fetch(request));
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return secured(new Response(null, { status: 405 }));
    }
    if (ENTRY_ASSETS.has(pathname)) return env.ASSETS.fetch(request);
    const hasCredentials = ["cookie", "x-ingest-token", "authorization", "x-greek-villas-owner-key"]
      .some(name => request.headers.has(name));
    if (!hasCredentials || !await lookbook.canBrowse(request)) {
      const page = isFamilyPage(pathname);
      return secured(page ? familyEntry(request) : new Response(null, { status: 404 }));
    }
    const upstream = await env.ASSETS.fetch(request);
    const asset = new Response(upstream.body, upstream);
    let cacheControl = "private, no-store";
    if (asset.status === 200 && pathname.startsWith("/assets/")) cacheControl = "private, max-age=31536000, immutable";
    else if (asset.status < 400 && asset.headers.has("etag")) cacheControl = "private, no-cache";
    asset.headers.set("cache-control", cacheControl);
    return asset;
  },
};
