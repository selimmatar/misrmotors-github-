-- APPLIED 2026-12-27 (owner approved). Printing no longer moves a permit on (owner, 2026-12-27): the 6 permits that
-- were marked PRINTED without warehouse preparation go back to DRAFT (waiting for the warehouse). Nothing else on
-- them changes (printed_at is kept); one workflow_events line per permit records the move.
with moved as (
  update delivery_permits set status = 'DRAFT', updated_at = now()
  where status = 'PRINTED' and allocated_at is null
    and permit_no in ('3566','3567','3568','3569','3570','DP-3571')
  returning permit_id, permit_no, status
), logged as (
  insert into workflow_events (entity_type, entity_id, event_type, old_value, new_value, performed_by, notes)
  select 'DELIVERY_PERMIT', permit_id, 'STATUS_CHANGED', 'PRINTED', 'DRAFT', null,
         'Printing no longer moves a permit on (owner, 2026-12-27): back to waiting for the warehouse'
  from moved returning entity_id
)
select m.permit_no, m.status, (select count(*) from logged) as history_lines from moved m order by m.permit_no;
