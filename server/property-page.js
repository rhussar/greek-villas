import { sql } from "#lookbook-db";
import { escapeHtml } from "../src/html.js";
import { DETAIL_HERO_SIZES, photoSrcset } from "../src/photo-sizes.js";
import { publicMediaSrc } from "./media.js";

export function propertySlugFromPath(pathname) {
  return /^\/property\/([a-z0-9]+(?:-[a-z0-9]+)*)\/*$/.exec(pathname)?.[1] ?? null;
}

export function propertyPageSlug(request, pathname) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  return propertySlugFromPath(pathname);
}

export function coverSlug(request, pathname) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  return /^\/share\/([a-z0-9]+(?:-[a-z0-9]+)*)\/cover$/.exec(pathname)?.[1] ?? null;
}

export async function propertyPreview(slug) {
  const [row] = await sql("select payload from properties where slug = $1", [slug]);
  if (!row) return null;
  const { title, photos, heroIndex } = row.payload;
  const cover = photos?.[heroIndex] || photos?.[0];
  return { title, cover };
}

// Resolve only the current cover. Never accept a client-supplied media ID or photo path.
export async function renderCover(request, slug, loadAsset) {
  const preview = await propertyPreview(slug);
  const src = publicMediaSrc(preview?.cover?.src);
  const id = /^\/api\/media\?id=([a-z0-9-]+)$/.exec(src)?.[1];
  const headers = { "cache-control": "public, max-age=300" };
  if (id) {
    const [media] = await sql("select content_type, bytes from media where id = $1", [id]);
    if (media && ["image/jpeg", "image/png", "image/webp"].includes(media.content_type)) {
      return new Response(request.method === "HEAD" ? null : media.bytes, {
        headers: { ...headers, "content-type": media.content_type },
      });
    }
  } else if (/^\/photos\/[a-z0-9-]+\/[a-zA-Z0-9_-]+\.(?:jpe?g|webp|png)$/i.test(src)) {
    const asset = await loadAsset(src);
    if (asset.ok && asset.headers.get("content-type")?.startsWith("image/")) {
      return new Response(request.method === "HEAD" ? null : asset.body, {
        headers: { ...headers, "content-type": asset.headers.get("content-type") },
      });
    }
  }
  return new Response(null, { status: 404 });
}

function shareMetadata(property, url) {
  const { title, locationLine, priceLabel, photos, heroIndex } = property;
  const photo = photos?.[heroIndex] || photos?.[0];
  const description = [locationLine, priceLabel].filter(Boolean).join(" · ");
  const meta = (attribute, key, value) => `<meta ${attribute}="${key}" content="${escapeHtml(value)}" />`;
  const tags = [
    `<title>${escapeHtml(title)} · Christakis Villa List</title>`,
    `<link rel="canonical" href="${escapeHtml(url.href)}" />`,
    meta("name", "description", description),
    meta("property", "og:type", "website"),
    meta("property", "og:site_name", "Christakis Villa List"),
    meta("property", "og:url", url.href),
    meta("property", "og:title", title),
    meta("property", "og:description", description),
    meta("name", "twitter:card", "summary_large_image"),
  ];
  if (photo?.src) {
    const src = publicMediaSrc(photo.src);
    const image = new URL(src, url);
    tags.push(meta("property", "og:image", image.href), meta("property", "og:image:alt", title));
    if (photo.width && photo.height) {
      tags.push(meta("property", "og:image:width", photo.width), meta("property", "og:image:height", photo.height));
    }
    if (image.origin === url.origin) {
      const srcset = photoSrcset({ ...photo, src });
      const source = srcset
        ? `imagesrcset="${escapeHtml(srcset)}" imagesizes="${DETAIL_HERO_SIZES}"`
        : `href="${escapeHtml(image.href)}"`;
      tags.push(`<link rel="preload" as="image" fetchpriority="high" ${source} />`);
    }
  }
  return tags.join("\n    ");
}

export async function renderPropertyPage(request, slug, shell) {
  const [[row], page] = await Promise.all([
    sql("select payload from properties where slug = $1", [slug]),
    shell,
  ]);
  if (!page.ok) return page;
  const headers = new Headers(page.headers);
  for (const header of ["content-length", "content-encoding", "etag", "last-modified"]) headers.delete(header);
  headers.set("cache-control", "no-store");
  let body = null;
  if (request.method !== "HEAD") {
    body = await page.text();
    if (row) {
      const url = new URL(`/property/${slug}`, request.url);
      body = body.replace(/<!-- share metadata -->[\s\S]*?<!-- \/share metadata -->/, () => shareMetadata(row.payload, url));
    }
  } else {
    await page.body?.cancel();
  }
  return new Response(body, { status: row ? 200 : 404, headers });
}
