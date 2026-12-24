import { createHash } from "node:crypto";
import { lookup } from "node:dns";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import sharp from "sharp";
import seed from "../src/data/properties.json" with { type: "json" };
import { PHOTO_WIDTHS } from "../src/photo-sizes.js";
import { sql } from "./db.js";
import { declaresAiGeneration } from "./photo-provenance.js";

const MAX_DOWNLOAD_BYTES = 12_000_000;
const MAX_IMAGE_BYTES = 2_500_000;
const MAX_PIXELS = 40_000_000;
const FULLSCREEN_EDGE = 3840;
const COMPACT_EDGE = 2400;
const FORMATS = new Set(["jpeg", "png", "webp"]);
const seededPhotos = new Map(seed.properties.flatMap(home =>
  [...home.photos, ...(home.blueprints || [])].map(photo => [photo.src, photo]),
));

function mediaPath(id) {
  return `/api/media?id=${id}`;
}

function storedMediaId(src) {
  return typeof src === "string" ? src.match(/^(?:\/api\/media\/|\/api\/media\?id=)([a-z0-9-]+)$/)?.[1] : undefined;
}

export function publicMediaSrc(src) {
  const id = storedMediaId(src);
  return id ? mediaPath(id) : src;
}

export async function responsiveMedia(media, requestedWidth) {
  const width = Number(requestedWidth);
  if (!PHOTO_WIDTHS.includes(width)) return media;
  try {
    const image = sharp(media.bytes, { limitInputPixels: MAX_PIXELS });
    const metadata = await image.metadata();
    if (metadata.width <= width) return media;
    const bytes = await image.rotate().resize({ width, withoutEnlargement: true })
      .webp({ quality: 80 }).toBuffer();
    return { content_type: "image/webp", bytes };
  } catch {
    // Legacy uploads may contain formats that cannot be resized.
    return media;
  }
}

function mediaError(message) {
  return Object.assign(new Error(message), { status: 422, code: "invalid_media" });
}

function publicAddress(address) {
  return ipaddr.process(address).range() === "unicast";
}

// Resolve and validate the addresses actually used by the connection. This
// prevents supplied photo URLs or redirects from reaching internal services.
function publicLookup(hostname, options, callback) {
  lookup(hostname, { all: true, family: options.family || 0 }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) {
      return callback(mediaError("Photo URL must resolve to a public address."));
    }
    if (options.all) return callback(null, addresses);
    const { address, family } = addresses[0];
    callback(null, address, family);
  });
}

function remoteUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw mediaError("Invalid photo URL.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    throw mediaError("Photo URL must be public HTTPS without credentials or a custom port.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !publicAddress(host)) throw mediaError("Photo URL must be public.");
  return url;
}

function downloadOnce(url, signal) {
  return new Promise((resolve, reject) => {
    const request = httpsRequest(url, {
      lookup: publicLookup,
      signal,
      agent: false,
      headers: { accept: "image/jpeg,image/png,image/webp", "user-agent": "GreeceHouseScout/1.0" },
    }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        response.destroy();
        resolve({ redirect: response.headers.location });
        return;
      }
      if (response.statusCode !== 200 || Number(response.headers["content-length"]) > MAX_DOWNLOAD_BYTES) {
        response.destroy();
        reject(mediaError("Photo URL is unavailable or exceeds the download limit."));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > MAX_DOWNLOAD_BYTES) {
          response.destroy(mediaError("Photo exceeds the download limit."));
        } else {
          chunks.push(chunk);
        }
      });
      response.on("end", () => resolve({ bytes: Buffer.concat(chunks) }));
      response.on("error", reject);
      response.on("aborted", () => reject(mediaError("Photo download was interrupted.")));
    });
    request.on("error", reject);
    request.end();
  });
}

async function downloadImage(value, deadline) {
  let url = remoteUrl(value);
  const timeout = AbortSignal.timeout(8_000);
  const signal = deadline ? AbortSignal.any([timeout, deadline]) : timeout;
  try {
    for (let redirects = 0; redirects <= 4; redirects++) {
      const result = await downloadOnce(url, signal);
      if (result.bytes) return result.bytes;
      url = remoteUrl(new URL(result.redirect, url).href);
    }
    throw mediaError("Photo URL has too many redirects.");
  } catch (error) {
    if (error.status) throw error;
    throw mediaError("Could not download the photo. Upload its image data or use a working URL.");
  }
}

