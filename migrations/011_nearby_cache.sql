create table if not exists nearby_cache (
  slug text primary key references properties(slug) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  payload jsonb not null,
  fetched_at timestamptz not null default now()
);
