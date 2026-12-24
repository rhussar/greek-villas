import { createHash, randomUUID } from "node:crypto";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import { sql, transaction } from "#lookbook-db";
import { propertySlugFromPath } from "./property-page.js";

function requestError(message, status) {
  return Object.assign(new Error(message), { status });
}

export async function requestFamilyAccess(stage, body, notify) {
  if (!notify) throw requestError("Access requests are temporarily unavailable.", 503);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 50 || /[\r\n\0]/.test(name)) {
    throw requestError("Enter your name.", 400);
  }
  const number = typeof body.phone === "string" && body.phone.length <= 40
    ? parsePhoneNumberFromString(body.phone, { defaultCountry: "US", extract: false })
    : null;
  if (!number?.isValid() || number.ext) {
    throw requestError("Enter a valid phone number.", 400);
  }
  const slug = propertySlugFromPath(body.path);
  const phoneKey = createHash("sha256").update(number.number).digest("hex");
  const id = randomUUID();
  const now = Date.now();
  const reserved = await transaction(async query => {
    await query("lock table family_access_requests in share row exclusive mode");
    await query("delete from family_access_requests where stage = $1 and created_at <= $2",
      [stage, new Date(now - 24 * 60 * 60 * 1000)]);
    await query("delete from family_access_requests where stage = $1 and not sent and created_at <= $2",
      [stage, new Date(now - 5 * 60 * 1000)]);
    const [previous] = await query("select sent from family_access_requests where stage = $1 and phone_key = $2",
      [stage, phoneKey]);
    if (previous?.sent) return false;
    if (previous) throw requestError("Your request is still being sent. Try again in a moment.", 409);
    const [total] = await query("select count(*) as count from family_access_requests where stage = $1", [stage]);
    if (Number(total.count) >= 20) throw requestError("Too many requests today. Please try again tomorrow.", 429);
    await query("insert into family_access_requests (stage, id, phone_key) values ($1, $2, $3)",
      [stage, id, phoneKey]);
    return true;
  });
  if (!reserved) return;
  try {
    await notify({ name, phone: number.formatInternational(), path: slug ? `/property/${slug}` : null });
  } catch {
    await sql("delete from family_access_requests where stage = $1 and id = $2", [stage, id]);
    throw requestError("Couldn’t send your request. Please try again.", 503);
  }
  await sql("update family_access_requests set sent = true where stage = $1 and id = $2", [stage, id]);
}
