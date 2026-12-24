async function decode(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function openPhoto(file) {
  try {
    return await decode(file);
  } catch {
    // Load the extra decoder only when the browser can't open a phone photo.
    const { isHeic, heicTo } = await import("heic-to/csp");
    if (!await isHeic(file)) throw new Error("Unsupported image");
    return decode(await heicTo({ blob: file, type: "image/jpeg", quality: 0.95 }));
  }
}

export function cropPhoto(container, image) {
  container.innerHTML = `
    <canvas width="512" height="512" tabindex="0" aria-label="Move photo with the arrow keys or drag to reposition"></canvas>
    <label>Zoom <input type="range" min="1" max="5" step="0.01" value="1"></label>`;
  const canvas = container.querySelector("canvas");
  const zoom = container.querySelector("input");
  const ctx = canvas.getContext("2d");
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  let x = width / 2;
  let y = height / 2;
  let side;
  let drag;

  function draw() {
    side = Math.min(width, height) / zoom.valueAsNumber;
    const radius = side / 2;
    x = Math.max(radius, Math.min(width - radius, x));
    y = Math.max(radius, Math.min(height - radius, y));
    ctx.fillStyle = "#f9f9f7";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, x - radius, y - radius, side, side, 0, 0, canvas.width, canvas.height);
  }

  zoom.oninput = draw;
  canvas.onpointerdown = event => {
    if (!event.isPrimary) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { x, y, left: event.clientX, top: event.clientY };
  };
  canvas.onpointermove = event => {
    if (!drag || !canvas.hasPointerCapture(event.pointerId)) return;
    const scale = side / canvas.clientWidth;
    x = drag.x - (event.clientX - drag.left) * scale;
    y = drag.y - (event.clientY - drag.top) * scale;
    draw();
  };
  canvas.onlostpointercapture = () => { drag = null; };
  canvas.onkeydown = event => {
    const step = side / 40;
    if (event.key === "ArrowRight") x -= step;
    else if (event.key === "ArrowLeft") x += step;
    else if (event.key === "ArrowUp") y += step;
    else if (event.key === "ArrowDown") y -= step;
    else return;
    event.preventDefault();
    draw();
  };
  draw();

  return () => {
    const output = document.createElement("canvas");
    output.width = output.height = 256;
    output.getContext("2d").drawImage(canvas, 0, 0, 256, 256);
    return output.toDataURL("image/jpeg", 0.88);
  };
}
