import { escapeHtml } from "./html.js";

export const PHOTO_WIDTHS = [160, 320, 640, 960, 1440, 1920, 2560];

export const DETAIL_HERO_SIZES = "100vw";
export const GALLERY_SIZES = "(max-width: 450px) calc(100vw - 36px), (max-width: 782px) 92vw, (max-width: 930px) 720px, (max-width: 1150px) 50vw, (max-width: 1696px) 53vw, 890px";
export const PREVIEW_SIZES = "(max-width: 450px) calc(20vw - 15px), (max-width: 782px) calc(18.4vw - 12px), (max-width: 930px) 135px, (max-width: 1150px) calc(10vw - 8px), (max-width: 1696px) calc(10.6vw - 12px), 166px";
export const BLUEPRINT_SIZES = "(max-width: 826px) 92vw, 760px";

export function localPhotoVariant(src, width) {
  const match = src.match(/^\/photos\/(.+)\.(?:jpe?g|png|webp)$/i);
  return match ? `/photo-variants/${match[1]}-${width}.webp` : null;
}

function photoVariant(src, width) {
  if (/^\/api\/media\?id=[a-z0-9-]+$/.test(src)) return `${src}&w=${width}`;
  if (/^\/api\/media\/[a-z0-9-]+$/.test(src)) return `${src}?w=${width}`;
  return localPhotoVariant(src, width);
}

export function photoSrcset(photo) {
  const width = Number(photo.width);
  if (!Number.isInteger(width) || width <= PHOTO_WIDTHS[0]) return "";
  const candidates = PHOTO_WIDTHS.filter(size => size < width)
    .map(size => [photoVariant(photo.src, size), size]);
  if (!candidates.every(([src]) => src)) return "";
  return [...candidates, [photo.src, width]].map(([src, size]) => `${src} ${size}w`).join(", ");
}

export function responsivePhotoAttrs(photo, sizes) {
  const srcset = photoSrcset(photo);
  return `${srcset ? `srcset="${escapeHtml(srcset)}" sizes="${sizes}" ` : ""}src="${escapeHtml(photo.src)}"`;
}
