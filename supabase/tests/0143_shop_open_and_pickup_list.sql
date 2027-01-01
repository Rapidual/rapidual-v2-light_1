-- pgTAP for migration 0143. A branch that hasn't opened isn't offered, and the driver sees what to collect. Local database only.
begin;
select no_plan();
select matches(pg_get_functiondef('public.same_day_branches(uuid, uuid, jsonb, boolean)'::regprocedure), 'time >= h.opens', 'a branch that hasn''t opened is left out');
select matches(pg_get_functiondef('private.make_same_day_stops(uuid)'::regprocedure), 'shop_order_items', 'pickup notes list what to collect');
select matches(pg_get_functiondef('private.make_same_day_stops(uuid)'::regprocedure), 'coalesce\(s.pickup_notes, c.pickup_help\)', 'and still the branch''s own pickup note');

\ir 0143_rollback_body.sqlinc
select ok(position('time >= h.opens' in pg_get_functiondef('public.same_day_branches(uuid, uuid, jsonb, boolean)'::regprocedure)) = 0, 'undo puts opening time back');
select ok(position('shop_order_items' in pg_get_functiondef('private.make_same_day_stops(uuid)'::regprocedure)) = 0, 'and the item list');
\ir 0143_apply_body.sqlinc
select matches(pg_get_functiondef('public.same_day_branches(uuid, uuid, jsonb, boolean)'::regprocedure), 'time >= h.opens', 'and applying it again puts both back');
select matches(pg_get_functiondef('private.make_same_day_stops(uuid)'::regprocedure), 'shop_order_items', 'including the item list');
select * from finish();
rollback;
