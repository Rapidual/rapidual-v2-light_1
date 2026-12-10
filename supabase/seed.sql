-- Rapidual demo seed.
-- Geography for the Orange County map, plus sample wardrobe suggestions.
-- There are no subscription plans. Route utilization, subscriber counts, and
-- parcel stops are left at 0 — these rows are not live operations data.
-- Impact is not seeded. Bags, miles, and CO2 come from counted orders and
-- route_day_distances. Migration 0006 inserts the WashHQ depot with null coordinates.

insert into routes (id, name, city, service_day, load_type, utilization, active_subscribers, parcel_stops, path) values
  ('oc-irvine-north','OC · Irvine North','Irvine',2,'dual',0,0,0,
    '[{"lat":33.6846,"lng":-117.8265},{"lat":33.6921,"lng":-117.8112},{"lat":33.7016,"lng":-117.7989},{"lat":33.7104,"lng":-117.8203}]'),
  ('oc-santaana-central','OC · Santa Ana Central','Santa Ana',3,'dual',0,0,0,
    '[{"lat":33.7455,"lng":-117.8677},{"lat":33.7512,"lng":-117.8541},{"lat":33.7398,"lng":-117.8423},{"lat":33.7321,"lng":-117.8602}]'),
  ('oc-tustin-legacy','OC · Tustin Legacy','Tustin',4,'laundry',0,0,0,
    '[{"lat":33.7458,"lng":-117.8261},{"lat":33.7361,"lng":-117.8157},{"lat":33.7287,"lng":-117.8294}]'),
  ('oc-newport-coast','OC · Newport Coast','Newport Beach',5,'dual',0,0,0,
    '[{"lat":33.6189,"lng":-117.9298},{"lat":33.6102,"lng":-117.9081},{"lat":33.6024,"lng":-117.8889}]'),
  ('oc-costamesa-westside','OC · Costa Mesa Westside','Costa Mesa',1,'dual',0,0,0,
    '[{"lat":33.6411,"lng":-117.9187},{"lat":33.6498,"lng":-117.9043},{"lat":33.6359,"lng":-117.8966}]')
on conflict (id) do update set
  name = excluded.name,
  city = excluded.city,
  service_day = excluded.service_day,
  load_type = excluded.load_type,
  utilization = excluded.utilization,
  active_subscribers = excluded.active_subscribers,
  parcel_stops = excluded.parcel_stops,
  path = excluded.path;

-- Demo wardrobe suggestions (not a live catalog and not a subscription perk).
insert into wardrobe_items (title, reason, category, partner, price_from) values
  ('Everyday Crew Tees (5-pack)','You wash basics most weeks','basics','Target',24.00),
  ('Wrinkle-resist Chinos','Pairs with your hang-dry preference','bottoms','Costco',34.00),
  ('Hypoallergenic Detergent Refill','Matches your detergent setting','care','Walmart',18.00),
  ('Performance Quarter-Zip','Cooler OC evenings ahead','outerwear','Best Buy',58.00);
