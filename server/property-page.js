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

function shareMetadata(property, url) {
  const { title, locationLine, priceLabel, photos, heroIndex } = property;
  const photo = photos?.[heroIndex] || photos?.[0];
  const description = [locationLine, priceLabel].filter(Boolean).join(" · ");
  const meta = (attribute, key, value) => `<meta ${attribute}="${key}" content="${escapeHtml(value)}" />`;
  const tags = [
    `<title>${escapeHtml(title)} · Greece House Scout</title>`,
    `<link rel="canonical" href="${escapeHtml(url.href)}" />`,
    meta("name", "description", description),
    meta("property", "og:type", "website"),
    meta("property", "og:site_name", "Greece House Scout"),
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
