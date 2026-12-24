import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { getIdentity, ingestTokens } from "#lookbook-platform";
import { sql, transaction } from "#lookbook-db";

const MAX_FAMILY_MEMBERS = 20;
const MAX_INVITES_PER_DAY = 10;
const INVITE_LIFETIME_HOURS = 72;
const SESSION_LIFETIME_SECONDS = 180 * 24 * 60 * 60;
const SESSION_COOKIE = "__Host-greek-villas-family";

function isAdmin(identity) {
  if (!identity.verified || identity.kind !== "person") return false;
  if (identity.admin === true) return true;
  if (identity.simulated && !process.env.CURSOR_APP_ID && !process.env.VERCEL) return true;
  const admins = (process.env.GREEK_VILLAS_ADMIN_IDENTITIES || "")
    .split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  return admins.includes(identity.sub.toLowerCase())
    || (identity.emailVerified && admins.includes(identity.email.toLowerCase()));
}

export function configuredIngestTokens() {
  return ingestTokens()
    .map(value => value?.trim()).filter(Boolean);
}

function matchesToken(provided, expected) {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function suppliedToken(request) {
  const header = request.headers.get("x-ingest-token");
  if (header != null) return header.trim();
  return request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1].trim() || "";
}

function tokenHash(code) {
  return createHash("sha256").update(code).digest("hex");
}

