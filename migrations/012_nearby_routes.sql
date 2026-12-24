create table if not exists nearby_route_cache (
  slug text not null references properties(slug) on delete cascade,
  place text not null,
  mode text not null,
  origin_lat double precision not null,
  origin_lng double precision not null,
  destination_lat double precision not null,
  destination_lng double precision not null,
  payload jsonb not null,
  fetched_at timestamptz not null default now(),
  primary key (slug, place, mode)
);

create table if not exists nearby_route_rate (
  singleton boolean primary key check (singleton),
  available_at timestamptz not null
);
