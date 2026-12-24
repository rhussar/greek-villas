alter table reactions add column if not exists comment text not null default ''
  check (char_length(comment) <= 500);