function decodeBase64(value) {
  if (typeof value !== "string") throw mediaError("Photo must include src or image data.");
  const match = value.match(/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  const raw = (match ? match[1] : value).replace(/\s/g, "");
  if (!raw || raw.length > 16_000_000 || raw.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw mediaError("Invalid base64 image data.");
  }
  return Buffer.from(raw, "base64");
}

async function normalizeImage(bytes) {
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "warning" });
    const metadata = await image.metadata();
    if (!FORMATS.has(metadata.format) || !metadata.width || !metadata.height) {
      throw mediaError("Photos must be JPEG, PNG or WebP images.");
    }
    const aiGenerated = declaresAiGeneration(metadata.xmp);
    const encode = edge => image.clone().rotate()
      .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    let { data, info } = await encode(FULLSCREEN_EDGE);
    if (data.length > MAX_IMAGE_BYTES && Math.max(info.width, info.height) > COMPACT_EDGE) {
      ({ data, info } = await encode(COMPACT_EDGE));
    }
    if (data.length > MAX_IMAGE_BYTES) throw mediaError("Photo is too large; upload a smaller image.");
    const id = createHash("sha256").update(data).digest("hex");
    return {
      photo: { src: mediaPath(id), width: info.width, height: info.height, ...(aiGenerated && { aiGenerated }) },
      image: { id, contentType: "image/webp", bytes: data, aiGenerated },
    };
  } catch (error) {
    if (error.status) throw error;
    throw mediaError("Photo data is not a readable JPEG, PNG or WebP image.");
  }
}

async function prepareSource(value, deadline) {
  if (typeof value !== "string") throw mediaError("Photo src must be a string.");
  const src = value.trim();
  if (src.startsWith("/photos/")) {
    const known = seededPhotos.get(src);
    if (!known) throw mediaError("Local photo path does not exist in the lookbook.");
    return { photo: { src, width: known.width, height: known.height, ...(known.aiGenerated === true && { aiGenerated: true }) } };
  }
  if (src.startsWith("/api/media/") || src.startsWith("/api/media?")) {
    const id = storedMediaId(src);
    if (!id) throw mediaError("Invalid stored media path.");
    const [stored] = await sql("select bytes, ai_generated from media where id = $1", [id]);
    if (!stored) throw mediaError("Stored photo could not be found.");
    if (/^[a-f0-9]{64}$/.test(id)) {
      const { width, height } = await sharp(stored.bytes).metadata();
      return { photo: { src: mediaPath(id), width, height, ...(stored.ai_generated && { aiGenerated: true }) } };
    }
    // Older stored media predates image decoding. Validate it on reuse.
    return normalizeImage(stored.bytes);
  }
  if (/^https?:\/\//i.test(src)) return normalizeImage(await downloadImage(src, deadline));
  return normalizeImage(decodeBase64(src));
}

export async function preparePhoto(item, deadline) {
  if (typeof item === "string") {
    const result = await prepareSource(item, deadline);
    return { ...result, photo: { ...result.photo, caption: "" } };
  }
  if (!item || typeof item !== "object" || Array.isArray(item)) throw mediaError("Invalid photo.");
  const result = item.src != null
    ? await prepareSource(item.src, deadline)
    : await normalizeImage(decodeBase64(item.data ?? item.base64));
  const photo = { ...result.photo, caption: typeof item.caption === "string" ? item.caption.trim().slice(0, 80) : "" };
  if (typeof item.roomLabel === "string") photo.roomLabel = item.roomLabel.trim().slice(0, 60) || null;
  else if (item.roomLabel === null) photo.roomLabel = null;
  const explicitAiGenerated = typeof item.aiGenerated === "boolean";
  if (explicitAiGenerated) photo.aiGenerated = item.aiGenerated;
  return { ...result, photo, explicitAiGenerated };
}

export async function preparePhotos(items, limit, label, optional = false) {
  if (optional && items == null) return [];
  if (!Array.isArray(items) || (!optional && !items.length) || items.length > limit) {
    throw Object.assign(new Error(`${label} must contain ${optional ? "0" : "1"}–${limit} images.`), { status: 400 });
  }
  const prepared = [];
  const deadline = AbortSignal.timeout(25_000);
  for (let i = 0; i < items.length; i += 4) {
    prepared.push(...await Promise.all(items.slice(i, i + 4).map(async (item, index) => {
      try {
        return await preparePhoto(item, deadline);
      } catch (error) {
        if (error.status) error.message = `${label}[${i + index}]: ${error.message}`;
        throw error;
      }
    })));
  }
  return prepared;
}

export async function saveMedia(query, prepared) {
  const images = new Map();
  for (const { image } of prepared) {
    if (image && !images.get(image.id)?.aiGenerated) images.set(image.id, image);
  }
  for (const { id, contentType, bytes, aiGenerated } of images.values()) {
    await query(
      `insert into media (id, content_type, bytes, ai_generated) values ($1, $2, $3, $4)
       on conflict (id) do update set ai_generated = true
       where excluded.ai_generated and not media.ai_generated`,
      [id, contentType, bytes, aiGenerated],
    );
  }
}
