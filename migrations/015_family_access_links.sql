create table if not exists family_access_links (
  stage text primary key,
  token_hash text not null
);
