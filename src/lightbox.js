import { AI_PHOTO_LABEL, photoCaptionHtml, photoCaptionText } from "./photo-captions.js";

const MAX_ZOOM = 4;
const DOUBLE_TAP_ZOOM = 2;
const WHEEL_ZOOM_RATE = 0.0015;
const KEYBOARD_ZOOM_STEP = 1.2;
const PHOTO_GAP = 12;
const FOOTER_BOTTOM_INSET = 18;

export function createLightbox() {
  const root = document.createElement("div");
  root.className = "lightbox";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Photograph");
  root.innerHTML = `
    <div class="lightbox-stage">
      <img class="lightbox-image" alt="" />
      <span class="photo-ai-label" hidden>${AI_PHOTO_LABEL}</span>
    </div>
    <div class="lightbox-footer">
      <span class="lightbox-counter ui-glass ui-overlay" aria-live="polite"></span>
      <button class="gallery-arrow prev ui-button ui-glass ui-overlay" type="button" aria-label="Previous photo" title="Previous photo"></button>
      <p class="lightbox-caption"></p>
      <button class="gallery-arrow next ui-button ui-glass ui-overlay" type="button" aria-label="Next photo" title="Next photo"></button>
    </div>
    <button class="lightbox-btn lightbox-close ui-button ui-glass ui-overlay" type="button" aria-label="Close" title="Close photo viewer">×</button>
  `;
  document.body.appendChild(root);

  const stage = root.querySelector(".lightbox-stage");
  const image = root.querySelector(".lightbox-image");
  const aiLabel = stage.querySelector(".photo-ai-label");
  const counter = root.querySelector(".lightbox-counter");
  const footer = root.querySelector(".lightbox-footer");
  const caption = root.querySelector(".lightbox-caption");
  const closeButton = root.querySelector(".lightbox-close");

  const previous = root.querySelector(".prev");
  const next = root.querySelector(".next");
  previous.addEventListener("click", () => show(index - 1));
  next.addEventListener("click", () => show(index + 1));
  let opener;
  let shareControl;
  let shareControlParent;
  let photos = [];
  let index = 0;
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let fitScale = 1;
  let photoCenterY = 0;
  let footerBottomInset = FOOTER_BOTTOM_INSET;
  let topCaptionHeight = 0;
  let topCaptionInset = 0;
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
    if (footer.hidden && aiLabel.hidden) return;
    const photo = currentPhoto();
    const centerY = photoCenterY + ty;
    const halfHeight = photo.height * scale / 2;
    if (topCaptionHeight) {
      const top = Math.max(topCaptionInset, centerY - halfHeight - PHOTO_GAP - topCaptionHeight);
      caption.style.setProperty("--caption-top", `${top}px`);
    }
    const photoBottom = centerY + halfHeight;
    let bottomOffset = Math.max(0, stage.clientHeight - photoBottom);
    const height = footer.offsetHeight;
    if (height) {
      const bottom = Math.max(footerBottomInset, stage.clientHeight - photoBottom - PHOTO_GAP - height);
      footer.style.bottom = `${bottom}px`;
      bottomOffset = Math.max(bottomOffset, bottom + height);
    }
    if (!aiLabel.hidden) {
      const photoRight = stage.clientWidth / 2 + tx + photo.width * scale / 2;
      aiLabel.style.setProperty("--photo-right-offset", `${Math.max(0, stage.clientWidth - photoRight)}px`);
      aiLabel.style.setProperty("--photo-bottom-offset", `${bottomOffset}px`);
    }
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
    topCaptionHeight = getComputedStyle(caption).position === "fixed" ? caption.offsetHeight : 0;
    const shareBottom = shareControl ? shareControl.offsetTop + shareControl.offsetHeight : 0;
    topCaptionInset = Math.max(closeButton.offsetTop + closeButton.offsetHeight, shareBottom) + 8;
    const topPad = topCaptionHeight ? topCaptionInset + topCaptionHeight + PHOTO_GAP : pad;
    footerBottomInset = FOOTER_BOTTOM_INSET + (parseFloat(getComputedStyle(root).paddingBottom) || 0);
    const footerHeight = footer.offsetHeight;
    const bottomPad = footerHeight ? footerBottomInset + PHOTO_GAP + footerHeight : pad;
    fitScale = Math.min((vw - pad * 2) / photo.width, Math.max(1, vh - topPad - bottomPad) / photo.height);
    const halfHeight = photo.height * fitScale / 2;
    photoCenterY = Math.max(topPad + halfHeight, Math.min(vh / 2, vh - bottomPad - halfHeight));
    image.style.top = `${photoCenterY}px`;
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
    const minY = Math.min(0, vh - 16 - photoCenterY - shownH / 2);
    const maxY = Math.max(0, 16 - photoCenterY + shownH / 2);
    tx = Math.min(maxX, Math.max(-maxX, tx));
    ty = Math.min(maxY, Math.max(minY, ty));
  }

  function setScale(next, originX, originY) {
    const prev = scale;
    scale = Math.min(fitScale * MAX_ZOOM, Math.max(fitScale, next));
    if (originX != null && originY != null && prev !== 0) {
      const rect = stage.getBoundingClientRect();
      const cx = originX - rect.left - rect.width / 2;
      const cy = originY - rect.top - photoCenterY;
      const ratio = scale / prev;
      tx = cx - (cx - tx) * ratio;
      ty = cy - (cy - ty) * ratio;
    }
    if (scale <= fitScale * 1.001) {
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
    aiLabel.hidden = currentPhoto().aiGenerated !== true || !image.naturalWidth;
    applyTransform();
  }

  function show(i) {
    index = (i + photos.length) % photos.length;
    const photo = currentPhoto();
    aiLabel.hidden = true;
    image.src = photo.src;
    image.alt = photoCaptionText(photo);
    counter.textContent = `${index + 1} / ${photos.length}`;
    caption.innerHTML = photoCaptionHtml(photo);
    caption.hidden = !photoCaptionText(photo);
    counter.hidden = previous.hidden;
    footer.hidden = previous.hidden && caption.hidden;
    if (image.complete) resetView();
    else image.onload = resetView;
  }

  function open(list, startIndex, share) {
    opener = document.activeElement;
    document.getElementById("app").inert = true;
    if (share) {
      shareControl = share;
      shareControlParent = share.parentElement;
      root.append(shareControl);
    }
    previous.hidden = next.hidden = list.length < 2;
    photos = list;
    root.classList.add("is-open");
    document.body.style.overflow = "hidden";
    show(startIndex);
    closeButton.focus();
  }

  function close() {
    root.classList.remove("is-open");
    if (shareControl) {
      shareControlParent.insertBefore(shareControl, shareControlParent.querySelector(".profile-button"));
      shareControl = shareControlParent = undefined;
    }
    document.body.style.overflow = "";
    image.removeAttribute("src");
    aiLabel.hidden = true;
    document.getElementById("app").inert = false;
    opener?.focus({ preventScroll: true });
  }

  function isOpen() {
    return root.classList.contains("is-open");
  }

  function zoomedIn() {
    return scale > fitScale * 1.02;
  }

  closeButton.addEventListener("click", close);

  stage.addEventListener(
    "wheel",
    (event) => {
      if (!isOpen()) return;
      event.preventDefault();
      const units = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
        event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? stage.clientHeight : 1;
      const delta = Math.max(-100, Math.min(100, event.deltaY * units));
      const factor = Math.exp(-delta * WHEEL_ZOOM_RATE);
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
      else setScale(fitScale * DOUBLE_TAP_ZOOM, event.clientX, event.clientY);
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
    if (!isOpen() || (shareControl && event.target.closest(".share-panel"))) return;
    if (event.key === "Escape") close();
    if (event.key === "ArrowRight") show(index + 1);
    if (event.key === "ArrowLeft") show(index - 1);
    if (event.key === "+" || event.key === "=") setScale(scale * KEYBOARD_ZOOM_STEP);
    if (event.key === "-" || event.key === "_") setScale(scale / KEYBOARD_ZOOM_STEP);
    if (event.key === "0") resetView();
  });

  window.addEventListener("resize", () => {
    if (isOpen()) resetView();
  });

  return { open, close, isOpen };
}
