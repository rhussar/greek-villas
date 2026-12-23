create table if not exists properties (
  slug text primary key,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists landmarks (
  island text primary key,
  places jsonb not null
);

create table if not exists reactions (
  slug text not null references properties(slug) on delete cascade,
  stage text not null default 'production',
  reaction text not null check (reaction in ('like', 'dislike')),
  updated_at timestamptz not null default now(),
  primary key (slug, stage)
);

create table if not exists media (
  id text primary key,
  content_type text not null,
  bytes bytea not null,
  created_at timestamptz not null default now()
);
