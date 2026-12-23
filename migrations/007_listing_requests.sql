create table if not exists listing_requests (
  id text primary key,
  stage text not null,
  listing_url text not null,
  listing_key text not null,
  created_at timestamptz not null default now(),
  property_slug text references properties(slug) on delete cascade,
  unique (stage, listing_key)
);
