import { randomUUID } from "node:crypto";
import { sql, transaction } from "#lookbook-db";

const MAX_PROFILES = 24;
const MAX_PROFILES_PER_ACCOUNT = 6;

export function publicProfile(row) {
  return { id: row.id, name: row.name, photo: row.photo_id ? `/api/profiles?photo=${row.photo_id}` : null, colorIndex: row.color_index };
}

function viewerProfile(row, identity) {
  const canManage = row.owner_sub === identity.sub;
  return { ...publicProfile(row), canManage, canInvite: (canManage && !row.is_primary) || Boolean(row.is_member) };
}

async function checkProfileLimit(query, stage, sub) {
  const [counts] = await query(
    "select count(*) as total, count(*) filter (where owner_sub = $2) as owned from profiles where stage = $1",
    [stage, sub],
  );
  return Number(counts.total) < MAX_PROFILES && Number(counts.owned) < MAX_PROFILES_PER_ACCOUNT;
}

export async function profilesFor(identity, stage) {
  if (identity.kind !== "person") return [];
  const args = [stage, identity.sub];
  const name = identity.name?.trim().slice(0, 50) || "Family member";
  const list = (query = sql) => query(
    `select id, name, photo_id, color_index, owner_sub, is_primary,
       exists(select 1 from family_members m where m.stage = profiles.stage and m.account_sub = profiles.owner_sub and m.role = 'member') as is_member
     from profiles
     where stage = $1
     order by (owner_sub = $2) desc nulls last, is_primary desc, created_at, id`, args);
  let rows = await list();
  if (!rows.some(profile => profile.owner_sub === identity.sub)) {
    rows = await transaction(async query => {
      await query("lock table profiles in share row exclusive mode");
      const current = await list(query);
      if (current.some(profile => profile.owner_sub === identity.sub)
        || !(await checkProfileLimit(query, stage, identity.sub))) return current;
      await query(`insert into profiles (stage, owner_sub, id, name, is_primary)
                   values ($1, $2, $3, $4, true) on conflict do nothing`, [...args, randomUUID(), name]);
      return list(query);
    });
  }
  return rows.map(row => viewerProfile(row, identity));
}

export async function ownsProfile(identity, stage, profileId) {
  if (typeof profileId !== "string") return false;
  const [row] = await sql("select 1 from profiles where stage = $1 and id = $2 and owner_sub = $3",
    [stage, profileId, identity.sub]);
  return Boolean(row);
}

export async function saveProfile(identity, stage, body) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 50 || name.includes("\0")) {
    throw Object.assign(new Error("Enter a name up to 50 characters."), { status: 400 });
  }
  let bytes = null;
  if (body.photo != null) {
    const match = typeof body.photo === "string" && body.photo.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
    if (match && match[1].length < 200000) bytes = Buffer.from(match[1], "base64");
    if (!bytes || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) {
      throw Object.assign(new Error("Choose a valid profile picture."), { status: 400 });
    }
  }
  const photoId = bytes ? randomUUID() : null;
  const [row] = body.id == null
    ? await transaction(async query => {
      await query("lock table profiles in share row exclusive mode");
      if (!(await checkProfileLimit(query, stage, identity.sub))) {
        throw Object.assign(new Error("The family profile limit has been reached."), { status: 429 });
      }
      return query(`insert into profiles (stage, owner_sub, id, name, photo_id, photo)
                    values ($1,$2,$3,$4,$5,$6) returning id,name,photo_id,color_index,owner_sub,is_primary`,
        [stage, identity.sub, randomUUID(), name, photoId, bytes]);
    })
    : await sql(`update profiles set name = $3,
                 photo_id = case when $6 then $4 else photo_id end,
                 photo = case when $6 then $5 else photo end
                 where stage = $1 and id = $2 and owner_sub = $7 returning id,name,photo_id,color_index,owner_sub,is_primary`,
                [stage, body.id, name, photoId, bytes, body.photo !== undefined, identity.sub]);
  if (!row) throw Object.assign(new Error("Profile unavailable."), { status: 403 });
  return viewerProfile(row, identity);
}

export async function profilePhoto(stage, photoId) {
  const [row] = await sql("select photo from profiles where stage = $1 and photo_id = $2", [stage, photoId]);
  if (!row) return new Response(null, { status: 404 });
  return new Response(row.photo, { headers: {
    "content-type": "image/jpeg", "x-content-type-options": "nosniff", "cache-control": "private, no-store",
  } });
}