function sessionCookie(request) {
  const value = (request.headers.get("cookie") || "").split(";")
    .map(part => part.trim()).find(part => part.startsWith(SESSION_COOKIE + "="))?.slice(SESSION_COOKIE.length + 1);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

function cookie(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export async function viewerAccess(request) {
  let identity = await getIdentity(request);
  const stage = identity.verified && identity.stage === "preview" ? "preview" : "production";
  let admin = isAdmin(identity);
  let family = admin;
  if (!family && identity.verified && identity.kind === "person") {
    const [member] = await sql("select role from family_members where stage = $1 and account_sub = $2", [stage, identity.sub]);
    family = Boolean(member);
  }
  let sessionToken;
  if (identity.kind !== "key") {
    sessionToken = sessionCookie(request);
    if (sessionToken) {
      const [session] = await sql(
        `select m.account_sub, m.display_name, m.role from family_sessions s join family_members m
         on m.stage = s.stage and m.account_sub = s.account_sub
         where s.stage = $1 and s.token_hash = $2 and s.expires_at > now()`,
        [stage, tokenHash(sessionToken)],
      );
      if (session && (!family || session.account_sub === identity.sub)) {
        if (!family) identity = { verified: true, kind: "person", sub: session.account_sub, name: session.display_name };
        family = true;
        admin ||= session.role === "admin";
      } else sessionToken = undefined;
    }
  }
  const tokens = configuredIngestTokens();
  const validToken = tokens.some(token => matchesToken(suppliedToken(request), token));
  const scout = Boolean(identity.verified && identity.kind === "key" && validToken);
  return { identity, stage, admin, family, scout, validToken, sessionToken, ingestConfigured: tokens.length > 0 };
}

function accessError(message, status = 403) {
  return Object.assign(new Error(message), { status });
}

async function issueFamilySession(query, stage, sub) {
  await query("delete from family_sessions where stage = $1 and account_sub = $2 and expires_at <= now()", [stage, sub]);
  // Keep at most five active devices signed in per family member.
  await query(
    `delete from family_sessions where stage = $1 and account_sub = $2 and token_hash in (
       select token_hash from family_sessions where stage = $1 and account_sub = $2
       order by created_at desc, token_hash limit 2147483647 offset 4
     )`, [stage, sub],
  );
  const token = randomBytes(32).toString("base64url");
  await query(
    "insert into family_sessions (stage, token_hash, account_sub, expires_at) values ($1,$2,$3,$4)",
    [stage, tokenHash(token), sub, new Date(Date.now() + SESSION_LIFETIME_SECONDS * 1000)],
  );
  return cookie(token, SESSION_LIFETIME_SECONDS);
}

export async function signOutFamily(access) {
  if (access.sessionToken) {
    await sql("delete from family_sessions where stage = $1 and token_hash = $2",
      [access.stage, tokenHash(access.sessionToken)]);
  }
  return cookie("", 0);
}

// The owner establishes an app session while authenticated by the private app
// gate. That session remains valid when the gallery becomes public.
export async function createOwnerSession(access) {
  if (!isAdmin(access.identity)) throw accessError("Sign in as the configured app administrator.");
  return transaction(async query => {
    await query("lock table family_invites in share row exclusive mode");
    await query(
      `insert into family_members (stage, account_sub, display_name, role) values ($1,$2,$3,'admin')
       on conflict (stage, account_sub) do update set role = 'admin'`,
      [access.stage, access.identity.sub, access.identity.name?.trim().slice(0, 50) || "Family administrator"],
    );
    return issueFamilySession(query, access.stage, access.identity.sub);
  });
}

export async function createFamilyInvite(access, profileId) {
  if (!access.admin) throw accessError("Only the family administrator can invite members.");
  return transaction(async query => {
    await query("lock table family_invites in share row exclusive mode");
    const [limit] = await query(
      `select count(*) as count from family_invites
       where stage = $1 and created_at >= now() - interval '24 hours'`,
      [access.stage],
    );
    if (Number(limit.count) >= MAX_INVITES_PER_DAY) throw accessError("Daily invitation limit reached. Try again tomorrow.", 429);

    let targetAccount = null;
    if (profileId != null) {
      if (typeof profileId !== "string") throw accessError("Choose a valid profile.", 400);
      const [profile] = await query(
        `select p.owner_sub, p.is_primary, m.account_sub as member
         from profiles p left join family_members m on m.stage = p.stage and m.account_sub = p.owner_sub and m.role = 'member'
         where p.stage = $1 and p.id = $2`,
        [access.stage, profileId],
      );
      if (!profile || (!profile.member && (profile.owner_sub !== access.identity.sub || profile.is_primary))) {
        throw accessError("Choose a profile you created for another family member or an existing invited member.", 400);
      }
      targetAccount = profile.member;
    }

    const code = randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + INVITE_LIFETIME_HOURS * 60 * 60 * 1000);
    await query(
      "insert into family_invites (stage, token_hash, created_by, profile_id, target_account, expires_at) values ($1,$2,$3,$4,$5,$6)",
      [access.stage, tokenHash(code), access.identity.sub, profileId ?? null, targetAccount, expiresAt],
    );
    return { code, expiresAt };
  });
}

export async function redeemFamilyInvite(access, code, name, { guest = false } = {}) {
  if (access.identity.kind === "key") throw accessError("Scouts cannot redeem family invitations.");
  if (access.family) throw accessError("This browser already has family access. Open the invitation on the recipient's device.", 409);
  if (typeof code !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(code.trim())) {
    throw accessError("Enter a valid family invitation code.", 400);
  }
  return transaction(async query => {
    // Serialize redemption, including membership limits, and consume each code once.
    await query("lock table family_invites in share row exclusive mode");
    const [invite] = await query(
      `select * from family_invites where stage = $1 and token_hash = $2
       and redeemed_at is null and expires_at > now()`,
      [access.stage, tokenHash(code.trim())],
    );
    if (!invite) throw accessError("This invitation has expired or was already used.", 403);
    const signedPerson = access.identity.verified && access.identity.kind === "person";
    const sub = invite.target_account || (signedPerson ? access.identity.sub : `family:${randomUUID()}`);
    let displayName = guest ? "Guest" : typeof name === "string" ? name.trim() : "";
    if (signedPerson && !displayName) displayName = access.identity.name?.trim().slice(0, 50) || "";
    if (invite.target_account) {
      const [member] = await query("select display_name from family_members where stage = $1 and account_sub = $2 and role = 'member'",
        [access.stage, sub]);
      if (!member) throw accessError("This family account is no longer available.", 409);
    } else {
      const [count] = await query("select count(*) as count from family_members where stage = $1", [access.stage]);
      if (Number(count.count) >= MAX_FAMILY_MEMBERS) throw accessError("The family account limit has been reached.", 429);
    }
    if (invite.profile_id && !invite.target_account) {
      const [assigned] = await query(
        `update profiles set owner_sub = $3
         where stage = $1 and id = $2 and owner_sub = $4 and not is_primary returning name`,
        [access.stage, invite.profile_id, sub, invite.created_by],
      );
      if (!assigned) throw accessError("This profile is no longer available. Ask for a new invitation.", 409);
      displayName = assigned.name;
    }
    if (!invite.target_account) {
      if (!displayName || displayName.length > 50 || displayName.includes("\0")) {
        throw accessError("Enter your name to join the family.", 400);
      }
      await query(
        "insert into family_members (stage, account_sub, display_name) values ($1,$2,$3)",
        [access.stage, sub, displayName],
      );
    }
    await query(
      "update family_invites set redeemed_by = $3, redeemed_at = now() where stage = $1 and token_hash = $2",
      [access.stage, tokenHash(code.trim()), sub],
    );
    const session = await issueFamilySession(query, access.stage, sub);
    return { joined: true, session };
  });
}
