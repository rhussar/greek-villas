import { escapeHtml } from "./html.js";

export function photoCaptionText(photo) {
  return [photo.roomLabel, photo.caption].filter(Boolean).join(" · ");
}

export function photoCaptionHtml(photo) {
  if (!photo.roomLabel) return escapeHtml(photo.caption || "");
  const label = `<strong class="photo-room-label">${escapeHtml(photo.roomLabel)}</strong>`;
  return photo.caption ? `${label} · ${escapeHtml(photo.caption)}` : label;
}
