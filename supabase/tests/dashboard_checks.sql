-- Rerunnable checks for the dashboard data layer (spec section 8, tests 1, 2a and 3). Run the whole file through the
-- Supabase connector's execute_sql (or psql) after each migration, and again any time. Any failed check raises an
-- error, so the script fails loudly. The fixture uses run IDs starting 'test-dash-', brands starting 'Tz ', regions
-- 'TzR1'/'TzR2', PINs 900001 to 900003 and days between 2019-12 and 2020-03, so it never touches or sees live data.
-- Run cycles 900 to 902 are test-only numbers far above any real cycle. It is deleted at the start (in case an
-- earlier run was cut short) and at the end. No Blinkit requests.

create or replace function pg_temp.expect_error(q text, msg text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'expected an error from: %', q;
exception when others then
  if sqlerrm <> msg then
    raise exception 'wrong error from %: got "%", wanted "%"', q, sqlerrm, msg;
  end if;
end $$;

create or replace function pg_temp.near(a numeric, b numeric) returns boolean language sql as $$
  select coalesce(abs(a - b) < 0.000001, false)
$$;

delete from public.runs where run_id like 'test-dash-%';  -- its results go with it (on delete cascade)
delete from public.brand_aliases where alias_key = 'tz be minimalist';

-- Fixture (hand-computed expected values in the checks below refer to these rows).
-- test-dash-1 (cycle 901, top N 10): four searches in January 2020; test-dash-1b (cycle 901) has no rows and only
-- makes cycle 901 span 10 to 16 January (7 days). test-dash-top2 (cycle 902, top N 2): one search in February.
-- test-dash-prev (cycle 900, top N missing): one search in December 2019 (the period before January).
-- test-dash-sizes (cycle 902, top N 50): one search of 23 sizes, March 2020. test-dash-tr1 and test-dash-tr2
-- (cycle 902): four searches in April 2020 for the trend checks (a pair searched twice, a window running out).
insert into public.runs (run_id, status, top_n, cycle, started_at, pushed_at) values
  ('test-dash-1', 'done', 10, 901, '2020-01-10T09:00:00+05:30', '2020-01-20T00:00:00Z'),
  ('test-dash-1b', 'done', 10, 901, '2020-01-16T09:00:00+05:30', '2020-01-20T00:00:00Z'),
  ('test-dash-top2', 'done', 2, 902, '2020-02-10T09:00:00+05:30', '2020-02-11T00:00:00Z'),
  ('test-dash-prev', 'done', null, 900, '2019-12-20T09:00:00+05:30', '2019-12-21T00:00:00Z'),
  ('test-dash-sizes', 'done', 50, 902, '2020-03-01T09:00:00+05:30', '2020-03-02T00:00:00Z'),
  ('test-dash-tr1', 'done', 10, 902, '2020-04-01T09:00:00+05:30', '2020-04-04T00:00:00Z'),
  ('test-dash-tr2', 'done', 10, 902, '2020-04-03T09:00:00+05:30', '2020-04-13T00:00:00Z');

insert into public.brand_aliases (alias_key, brand) values ('tz be minimalist', 'Tz Minimalist');

insert into public.results (run_id, observed_at, keyword, region, pin_code, category, slot, brand, size,
                            selling_price_rs, mrp_rs, sponsored, offer, merchant_store_id, merchant_type)
select 'test-dash-1', t.obs::timestamptz, t.kw, t.region, t.pin, t.cat, t.slot, t.brand, t.size,
       t.price, t.mrp, t.sponsored, t.offer, t.store, t.mtype
from (values
  -- S1: pin 900001, kw1, 2020-01-10 10:00 India
  ('2020-01-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 1, 'Tz Alpha', '50 ml', 100, 125, true, 'Rs 25 OFF', 'tzs1', 'express'),
  ('2020-01-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 2, 'Tz Beta', '50 ml', 80, 100, false, null, 'tzs1', 'express'),
  ('2020-01-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 3, 'Tz Alpha', '100 ml', 180, 200, false, '10% off', 'tzs2', 'longtail'),
  ('2020-01-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 4, 'Tz Dot & Key', '2 x 50 ml', 150, 150, false, null, 'tzs2', 'longtail'),
  -- S2: pin 900001, kw2, 2020-01-10 10:05 India
  ('2020-01-10T10:05:00+05:30', 'tz kw2', 'TzR1', '900001', 'Tz C2', 1, 'Tz Beta', '30 ml', 60, 60, true, 'Rs 5 OFF', 'tzs1', 'express'),
  ('2020-01-10T10:05:00+05:30', 'tz kw2', 'TzR1', '900001', 'Tz C2', 2, 'Tz Alpha', '30 ml', 45, 50, false, null, 'tzs1', 'express'),
  ('2020-01-10T10:05:00+05:30', 'tz kw2', 'TzR1', '900001', 'Tz C2', 3, 'TZ DOT & KEY', '1 l', 500, 500, false, null, 'tzs3', 'super_longtail'),
  -- S3: pin 900002, kw1, 2020-01-14 00:30 India (= 2020-01-13 19:00 UTC: the India day is the 14th)
  ('2020-01-14T00:30:00+05:30', 'tz kw1', 'TzR1', '900002', 'Tz C1', 1, 'Tz Gamma', '50 ml', 70, 70, false, null, 'tzs4', 'express'),
  ('2020-01-14T00:30:00+05:30', 'tz kw1', 'TzR1', '900002', 'Tz C1', 2, 'Tz Alpha', '50 ml', 110, 125, true, null, 'tzs4', 'express'),
  ('2020-01-14T00:30:00+05:30', 'tz kw1', 'TzR1', '900002', 'Tz C1', 3, 'Tz Beta', 'pack of 3', 300, 300, false, '', 'tzs5', 'longtail'),
  -- S4: pin 900003, kw1, 2020-01-16 11:00 India
  ('2020-01-16T11:00:00+05:30', 'tz kw1', 'TzR2', '900003', 'Tz C1', 1, 'Tz Beta', '50 ml', 90, 100, true, '10% off', 'tzs6', 'express'),
  ('2020-01-16T11:00:00+05:30', 'tz kw1', 'TzR2', '900003', 'Tz C1', 2, 'Tz Dot & Key', '100 ml', 170, 170, false, null, 'tzs7', 'longtail'),
  ('2020-01-16T11:00:00+05:30', 'tz kw1', 'TzR2', '900003', 'Tz C1', 3, 'Tz Alpha', '100 ml', 190, 200, false, null, 'tzs6', 'express'),
  ('2020-01-16T11:00:00+05:30', 'tz kw1', 'TzR2', '900003', 'Tz C1', 4, 'Tz Minimalist', '1.5 kg', 600, 600, false, null, 'tzs7', 'longtail'),
  ('2020-01-16T11:00:00+05:30', 'tz kw1', 'TzR2', '900003', 'Tz C1', 5, 'Tz Be Minimalist', '1.5 kg', 540, 600, null, null, null, null)
) as t(obs, kw, region, pin, cat, slot, brand, size, price, mrp, sponsored, offer, store, mtype);

insert into public.results (run_id, observed_at, keyword, region, pin_code, category, slot, brand, size,
                            selling_price_rs, mrp_rs, sponsored, merchant_store_id, merchant_type)
values
  ('test-dash-top2', '2020-02-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 1, 'Tz Alpha', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-top2', '2020-02-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 2, 'Tz Beta', '50 ml', 100, 100, true, 'tzs1', 'express'),
  ('test-dash-top2', '2020-02-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 3, 'Tz Gamma', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-prev', '2019-12-20T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 1, 'Tz Alpha', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-prev', '2019-12-20T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 2, 'Tz Beta', '50 ml', 100, 100, true, 'tzs1', 'express'),
  -- April: A (pair kw1/900001, 1 April), B (kw2/900002, 2 April), C (kw1/900001 again, 3 April), D (kw2/900003, 12 April)
  ('test-dash-tr1', '2020-04-01T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 1, 'Tz Alpha', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-tr1', '2020-04-01T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 2, 'Tz Beta', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-tr1', '2020-04-02T10:00:00+05:30', 'tz kw2', 'TzR1', '900002', 'Tz C2', 1, 'Tz Gamma', '30 ml', 100, 100, false, 'tzs4', 'express'),
  ('test-dash-tr1', '2020-04-02T10:00:00+05:30', 'tz kw2', 'TzR1', '900002', 'Tz C2', 2, 'Tz Alpha', '30 ml', 100, 100, false, 'tzs4', 'express'),
  ('test-dash-tr2', '2020-04-03T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 1, 'Tz Beta', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-tr2', '2020-04-03T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 2, 'Tz Gamma', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-tr2', '2020-04-12T10:00:00+05:30', 'tz kw2', 'TzR2', '900003', 'Tz C2', 1, 'Tz Alpha', '30 ml', 100, 100, false, 'tzs6', 'express'),
  ('test-dash-tr2', '2020-04-12T10:00:00+05:30', 'tz kw2', 'TzR2', '900003', 'Tz C2', 2, 'Tz Beta', '30 ml', 100, 100, false, 'tzs6', 'express');

-- Sizes: no brand (shows as '(no brand)'); price 100, MRP 120 except '10 ml' (MRP 0) and 'pack of 3' (no MRP).
insert into public.results (run_id, observed_at, keyword, region, pin_code, category, slot, brand, size,
                            selling_price_rs, mrp_rs)
select 'test-dash-sizes', '2020-03-01T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', s.n, null, s.size, 100,
       case s.size when '10 ml' then 0 when 'pack of 3' then null else 120 end
from (select row_number() over () as n, size
      from unnest(array['10 ml', '100 g', '100 ml', '118 ml', '120 ml', '15 ml', '150 ml', '25 ml', '30 g', '30 ml',
                        '400 ml', '45 ml', '50 g', '50 ml', '60 g', '75 g', '80 ml', '2 x 50 ml', '1 l', '1.5 kg',
                        'pack of 3', '2×50ML', ' 1 L ']) as size) s;

-- brand_key (spec 4.2).
do $$
begin
  assert public.brand_key('Dot & Key') = 'dot and key', 'brand_key: Dot & Key';
  assert public.brand_key('DOT & KEY') = 'dot and key', 'brand_key: DOT & KEY';
  assert public.brand_key('Dot and Key') = 'dot and key', 'brand_key: Dot and Key';
  assert public.brand_key('  Mama-Earth!!   Co. ') = 'mamaearth co', 'brand_key: punctuation and spaces';
  assert public.brand_key('') = '', 'brand_key: empty';
  assert public.brand_key(null) is null, 'brand_key: null';
  begin
    insert into public.brand_aliases values ('Not Normalised', 'X');
    raise exception 'an alias key that is not normalised was accepted';
  exception when check_violation then
    null;
  end;
end $$;

-- The slots view (spec 4.3): columns, brands, day, paid, offer, discount.
do $$
declare
  missing text;
begin
  select string_agg(column_name, ', ') into missing
  from information_schema.columns c
  where table_schema = 'public' and table_name = 'results'
    and not exists (select 1 from information_schema.columns v
                    where v.table_schema = 'public' and v.table_name = 'slots' and v.column_name = c.column_name);
  assert missing is null, 'slots view lacks results columns: ' || missing;
  assert (select count(*) = 9 from information_schema.columns
          where table_schema = 'public' and table_name = 'slots'
            and column_name in ('day', 'brand_key', 'brand_display', 'is_paid', 'has_offer', 'discount_pct_calc',
                                'pack_qty', 'pack_unit', 'unit_price')), 'slots view lacks an added column';
  assert (select reloptions @> array['security_invoker=true'] from pg_class where oid = 'public.slots'::regclass),
    'slots view is not security_invoker';

  -- brand_display: most frequent raw name (2 x 'Tz Dot & Key' against 1 x 'TZ DOT & KEY'); alias joins 'Tz Be Minimalist'.
  assert (select count(distinct brand_display) = 1 and min(brand_display) = 'Tz Dot & Key'
          from public.slots where run_id = 'test-dash-1' and brand_key = 'tz dot and key'), 'brand_display: Dot & Key';
  assert (select count(*) = 2 and count(distinct brand_display) = 1 and min(brand_display) = 'Tz Minimalist'
          from public.slots where run_id = 'test-dash-1' and brand_key in ('tz minimalist', 'tz be minimalist')),
    'brand_display: alias';
  assert (select count(*) = 15 from public.slots where run_id = 'test-dash-1'), 'slots: fixture is not 15 rows';
  assert (select min(brand_display) = '(no brand)' and count(*) = 23 from public.slots where run_id = 'test-dash-sizes'),
    'brand_display: no brand';

  -- day is the India date: 00:30 India on the 14th is still the 13th in UTC.
  assert (select min(day) = date '2020-01-14' and max(day) = date '2020-01-14'
          from public.slots where run_id = 'test-dash-1' and pin_code = '900002'), 'day: not the India date';

  -- is_paid (null counts as false), has_offer (null and '' are no offer), discount_pct_calc.
  assert (select is_paid from public.slots where run_id = 'test-dash-1' and pin_code = '900003' and slot = 1), 'is_paid true';
  assert (select not is_paid from public.slots where run_id = 'test-dash-1' and pin_code = '900003' and slot = 5), 'is_paid null';
  assert (select has_offer from public.slots where run_id = 'test-dash-1' and pin_code = '900001' and keyword = 'tz kw1' and slot = 1), 'has_offer';
  assert (select not has_offer from public.slots where run_id = 'test-dash-1' and pin_code = '900001' and keyword = 'tz kw1' and slot = 2), 'has_offer null';
  assert (select not has_offer from public.slots where run_id = 'test-dash-1' and pin_code = '900002' and slot = 3), 'has_offer empty string';
  assert (select pg_temp.near(discount_pct_calc, 0.2) from public.slots
          where run_id = 'test-dash-1' and pin_code = '900001' and keyword = 'tz kw1' and slot = 1), 'discount_pct_calc 20%';
  assert (select discount_pct_calc = 0 from public.slots where run_id = 'test-dash-1' and pin_code = '900002' and slot = 1),
    'discount_pct_calc 0 when MRP = price';
  assert (select discount_pct_calc is null from public.slots where run_id = 'test-dash-sizes' and size = '10 ml'),
    'discount_pct_calc null when MRP is 0';
  assert (select discount_pct_calc is null from public.slots where run_id = 'test-dash-sizes' and size = 'pack of 3'),
    'discount_pct_calc null when MRP is missing';
end $$;

-- Pack size parsing (spec 4.3) and unit price.
do $$
declare
  bad text;
begin
  select string_agg(e.size, ', ') into bad
  from (values
    ('10 ml', 10, 'ml'), ('100 g', 100, 'g'), ('100 ml', 100, 'ml'), ('118 ml', 118, 'ml'), ('120 ml', 120, 'ml'),
    ('15 ml', 15, 'ml'), ('30 g', 30, 'g'), ('30 ml', 30, 'ml'), ('400 ml', 400, 'ml'), ('45 ml', 45, 'ml'),
    ('50 g', 50, 'g'), ('60 g', 60, 'g'), ('75 g', 75, 'g'), ('80 ml', 80, 'ml'), ('150 ml', 150, 'ml'),
    ('25 ml', 25, 'ml'), ('50 ml', 50, 'ml'), ('2 x 50 ml', 100, 'ml'), ('1 l', 1000, 'ml'), ('1.5 kg', 1500, 'g'),
    ('2×50ML', 100, 'ml'), (' 1 L ', 1000, 'ml')
  ) as e(size, qty, unit)
  left join public.slots s on s.run_id = 'test-dash-sizes' and s.size = e.size
  where s.pack_qty is distinct from e.qty or s.pack_unit is distinct from e.unit;
  assert bad is null, 'pack size parse wrong for: ' || bad;
  assert (select pack_qty is null and pack_unit is null and unit_price is null
          from public.slots where run_id = 'test-dash-sizes' and size = 'pack of 3'), 'pack of 3 must not parse';
  assert (select pg_temp.near(unit_price, 100) from public.slots where run_id = 'test-dash-sizes' and size = '2 x 50 ml'),
    'unit_price of 2 x 50 ml at 100 rupees: 100 per 100 ml';
  assert (select pg_temp.near(unit_price, 100.0 / 1500 * 100) from public.slots
          where run_id = 'test-dash-sizes' and size = '1.5 kg'), 'unit_price of 1.5 kg';
  assert (select count(*) = 22 from public.slots where run_id = 'test-dash-sizes' and pack_qty is not null),
    'exactly one size (pack of 3) is unparsed';
end $$;

-- Filters and their errors (spec 4.4).
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert (select count(*) = 15 from public.filtered_slots(jan)), 'filter: January is 15 slots';
  assert (select count(*) = 15 from public.filtered_slots(jan || '{"regions": [], "pins": null}')), 'filter: empty or null list = all';
  assert (select count(*) = 5 from public.filtered_slots(jan || '{"regions": ["TzR2"]}')), 'filter: regions';
  assert (select count(*) = 10 from public.filtered_slots(jan || '{"pins": ["900001", "900002"]}')), 'filter: pins';
  assert (select count(*) = 3 from public.filtered_slots(jan || '{"categories": ["Tz C2"]}')), 'filter: categories';
  assert (select count(*) = 12 from public.filtered_slots(jan || '{"keywords": ["tz kw1"]}')), 'filter: keywords';
  assert (select count(*) = 8 from public.filtered_slots(jan || '{"merchant_types": ["express"]}')), 'filter: merchant types';
  assert (select count(*) = 3 from public.filtered_slots(jan || '{"regions": ["TzR1"], "merchant_types": ["longtail"]}')),
    'filter: two keys combine with and';
  assert (select count(*) = 0 from public.filtered_slots('{"from": "2020-06-01", "to": "2020-06-30"}')), 'filter: empty range';
  assert (select count(*) = 3 from public.filtered_slots('{"from": "2020-01-14", "to": "2020-01-14"}')),
    'filter: one day, India date';
  perform * from public.filtered_slots('{"from": "2020-01-01", "to": "2020-12-31"}');  -- 366 days is allowed

  perform pg_temp.expect_error('select * from public.filtered_slots(''{}'')',
    'Filters need "from" and "to" dates (YYYY-MM-DD).');
  perform pg_temp.expect_error('select * from public.filtered_slots(null)',
    'Filters need "from" and "to" dates (YYYY-MM-DD).');
  perform pg_temp.expect_error('select * from public.filtered_slots(''[]'')',
    'Filters need "from" and "to" dates (YYYY-MM-DD).');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-01-01"}'')',
    'Filters need "from" and "to" dates (YYYY-MM-DD).');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-13-45", "to": "2020-01-01"}'')',
    'Filters need "from" and "to" dates (YYYY-MM-DD).');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-01-31", "to": "2020-01-01"}'')',
    'The "from" date is after the "to" date.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2019-01-01", "to": "2020-01-31"}'')',
    'The date range is longer than 366 days.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-01-01", "to": "2021-01-01"}'')',
    'The date range is longer than 366 days.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-01-01", "to": "2020-01-31", "regions": "TzR1"}'')',
    'regions must be a list of text values.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-01-01", "to": "2020-01-31", "pins": [900001]}'')',
    'pins must be a list of text values.');
end $$;

-- Top N per run (spec 4.1): slot <= the smallest top_n among the runs in the filtered slots; null counts as 10.
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert public.top_n_cap(jan) = 10, 'top N: January alone is 10';
  assert (select count(*) = 15 from public.filtered_slots(jan)), 'top N: January keeps all 15 slots';
  assert public.top_n_cap('{"from": "2020-01-01", "to": "2020-02-29"}') = 2, 'top N: January plus February is 2';
  assert (select count(*) = 10 and max(slot) = 2 from public.filtered_slots('{"from": "2020-01-01", "to": "2020-02-29"}')),
    'top N: five searches keep slots 1 and 2 only';
  assert public.top_n_cap('{"from": "2019-12-01", "to": "2019-12-31"}') = 10, 'top N: a run with top_n null counts as 10';
  assert (select count(*) = 2 from public.filtered_slots('{"from": "2019-12-01", "to": "2019-12-31"}')), 'top N: null run keeps its slots';
  assert public.top_n_cap('{"from": "2020-06-01", "to": "2020-06-30"}') = 10, 'top N: no slots gives 10';
  assert public.top_n_cap(jan || '{"keywords": ["tz kw2"]}') = 10, 'top N: filters apply before N is chosen';
  assert public.top_n_cap('{"from": "2020-02-01", "to": "2020-03-31"}') = 2, 'top N: February plus March is 2';
end $$;

-- The cycle filter (spec 4.4): the runs of that cycle replace the dates, which are then not required.
do $$
begin
  assert public.f_cycle('{"cycle": 901}') = 901, 'f_cycle: 901';
  assert public.f_cycle('{}') is null and public.f_cycle('{"cycle": null}') is null, 'f_cycle: missing or null';
  assert (select count(*) = 15 from public.filtered_slots('{"cycle": 901}')), 'cycle 901 is the 15 January slots';
  assert (select count(*) = 2 from public.filtered_slots('{"cycle": 900}')), 'cycle 900 is the December slots';
  assert (select count(*) = 15 from public.filtered_slots('{"cycle": 901, "from": "nonsense"}')), 'with a cycle the dates are ignored';
  assert (select count(*) = 5 from public.filtered_slots('{"cycle": 901, "regions": ["TzR2"]}')), 'cycle combines with other filters';
  assert (select count(*) = 0 from public.filtered_slots('{"cycle": 12345}')), 'a cycle with no runs is empty, not an error';
  -- Cycle 902 holds the February, March and April runs; N = 2 (test-dash-top2): 2 slots from each of 6 searches.
  assert public.top_n_cap('{"cycle": 902}') = 2, 'top N: the cycle picks N from its own runs';
  assert (select count(*) = 12 and max(slot) = 2 from public.filtered_slots('{"cycle": 902}')), 'cycle 902 keeps slots 1 and 2';
  assert (select d1 = date '2020-01-10' and d2 = date '2020-01-16' from public.f_range('{"cycle": 901}')), 'f_range of a cycle is its days';
  assert (select d1 = d2 from public.f_range('{"cycle": 12345}')), 'f_range of an empty cycle is one day';
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"cycle": "x"}'')', 'cycle must be a whole number.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"cycle": 1.5}'')', 'cycle must be a whole number.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"cycle": true}'')', 'cycle must be a whole number.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"cycle": 1e20}'')', 'cycle must be a whole number.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"cycle": null}'')', 'Filters need "from" and "to" dates (YYYY-MM-DD).');
end $$;

do $$
begin
  assert (select relrowsecurity from pg_class where oid = 'public.brand_aliases'::regclass), 'brand_aliases has row level security';
  assert not has_table_privilege('anon', 'public.brand_aliases', 'select'), 'anon cannot select brand_aliases';
  assert not has_table_privilege('anon', 'public.brand_aliases', 'insert'), 'anon cannot insert brand_aliases';
end $$;

-- >>> NEW CHECKS GO ABOVE THIS LINE <<<

delete from public.runs where run_id like 'test-dash-%';
delete from public.brand_aliases where alias_key = 'tz be minimalist';
select 'dashboard checks passed' as result,
       (select count(*) from public.runs where run_id like 'test-dash-%') as runs_left_behind,
       (select count(*) from public.brand_aliases where alias_key = 'tz be minimalist') as aliases_left_behind;
