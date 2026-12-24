import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { getIdentity, ingestTokens } from "#lookbook-platform";
import { sql, transaction } from "#lookbook-db";

const MAX_FAMILY_MEMBERS = 20;
const MAX_INVITES_PER_DAY = 10;
const INVITE_LIFETIME_HOURS = 72;
const SESSION_LIFETIME_SECONDS = 180 * 24 * 60 * 60;
const SESSION_COOKIE = "__Host-greek-villas-family";
const SIGNED_OUT = "signed-out";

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
  return (request.headers.get("cookie") || "").split(";")
    .map(part => part.trim()).find(part => part.startsWith(SESSION_COOKIE + "="))?.slice(SESSION_COOKIE.length + 1);
}

function cookie(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export async function viewerAccess(request, { requireFamilyAccess = false } = {}) {
  const platformIdentity = await getIdentity(request);
  const stage = platformIdentity.verified && platformIdentity.stage === "preview" ? "preview" : "production";
  const ownerIdentity = isAdmin(platformIdentity) ? platformIdentity : null;
  const cookieValue = sessionCookie(request);
  // Honor the browser's sign-out even if the platform supplies a person on every request.
  const returnToken = /^signed-out\.([A-Za-z0-9_-]{43})$/.exec(cookieValue ?? "")?.[1];
  const signedOut = cookieValue === SIGNED_OUT || returnToken || (requireFamilyAccess && platformIdentity.simulated);
  let identity = signedOut && platformIdentity.kind === "person"
    ? { verified: false } : platformIdentity;
  let admin = Boolean(ownerIdentity && identity.verified);
  let family = admin;
  if (!family && identity.verified && identity.kind === "person") {
    const [member] = await sql("select role from family_members where stage = $1 and account_sub = $2", [stage, identity.sub]);
    family = Boolean(member);
  }
  let sessionToken;
  if (identity.kind !== "key" && /^[A-Za-z0-9_-]{43}$/.test(cookieValue ?? "")) {
    const [session] = await sql(
      `select m.account_sub, m.display_name, m.role from family_sessions s join family_members m
       on m.stage = s.stage and m.account_sub = s.account_sub
       where s.stage = $1 and s.token_hash = $2 and s.expires_at > now()`,
      [stage, tokenHash(cookieValue)],
    );
    if (session && (!family || session.account_sub === identity.sub)) {
      sessionToken = cookieValue;
      if (!family) identity = { verified: true, kind: "person", sub: session.account_sub, name: session.display_name };
      family = true;
      admin ||= session.role === "admin";
    }
  }
  const tokens = configuredIngestTokens();
  const validToken = tokens.some(token => matchesToken(suppliedToken(request), token));
  const scout = Boolean(identity.verified && identity.kind === "key" && validToken);
  return { identity, ownerIdentity, stage, admin, family, scout, validToken, sessionToken, returnToken, ingestConfigured: tokens.length > 0 };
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
  if (access.sessionToken && access.admin) {
    await sql("delete from family_sessions where stage = $1 and token_hash = $2",
      [access.stage, tokenHash(access.sessionToken)]);
  } else if (access.sessionToken) {
    // Invalidate the session. A separate, non-login proof lets this browser
    // reuse its own unexpired invitation without trusting a display name.
    const proof = randomBytes(32).toString("base64url");
    const [previous] = await sql(
      `update family_sessions set token_hash = $3, expires_at = $4
       where stage = $1 and token_hash = $2 returning account_sub`,
      [access.stage, tokenHash(access.sessionToken), "return:" + tokenHash(proof),
        new Date(Date.now() + INVITE_LIFETIME_HOURS * 3600000)]);
    if (previous) return cookie(`${SIGNED_OUT}.${proof}`, SESSION_LIFETIME_SECONDS);
  }
  return cookie(SIGNED_OUT, SESSION_LIFETIME_SECONDS);
}

// The owner establishes an app session while authenticated by the private app
// gate. That session remains valid when the gallery becomes public.
export async function createOwnerSession(access) {
  const identity = access.ownerIdentity;
  if (!identity) throw accessError("Sign in as the configured app administrator.");
  return transaction(async query => {
    await query("lock table family_invites in share row exclusive mode");
    await query(
      `insert into family_members (stage, account_sub, display_name, role) values ($1,$2,$3,'admin')
       on conflict (stage, account_sub) do update set role = 'admin'`,
      [access.stage, identity.sub, identity.name?.trim().slice(0, 50) || "Family administrator"],
    );
    return issueFamilySession(query, access.stage, identity.sub);
  });
}

export async function familyInviteRecipients(access) {
  if (!access.admin) throw accessError("Only the family administrator can invite members.");
  return sql(
    `select p.id, p.name from profiles p left join family_members m
     on m.stage = p.stage and m.account_sub = p.owner_sub and m.role = 'member'
     where p.stage = $1 and (m.account_sub is not null or (p.owner_sub = $2 and not p.is_primary))
     order by p.name, p.id`,
    [access.stage, access.identity.sub],
  );
}

export async function activeFamilyInvites(access) {
  if (!access.admin) throw accessError("Only the family administrator can manage invitations.");
  return sql(
    `select i.token_hash as id, i.created_at, i.expires_at, i.redeemed_at, case when g.token_hash is not null then
       (select count(*) from family_group_joins j where j.stage = i.stage and j.token_hash = i.token_hash)
       end as joined_count, coalesce(p.name, m.display_name) as name
     from family_invites i left join family_group_invites g on g.stage = i.stage and g.token_hash = i.token_hash
     left join family_members m on m.stage = i.stage and m.account_sub = i.redeemed_by
     left join profiles p on p.stage = i.stage and p.id = i.profile_id
     where i.stage = $1 and i.expires_at > now() order by i.created_at desc`, [access.stage]);
}

export async function revokeFamilyInvite(access, id) {
  if (!access.admin) throw accessError("Only the family administrator can revoke invitations.");
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) throw accessError("Invalid invitation.", 400);
  await sql("update family_invites set expires_at = now() where stage = $1 and token_hash = $2 and expires_at > now()",
    [access.stage, id]);
}

