create table if not exists family_members (
  stage text not null,
  account_sub text not null,
  display_name text not null,
  role text not null default 'member' check (role in ('member', 'admin')),
  joined_at timestamptz not null default now(),
  primary key (stage, account_sub)
);

create table if not exists family_invites (
  stage text not null,
  token_hash text not null,
  created_by text not null,
  profile_id text,
  target_account text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  redeemed_by text,
  redeemed_at timestamptz,
  primary key (stage, token_hash)
);

create table if not exists family_sessions (
  stage text not null,
  token_hash text not null,
  account_sub text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (stage, token_hash),
  foreign key (stage, account_sub) references family_members(stage, account_sub) on delete cascade
);

alter table listing_requests add column if not exists requested_by text;
create index if not exists listing_requests_account_created
  on listing_requests (stage, requested_by, created_at);
