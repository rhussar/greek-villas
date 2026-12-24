import { env } from "cloudflare:workers";

export const MAX_STORED_IMAGE_BYTES = 1_850_000;

function imageStream(bytes) {
  return new Blob([bytes]).stream();
}

export async function imageInfo(bytes) {
  const info = await env.IMAGES.info(imageStream(bytes));
  const format = info.format?.replace(/^image\//, "");
  const start = bytes.indexOf("<x:xmpmeta");
  const end = start < 0 ? -1 : bytes.indexOf("</x:xmpmeta>", start);
  const xmp = end >= start && start >= 0 ? bytes.subarray(start, end + "</x:xmpmeta>".length) : undefined;
  return { width: info.width, height: info.height, format, xmp };
}

export async function webpImage(bytes, width, height = width, quality = 82) {
  const output = await env.IMAGES.input(imageStream(bytes))
    .transform({ width, height, fit: "scale-down" })
    .output({ format: "image/webp", quality });
  const data = Buffer.from(await output.response().arrayBuffer());
  const info = await imageInfo(data);
  return { data, info };
}
