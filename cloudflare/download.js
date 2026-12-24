function mediaError(message) {
  return Object.assign(new Error(message), { status: 422, code: "invalid_media" });
}

export async function downloadOnce(url, signal, maxBytes) {
  // Cloudflare's production fetch enforces public DNS and IP targets at connection
  // time. The caller validates every redirect and never forwards credentials.
  const response = await fetch(url, {
    redirect: "manual", signal,
    headers: { accept: "image/jpeg,image/png,image/webp", "user-agent": "GreeceHouseScout/1.0" },
  });
  const redirect = response.headers.get("location");
  if ([301, 302, 303, 307, 308].includes(response.status) && redirect) {
    await response.body?.cancel();
    return { redirect };
  }
  if (response.status !== 200 || !response.body || Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw mediaError("Photo URL is unavailable or exceeds the download limit.");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return { bytes: Buffer.concat(chunks, size) };
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw mediaError("Photo exceeds the download limit.");
    }
    chunks.push(value);
  }
}
