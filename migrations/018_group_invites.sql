create table if not exists family_group_invites (
  stage text not null, token_hash text not null,
  primary key (stage, token_hash),
  foreign key (stage, token_hash) references family_invites(stage, token_hash) on delete cascade
);
create table if not exists family_group_joins (
  stage text not null, token_hash text not null, account_sub text not null,
  primary key (stage, token_hash, account_sub),
  foreign key (stage, token_hash) references family_group_invites(stage, token_hash) on delete cascade
);
