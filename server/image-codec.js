import sharp from "sharp";

export const MAX_STORED_IMAGE_BYTES = 2_500_000;

export function imageInfo(bytes) {
  return sharp(bytes, { limitInputPixels: 40_000_000, failOn: "warning" }).metadata();
}

export function webpImage(bytes, width, height = width, quality = 82) {
  return sharp(bytes, { limitInputPixels: 40_000_000, failOn: "warning" }).rotate()
    .resize({ width, height, fit: "inside", withoutEnlargement: true })
    .webp({ quality }).toBuffer({ resolveWithObject: true });
}
