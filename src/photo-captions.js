import { escapeHtml } from "./html.js";

export const AI_PHOTO_LABEL = "Made with AI";

export function photoAiLabelHtml(photo) {
  return photo.aiGenerated === true ? `<span class="photo-ai-label">${AI_PHOTO_LABEL}</span>` : "";
}

export function photoOpenLabel(photo, label) {
  return escapeHtml(photo.aiGenerated === true ? `${label}. ${AI_PHOTO_LABEL}` : label);
}

export function photoCaptionText(photo) {
  return [photo.roomLabel, photo.caption].filter(Boolean).join(" · ");
}

export function photoCaptionHtml(photo) {
  if (!photo.roomLabel) return escapeHtml(photo.caption || "");
  const label = `<strong class="photo-room-label">${escapeHtml(photo.roomLabel)}</strong>`;
  return photo.caption ? `${label} · ${escapeHtml(photo.caption)}` : label;
}
