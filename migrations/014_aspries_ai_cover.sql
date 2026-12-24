-- The agency identifies this image as its AI visualization, and the original has Content Credentials for AI generation.
-- https://www.engelvoelkers.com/gr/en/exposes/59928cc8-0f11-5746-95af-ba5ff9996afd
-- https://uploadcare.engelvoelkers.com/add39d9e-497c-437a-b2cc-453ce5460dad/
with confirmed as (
  select 'dd057e0232392726144a24d9ae5152c72d3c9c32ca8712571e9d38f8d2b39907' as media_id
), tagged_media as (
  update media m
  set ai_generated = true
  from confirmed c
  where m.id = c.media_id and not m.ai_generated
), corrected as (
  select p.slug, jsonb_agg(
    case when photo->>'src' in ('/api/media?id=' || media_id, '/api/media/' || media_id)
      and not (photo ? 'aiGenerated')
      then photo || '{"aiGenerated":true}'::jsonb
      else photo
    end order by position
  ) as photos
  from properties p cross join confirmed
  cross join lateral jsonb_array_elements(p.payload->'photos') with ordinality as image(photo, position)
  where p.slug = 'aspries-hillside-villa-paros'
  group by p.slug
)
update properties p
set payload = jsonb_set(p.payload, '{photos}', corrected.photos), updated_at = now()
from corrected
where p.slug = corrected.slug and p.payload->'photos' is distinct from corrected.photos;
