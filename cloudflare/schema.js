export const schema = `
create table if not exists properties (
  slug text primary key, payload text not null, sort_order integer,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create table if not exists landmarks (island text primary key, places text not null);
create table if not exists profiles (
  color_index integer primary key autoincrement, stage text not null, id text not null,
  owner_sub text, is_primary integer not null default 0, name text not null,
  photo_id text unique, photo blob,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  unique (stage, id)
);
create unique index if not exists primary_profile on profiles (stage, owner_sub) where is_primary;
create table if not exists reactions (
  slug text references properties(slug) on delete cascade, stage text not null,
  profile_id text not null, reaction text not null check (reaction in ('like','dislike')),
  comment text not null default '',
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (slug, stage, profile_id),
  foreign key (stage, profile_id) references profiles(stage, id)
);
create table if not exists media (
  id text primary key, content_type text not null, bytes blob not null, ai_generated integer not null default 0
);
create table if not exists family_members (
  stage text not null, account_sub text not null, display_name text not null,
  role text not null default 'member' check (role in ('admin','member')),
  primary key (stage, account_sub)
);
create table if not exists family_sessions (
  stage text not null, token_hash text not null, account_sub text not null, expires_at text not null,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (stage, token_hash),
  foreign key (stage, account_sub) references family_members(stage,account_sub) on delete cascade
);
create table if not exists family_invites (
  stage text not null, token_hash text not null, created_by text not null,
  profile_id text, target_account text, expires_at text not null, redeemed_by text, redeemed_at text,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (stage, token_hash)
);
create table if not exists family_group_invites (
  stage text not null, token_hash text not null,
  primary key (stage, token_hash),
  foreign key (stage, token_hash) references family_invites(stage, token_hash) on delete cascade
);
create table if not exists family_group_joins (
  stage text not null, token_hash text not null, account_sub text not null,
  primary key (stage, token_hash, account_sub),
  foreign key (stage, token_hash) references family_group_invites(stage, token_hash) on delete cascade
);
create table if not exists family_access_links (stage text primary key, token_hash text not null);
create table if not exists family_invitation_links (
  stage text not null, token_hash text not null, created_by text not null,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (stage, token_hash)
);
create table if not exists family_access_requests (
  stage text not null, id text not null, phone_key text not null, sent integer not null default 0,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (stage, id), unique (stage, phone_key)
);
create table if not exists listing_requests (
  id text primary key, stage text not null, listing_url text not null, listing_key text not null,
  property_slug text references properties(slug) on delete cascade, requested_by text,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  unique (stage, listing_key)
);
create table if not exists bot_settings (
  stage text primary key, requirements text not null, version integer not null default 1,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create table if not exists nearby_cache (
  slug text primary key references properties(slug) on delete cascade,
  lat real not null, lng real not null, payload text not null,
  fetched_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create table if not exists nearby_route_cache (
  slug text references properties(slug) on delete cascade, place text not null, mode text not null,
  origin_lat real not null, origin_lng real not null, destination_lat real not null, destination_lng real not null,
  payload text not null, fetched_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (slug, place, mode)
);
create table if not exists nearby_route_rate (singleton integer primary key check (singleton = 1), available_at integer not null);
create table if not exists migration_state (id integer primary key check (id = 1));
`;