export async function createFamilyInvite(access, profileId, group = false) {
  if (group && profileId != null) throw accessError("Group links can only invite new members.", 400);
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
    if (group) {
      await query("insert into family_group_invites (stage, token_hash) values ($1,$2)", [access.stage, tokenHash(code)]);
    }
    return { code, expiresAt, id: tokenHash(code) };
  });
}

export async function redeemFamilyInvite(access, code, name, { guest = false } = {}) {
  if (access.identity.kind === "key") throw accessError("Scouts cannot redeem family invitations.");
  if (access.family) throw accessError("This browser already has family access. Open the invitation on the recipient's device.", 409);
  if (typeof code !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(code.trim())) {
    throw accessError("Enter a valid family invitation code.", 400);
  }
  return transaction(async query => {
    // Serialize redemption and enforce the membership limit for either type of link.
    await query("lock table family_invites in share row exclusive mode");
    const hash = tokenHash(code.trim());
    const [invite] = await query(
      `select * from family_invites where stage = $1 and token_hash = $2
       and expires_at > now() for update`,
      [access.stage, hash],
    );
    // Legacy unlimited links are deliberately no longer redeemable.
    const invalid = () => accessError("This invite was used, expired or revoked. Ask Ronan for a new link to your profile.");
    if (!invite) throw invalid();
    const [group] = await query("select 1 from family_group_invites where stage = $1 and token_hash = $2", [access.stage, hash]);
    if (access.returnToken) {
      const [proof] = await query(
        `delete from family_sessions where stage = $1 and token_hash = $2 and expires_at > now()
         and (account_sub = $3 or account_sub in (select account_sub from family_group_joins where stage = $1 and token_hash = $4)) returning account_sub`,
        [access.stage, "return:" + tokenHash(access.returnToken), invite.redeemed_by, hash]);
      if (proof) return { joined: true, session: await issueFamilySession(query, access.stage, proof.account_sub) };
    }
    if (invite.redeemed_at) throw invalid();
    const { target_account: targetAccount, profile_id: profileId, created_by: createdBy } = invite;
    const signedPerson = access.identity.verified && access.identity.kind === "person";
    const sub = targetAccount || (signedPerson ? access.identity.sub : `family:${randomUUID()}`);
    let displayName = guest ? "Guest" : typeof name === "string" ? name.trim() : "";
    if (signedPerson && !displayName) displayName = access.identity.name?.trim().slice(0, 50) || "";
    if (targetAccount) {
      const [member] = await query("select display_name from family_members where stage = $1 and account_sub = $2 and role = 'member'",
        [access.stage, sub]);
      if (!member) throw accessError("This family account is no longer available.", 409);
    } else {
      const [count] = await query("select count(*) as count from family_members where stage = $1", [access.stage]);
      if (Number(count.count) >= MAX_FAMILY_MEMBERS) throw accessError("The family account limit has been reached.", 429);
    }
    if (profileId && !targetAccount) {
      const [assigned] = await query(
        `update profiles set owner_sub = $3
         where stage = $1 and id = $2 and owner_sub = $4 and not is_primary returning name`,
        [access.stage, profileId, sub, createdBy],
      );
      if (!assigned) throw accessError("This profile is no longer available. Ask for a new invitation.", 409);
      displayName = assigned.name;
    }
    if (!targetAccount) {
      if (!displayName || displayName.length > 50 || displayName.includes("\0")) {
        throw accessError("Enter your name to join the family.", 400);
      }
      if (!guest && !profileId) {
        const names = await query(
          `select display_name as name from family_members where stage = $1
           union all select name from profiles where stage = $1`, [access.stage]);
        const normalize = value => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
        if (names.some(row => normalize(row.name) === normalize(displayName))) {
          throw accessError("That name is taken. Ask Ronan for a link to your profile or use a different name.", 409);
        }
      }
      await query(
        "insert into family_members (stage, account_sub, display_name) values ($1,$2,$3)",
        [access.stage, sub, displayName],
      );
    }
    await query(
      group
        ? "insert into family_group_joins (stage, token_hash, account_sub) values ($1,$2,$3)"
        : "update family_invites set redeemed_by = $3, redeemed_at = now() where stage = $1 and token_hash = $2",
      [access.stage, hash, sub],
    );
    const session = await issueFamilySession(query, access.stage, sub);
    return { joined: true, session };
  });
}
