create table if not exists bot_settings (
  stage text primary key,
  requirements jsonb not null,
  version integer not null default 1,
  updated_at timestamptz not null default now()
);
