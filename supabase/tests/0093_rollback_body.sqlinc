-- Undoes 0093. Barcodes, gift notes, and searches are deleted. Products, stock, and orders stay.
drop function if exists public.store_gift_notes(uuid), public.set_gift_note(uuid, text), public.set_product_stock(uuid, integer, text), public.store_pulse(uuid), public.store_demand(uuid),
  public.note_search(text, integer), public.shop_finds(double precision, double precision, integer), public.shop_today(text);
drop table if exists public.shop_gift_notes;
drop table if exists private.shop_searches;
drop index if exists public.products_barcode;
alter table public.products drop column if exists barcode;
