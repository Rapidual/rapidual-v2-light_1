-- Undoes 0103. Audit rows and closed statements are deleted. Stores, products, hours, and the partner ledger stay.
drop function if exists public.retailer_closed_statements(uuid), public.retailer_close_statement(uuid, date, date),
  public.retailer_statement(uuid, date, date), public.retailer_oos_apply(uuid, uuid), public.retailer_oos_plan(uuid, uuid),
  public.retailer_ingest_barcodes(uuid, jsonb), public.retailer_ingest_catalog(uuid, jsonb),
  public.retailer_store_open_at(uuid, timestamptz), public.retailer_apply_holidays(uuid), public.retailer_set_hours(uuid, jsonb),
  public.retailer_onboard(uuid, text, text, text, text, text, text, text, text, double precision, double precision, jsonb, text, text),
  public.retailer_ops();
drop table if exists private.retailer_statements;
drop table if exists private.retailer_ops_events;
drop function if exists private.retailer_ledger_store(text), private.retailer_oos_qty(public.shop_order_items),
  private.retailer_write_hours(uuid, jsonb), private.retailer_apply_holidays(uuid), private.retailer_note(text, uuid, uuid, jsonb),
  private.retailer_ops_store(uuid), private.retailer_ops_need(), private.keep_retailer_ops();
delete from public.app_settings where key = 'retailer_ops';
