-- Room numbers identify distinct photographed rooms and repeat across matching angles.
-- Preserve any room identification or descriptive caption already provided by a scout.
with annotations (src, room_label, old_caption, description) as (
  values
    ('/photos/blue-wave/04.jpg', 'Bedroom #1', 'Bedroom with a painted wall niche', 'Painted wall niche and white ceiling beams'),
    ('/photos/blue-wave/05.jpg', 'Bedroom #2', 'Bedroom with a round wall mirror', 'Round wall mirror and pale blue door'),
    ('/photos/kamari/04.jpg', 'Bedroom #1', 'Bedroom with a beamed ceiling', 'Dark ceiling beams and terrace door'),
    ('/photos/kamari/31.jpg', 'Bedroom #1', 'Bedroom with a beamed ceiling', 'View toward the raised entry and en-suite'),
    ('/photos/kamari/32.jpg', 'Bedroom #1', 'Twin beds under dark beams', 'Double bed beside the dark stone shower enclosure'),
    ('/photos/kamari/33.jpg', 'Bedroom #1 en-suite', 'Stone bathroom with vessel sinks', 'Walk-in shower and double stone vanity'),
    ('/photos/kamari/34.jpg', 'Bedroom #1 en-suite', 'Bathroom vanity and stone wall', 'Double vanity looking through to the bedroom'),
    ('/photos/kamari/35.jpg', 'Bedroom #1', 'Bedroom with wardrobe and chair', 'Built-in wardrobe and chair by the terrace door'),
    ('/photos/kamari/36.jpg', 'Bedroom #1', 'Bedroom opening to the terrace', 'Double bed and doors opening to the terrace'),
    ('/photos/kamari/37.jpg', 'Bedroom #2', 'Bedroom with a stone floor', 'Grey bedding and a stone floor'),
    ('/photos/kamari/38.jpg', 'Bedroom #2', 'Bedroom with a beamed ceiling', 'View toward the white wardrobe and doorway'),
    ('/photos/drios/04.jpg', 'Bedroom #1', 'Bedroom with garden doors', 'Double bed and garden doors'),
    ('/photos/drios/05.jpg', 'Bathroom #1', 'Bathroom with a walk-in shower', 'Walk-in shower and vessel sink'),
    ('/photos/drios/15.jpg', 'Bedroom #2', 'Bedroom with a glass garden door', 'Single bed, wooden wardrobe and garden doors'),
    ('/photos/drios/16.jpg', 'Bedroom #2', 'Single bedroom with a wood wardrobe', 'Single bed beside the wooden wardrobe'),
    ('/photos/drios/17.jpg', 'Bedroom #2', 'Bedroom with a daybed and wardrobe', 'Closer view of the single bed and chest of drawers'),
    ('/photos/drios/18.jpg', 'Bathroom #1', 'Bathroom with a vessel sink', 'Vessel sink, round mirror and toilet'),
    ('/photos/drios/19.jpg', 'Bedroom #1', 'Bedroom with striped bedding', 'Double bed with striped throw and two windows'),
    ('/photos/drios/20.jpg', 'Bedroom #1', 'Bedroom with wardrobe and doorway', 'Reverse view toward the doorway and dresser')
)
update properties p
set payload = jsonb_set(p.payload, '{photos}', (
  select jsonb_agg(
    case
      when a.src is not null and not (photo.value ? 'roomLabel') then
        photo.value || jsonb_build_object('roomLabel', a.room_label) ||
        case when photo.value->>'caption' = a.old_caption
          then jsonb_build_object('caption', a.description)
          else '{}'::jsonb end
      else photo.value end
    order by photo.ordinality)
  from jsonb_array_elements(p.payload->'photos') with ordinality as photo(value, ordinality)
  left join annotations a on a.src = photo.value->>'src'
))
where p.slug in ('blue-wave', 'kamari', 'drios')
  and exists (
    select 1 from jsonb_array_elements(p.payload->'photos') as photo(value)
    join annotations a on a.src = photo.value->>'src'
    where not (photo.value ? 'roomLabel')
  );
