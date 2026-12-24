create table if not exists family_invitation_links (
  stage text not null,
  token_hash text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  primary key (stage, token_hash)
);
