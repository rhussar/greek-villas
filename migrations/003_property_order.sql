alter table properties add column if not exists sort_order integer;

update properties set sort_order = 1 where slug = 'blue-wave' and sort_order is null;
update properties set sort_order = 2 where slug = 'agkairia' and sort_order is null;
update properties set sort_order = 3 where slug = 'kamari' and sort_order is null;
update properties set sort_order = 4 where slug = 'drios' and sort_order is null;
