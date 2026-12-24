create table if not exists family_access_requests (
  stage text not null,
  id text not null,
  phone_key text not null,
  sent boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (stage, id),
  unique (stage, phone_key)
);
