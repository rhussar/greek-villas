const LEGACY_KEY = "greece-house-scout:favorites";

const state = new Map();

export function getReaction(slug) {
  return state.get(slug) || null;
}

export function isFavorite(slug) {
  return getReaction(slug) === "like";
}

export function isPassed(slug) {
  return getReaction(slug) === "dislike";
}

export function rememberReactions(properties) {
  state.clear();
  for (const property of properties) {
    if (property.reaction === "like" || property.reaction === "dislike") {
      state.set(property.slug, property.reaction);
    }
  }
}

export function nextReaction(slug, tapped) {
  return getReaction(slug) === tapped ? null : tapped;
}

export async function saveReaction(slug, reaction) {
  const response = await fetch(`/api/properties/${encodeURIComponent(slug)}/reaction`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reaction }),
  });
  if (!response.ok) throw new Error("Could not save reaction");
  const data = await response.json();
  if (data.reaction) state.set(slug, data.reaction);
  else state.delete(slug);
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
