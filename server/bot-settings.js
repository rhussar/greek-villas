import { sql } from "#lookbook-db";

export const BOT_SETTINGS_INSTRUCTIONS = "Before every search, read the latest botSettings.requirements from GET /api/bot-settings, GET /api/feedback, or GET /api/properties. Treat required criteria as thresholds and preferred criteria as ranking guidance. Research explicitly queued listing URLs even when they fall outside the brief, and clearly explain deviations. Use the saved brief together with family feedback, and never guess missing property facts.";

const INITIAL_REQUIREMENTS = [
  { title: "Budget", priority: "required", details: "Up to €2,000,000. Flag higher asking prices only when there is a credible possibility of negotiating within budget." },
  { title: "Bedrooms", priority: "required", details: "At least three bedrooms. Prefer four or more for family and guests." },
  { title: "Location", priority: "preferred", details: "Focus on Paros and Naxos. Give the island, village or area and exact location when available." },
  { title: "Wind sports", priority: "preferred", details: "Easy access to wind and kite spots, such as Pounta, Golden Beach, Mikri Vigla or Orkos. Verify the distance and actual driving time from the property." },
  { title: "Walk to the village", priority: "preferred", details: "An easy, genuine walk to a village with restaurants and coffee. Check the walking route and distance." },
  { title: "Airport access", priority: "preferred", details: "Convenient airport access. Record verified or clearly estimated distance and driving time." },
  { title: "Sea views and sunsets", priority: "preferred", details: "Open sea and sunset views, ideally west- or southwest-facing. Check actual orientation and exposure to strong summer winds." },
  { title: "Architecture", priority: "preferred", details: "Distinctive Cycladic architecture in the spirit of La Punta Villa, with courtyard-led volumes, local stone, terraces and quality materials." },
  { title: "Pool and outdoor living", priority: "preferred", details: "A usable private pool and pleasant outdoor areas, ideally with an infinity edge or sea view. Clarify the pool size and whether it is a swimming pool or a water feature." },
  { title: "Readiness", priority: "preferred", details: "Favor move-in-ready homes. Consider strong new-build opportunities when the completion date and construction risks are clear." },
  { title: "Space and layout", priority: "preferred", details: "Compare interior and plot sizes, bathrooms, bedrooms and guest accommodation. Look for floor plans and layouts that suit family visits." },
];

function formatSettings(row) {
  return row
    ? { requirements: row.requirements, version: row.version, updatedAt: row.updated_at }
    : { requirements: INITIAL_REQUIREMENTS, version: 0, updatedAt: null };
}

export async function getBotSettings(stage) {
  const [row] = await sql("select requirements, version, updated_at from bot_settings where stage = $1", [stage]);
  return formatSettings(row);
}

function validatedRequirements(value) {
  if (!Array.isArray(value) || value.length > 40) {
    throw Object.assign(new Error("Provide up to 40 requirements."), { status: 400 });
  }
  return value.map(item => {
    const title = typeof item?.title === "string" ? item.title.trim() : "";
    const details = typeof item?.details === "string" ? item.details.trim() : "";
    if (!title || title.length > 80 || !details || details.length > 1000 ||
        title.includes("\0") || details.includes("\0") ||
        !["required", "preferred"].includes(item.priority)) {
      throw Object.assign(new Error("Every requirement needs a title, details and priority."), { status: 400 });
    }
    return { title, details, priority: item.priority };
  });
}

export async function saveBotSettings(stage, body) {
  const version = body?.version;
  if (!Number.isInteger(version) || version < 0) {
    throw Object.assign(new Error("A valid settings version is required."), { status: 400 });
  }
  const requirements = validatedRequirements(body?.requirements);
  const [row] = version === 0
    ? await sql(
      `insert into bot_settings (stage, requirements) values ($1, $2::jsonb)
       on conflict (stage) do nothing returning requirements, version, updated_at`,
      [stage, JSON.stringify(requirements)],
    )
    : await sql(
      `update bot_settings set requirements = $2::jsonb, version = version + 1, updated_at = now()
       where stage = $1 and version = $3 returning requirements, version, updated_at`,
      [stage, JSON.stringify(requirements), version],
    );
  if (!row) throw Object.assign(new Error("Another family member changed the settings. Reload before saving."), { status: 409 });
  return formatSettings(row);
}
