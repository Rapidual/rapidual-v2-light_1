-- Undoes 0132. Costs typed in Admin stay, in the table they were always in. What Stripe told us about its fees goes.
drop function if exists public.start_books(date), public.save_costs(date, integer, integer, integer, text), public.driver_tax_year(integer), public.money_export(date, text), public.money_board(date),
  private.books_ready(date), private.books_test(date), private.book_lines(date, date), private.route_profit(date, date), private.order_profit(date, date), private.stop_costs(date, date), private.fee_for(text, integer, date), private.cost_on(date), private.money_in();
drop table if exists private.stripe_facts, private.tax_limits;
comment on table public.tax_1099_rollups is 'Annual driver earnings rollup. meets_threshold is paid_cents >= 60000.';
delete from public.app_settings where key = 'books';
