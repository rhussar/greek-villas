create table profiles (
  stage text not null,
  id text not null,
  owner_sub text,
  is_primary boolean not null default false,
  name text not null check (char_length(name) between 1 and 50),
  photo_id text unique,
  photo bytea,
  created_at timestamptz not null default now(),
  primary key (stage, id)
);
create unique index primary_profile on profiles (stage, owner_sub) where is_primary;

-- These votes predate profiles. Preserve them without guessing their author.
insert into profiles (stage, id, name)
  select distinct stage, 'family', 'Family' from reactions;
alter table reactions drop constraint reactions_pkey;
alter table reactions add column profile_id text not null default 'family';
alter table reactions alter column profile_id drop default;
alter table reactions add primary key (slug, stage, profile_id);
alter table reactions add foreign key (stage, profile_id) references profiles (stage, id);
