const LEGACY_KEY = "greece-house-scout:favorites";

const homes = new Map();
let profileId;

function myVote(slug) {
  return homes.get(slug)?.votes?.find(v => v.profile.id === profileId);
}

export function getReaction(slug) {
  return myVote(slug)?.reaction ?? null;
}

export function getComment(slug) {
  return myVote(slug)?.comment ?? "";
}

export function isFavorite(slug) {
  return getReaction(slug) === "like";
}

export function isPassed(slug) {
  return getReaction(slug) === "dislike";
}

export function rememberReactions(properties, id) {
  profileId = id;
  homes.clear();
  for (const property of properties) homes.set(property.slug, property);
}

export function nextReaction(slug, tapped) {
  return getReaction(slug) === tapped ? null : tapped;
}

export async function saveReaction(slug, reaction, comment) {
  const response = await fetch("/api/reactions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-family-profile": profileId },
    body: JSON.stringify({ slug, reaction, comment }),
  });
  if (!response.ok) throw Object.assign(new Error("Could not save reaction"), { status: response.status });
  const data = await response.json();
  homes.get(slug).votes = data.votes;
  return data.reaction ?? null;
}

export async function migrateLegacyFavorites(properties) {
  let legacy = [];
  try {
    const raw = JSON.parse(localStorage.getItem(LEGACY_KEY) || "[]");
    legacy = Array.isArray(raw) ? raw.filter((slug) => typeof slug === "string") : [];
  } catch {
    legacy = [];
  }
  if (!legacy.length) return;
  const known = new Set(properties.map((property) => property.slug));
  for (const slug of legacy) {
    if (!known.has(slug) || getReaction(slug)) continue;
    try {
      await saveReaction(slug, "like");
    } catch {
      return;
    }
  }
  localStorage.removeItem(LEGACY_KEY);
}
