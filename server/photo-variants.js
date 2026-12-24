import { mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import sharp from "sharp";
import seed from "../src/data/properties.json" with { type: "json" };
import { PHOTO_WIDTHS, localPhotoVariant } from "../src/photo-sizes.js";

export function responsivePhotos() {
  let publicDir;
  return {
    name: "responsive-photos",
    configResolved(config) { publicDir = config.publicDir; },
    async buildStart() {
      const photos = seed.properties.flatMap(home => [...home.photos, ...(home.blueprints || [])]);
      // Keep the original files for fullscreen zoom. Generate smaller static WebP
      // assets before Vite serves or copies the public directory.
      for (const photo of photos) {
        const input = join(publicDir, photo.src);
        const source = await stat(input);
        for (const width of PHOTO_WIDTHS.filter(width => width < photo.width)) {
          const output = join(publicDir, localPhotoVariant(photo.src, width));
          const existing = await stat(output).catch(error => {
            if (error.code !== "ENOENT") throw error;
          });
          if (existing && existing.mtimeMs >= source.mtimeMs) continue;
          await mkdir(dirname(output), { recursive: true });
          await sharp(input).rotate().resize({ width, withoutEnlargement: true })
            .webp({ quality: 80 }).toFile(output);
        }
      }
    },
  };
}
