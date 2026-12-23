import { photoCaptionHtml, photoCaptionText } from "./photo-captions.js";

const MAX_SCALE = 6;

export function createLightbox() {
  const root = document.createElement("div");
  root.className = "lightbox";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Photograph");
  root.innerHTML = `
    <div class="lightbox-stage">
      <img class="lightbox-image" alt="" />
    </div>
    <button class="gallery-arrow prev" type="button" aria-label="Previous photo"></button>
    <button class="gallery-arrow next" type="button" aria-label="Next photo"></button>
    <div class="lightbox-bar">
      <button class="lightbox-btn lightbox-close" type="button" aria-label="Close">×</button>
      <div class="lightbox-tools">
        <button class="lightbox-btn" type="button" data-zoom="out" aria-label="Zoom out">−</button>
        <button class="lightbox-btn" type="button" data-zoom="reset" aria-label="Actual size">1:1</button>
        <button class="lightbox-btn" type="button" data-zoom="in" aria-label="Zoom in">+</button>
        <span class="lightbox-counter"></span>
      </div>
    </div>
    <p class="lightbox-caption"></p>
  `;
  document.body.appendChild(root);

  const stage = root.querySelector(".lightbox-stage");
  const image = root.querySelector(".lightbox-image");
  const counter = root.querySelector(".lightbox-counter");
  const caption = root.querySelector(".lightbox-caption");

  const previous = root.querySelector(".prev");
  const next = root.querySelector(".next");
  previous.addEventListener("click", () => show(index - 1));
  next.addEventListener("click", () => show(index + 1));
  let opener;
  let photos = [];
  let index = 0;
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let fitScale = 1;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let pinchStartDist = 0;
  let pinchStartScale = 1;
  let swipeStartX = 0;
  let swipeStartY = 0;
  let lastTap = 0;
  let pinched = false;
  const pointers = new Map();

  function currentPhoto() {
    return photos[index];
  }

  function applyTransform() {
    image.style.transform = `translate(-50%, -50%) translate(${tx}px, ${ty}px) scale(${scale})`;
  }

  function measureFit() {
    const photo = currentPhoto();
    if (!photo) return;
    if (!photo.width || !photo.height) {
      photo.width = image.naturalWidth || 1200;
      photo.height = image.naturalHeight || 800;
    }
    const vw = stage.clientWidth;
    const vh = stage.clientHeight;
    const pad = 20;
    fitScale = Math.min((vw - pad * 2) / photo.width, (vh - pad * 2) / photo.height);
    image.style.width = `${photo.width}px`;
    image.style.height = `${photo.height}px`;
  }

  function clampPan() {
    const photo = currentPhoto();
    if (!photo) return;
    const vw = stage.clientWidth;
    const vh = stage.clientHeight;
    const shownW = photo.width * scale;
    const shownH = photo.height * scale;
    const maxX = Math.max(0, (shownW - vw) / 2 + 16);
    const maxY = Math.max(0, (shownH - vh) / 2 + 16);
    tx = Math.min(maxX, Math.max(-maxX, tx));
    ty = Math.min(maxY, Math.max(-maxY, ty));
  }

  function setScale(next, originX, originY) {
    const prev = scale;
    scale = Math.min(MAX_SCALE, Math.max(fitScale, next));
    if (originX != null && originY != null && prev !== 0) {
      const rect = stage.getBoundingClientRect();
      const cx = originX - rect.left - rect.width / 2;
      const cy = originY - rect.top - rect.height / 2;
      const ratio = scale / prev;
      tx = cx - (cx - tx) * ratio;
      ty = cy - (cy - ty) * ratio;
    }
    if (scale <= fitScale + 0.001) {
      scale = fitScale;
      tx = 0;
      ty = 0;
    } else {
      clampPan();
    }
    applyTransform();
  }

  function resetView() {
    measureFit();
    scale = fitScale;
    tx = 0;
    ty = 0;
    applyTransform();
  }

  function show(i) {
    index = (i + photos.length) % photos.length;
    const photo = currentPhoto();
    image.src = photo.src;
    image.alt = photoCaptionText(photo);
    counter.textContent = `${index + 1} / ${photos.length}`;
    caption.innerHTML = photoCaptionHtml(photo);
    caption.hidden = !photoCaptionText(photo);
    if (image.complete) resetView();
    else image.onload = resetView;
  }

  function open(list, startIndex) {
    opener = document.activeElement;
    document.getElementById("app").inert = true;
    previous.hidden = next.hidden = list.length < 2;
    photos = list;
    root.classList.add("is-open");
    document.body.style.overflow = "hidden";
    show(startIndex);
    root.querySelector(".lightbox-close").focus();
  }

  function close() {
    root.classList.remove("is-open");
    document.body.style.overflow = "";
    image.removeAttribute("src");
    document.getElementById("app").inert = false;
    opener?.focus({ preventScroll: true });
  }

  function isOpen() {
    return root.classList.contains("is-open");
  }

  function zoomedIn() {
    return scale > fitScale + 0.02;
  }

  root.querySelector(".lightbox-close").addEventListener("click", close);
  root.querySelector('[data-zoom="in"]').addEventListener("click", () => {
    setScale(scale * 1.35);
  });
  root.querySelector('[data-zoom="out"]').addEventListener("click", () => {
    setScale(scale / 1.35);
  });
  root.querySelector('[data-zoom="reset"]').addEventListener("click", () => {
    setScale(1);
  });

  stage.addEventListener(
    "wheel",
    (event) => {
      if (!isOpen()) return;
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      setScale(scale * factor, event.clientX, event.clientY);
    },
    { passive: false }
  );

  stage.addEventListener("pointerdown", (event) => {
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    stage.setPointerCapture(event.pointerId);
    if (pointers.size === 1) {
      dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
      swipeStartX = event.clientX;
      swipeStartY = event.clientY;
      stage.classList.add("is-panning");
    } else if (pointers.size === 2) {
      dragging = false;
      pinched = true;
      const pts = [...pointers.values()];
      pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchStartScale = scale;
    }
  });

  stage.addEventListener("pointermove", (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size === 2) {
      const pts = [...pointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinchStartDist > 0) {
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        setScale(pinchStartScale * (dist / pinchStartDist), midX, midY);
      }
      return;
    }

    if (!dragging) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    if (zoomedIn()) {
      tx += dx;
      ty += dy;
      clampPan();
      applyTransform();
    }
  });

  function endPointer(event) {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchStartDist = 0;
    if (pointers.size === 0) {
      dragging = false;
      stage.classList.remove("is-panning");
    }
  }

  stage.addEventListener("pointerup", (event) => {
    const dx = event.clientX - swipeStartX;
    const dy = event.clientY - swipeStartY;
    const now = Date.now();
    const isTap = Math.hypot(dx, dy) < 12;
    const lastPointer = pointers.size <= 1;

    if (lastPointer && !pinched && isTap && now - lastTap < 280) {
      if (zoomedIn()) resetView();
      else setScale(Math.min(MAX_SCALE, Math.max(1, fitScale * 2.4)), event.clientX, event.clientY);
      lastTap = 0;
    } else if (lastPointer && !pinched && isTap) {
      lastTap = now;
    } else if (
      lastPointer &&
      !pinched &&
      !zoomedIn() &&
      Math.abs(dx) > 56 &&
      Math.abs(dx) > Math.abs(dy) * 1.2
    ) {
      show(index + (dx < 0 ? 1 : -1));
    }

    endPointer(event);
    if (pointers.size === 0) pinched = false;
  });

  stage.addEventListener("pointercancel", (event) => {
    endPointer(event);
    if (pointers.size === 0) pinched = false;
  });

  window.addEventListener("keydown", (event) => {
    if (!isOpen()) return;
    if (event.key === "Escape") close();
    if (event.key === "ArrowRight") show(index + 1);
    if (event.key === "ArrowLeft") show(index - 1);
    if (event.key === "+" || event.key === "=") setScale(scale * 1.25);
    if (event.key === "-" || event.key === "_") setScale(scale / 1.25);
    if (event.key === "0") setScale(1);
  });

  window.addEventListener("resize", () => {
    if (isOpen()) resetView();
  });

  return { open, close, isOpen };
}
