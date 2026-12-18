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

-- R falls back to 18 days until a cycle has completed (checked here, before the fixture adds completed cycles; skipped
-- on a database whose real runs already include a completed cycle).
do $$
begin
  if exists (select 1 from public.runs where cycle < (select max(cycle) from public.runs)) then
    raise notice 'skipped: this database already has a completed cycle (R = %)', public.cycle_window_days();
  else
    assert public.cycle_window_days() = 18, 'R must be 18 until a cycle has completed';
  end if;
end $$;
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
  ('test-dash-tr2', 'done', 10, 902, '2020-04-03T09:00:00+05:30', '2020-04-13T00:00:00Z'),
  ('test-dash-error', 'error', 10, 901, '2020-01-17T09:00:00+05:30', '2020-01-18T00:00:00Z');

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

-- Fixtures for the review fixes (no cycle, so they leave cycles and R alone). R = 7 while these checks run.
-- July (trend window): tz-j1 (top N 2) one search on 1 July (P: kw1, PIN 900001, 3 slots); tz-j2 (top N 10) one search on
-- 8 July (Q: kw2, PIN 900002, 3 slots). August (trend depth): tz-k1 (top N 2) on 3 August (U), tz-k2 (top N 10) on 5 August (V).
-- October (like-for-like depth): tz-m-cur (top N 2) on 12 October, tz-m-prev (top N 10) on 2 October, the same two
-- pairs (kw1 and kw2 at PIN 900001); kw1 has 3 or 4 slots per search, kw2 only 1.
insert into public.runs (run_id, status, top_n, started_at, pushed_at) values
  ('test-dash-j1', 'done', 2, '2020-07-01T09:00:00+05:30', '2020-07-02T00:00:00Z'),
  ('test-dash-j2', 'done', 10, '2020-07-08T09:00:00+05:30', '2020-07-09T00:00:00Z'),
  ('test-dash-k1', 'done', 2, '2020-08-03T09:00:00+05:30', '2020-08-04T00:00:00Z'),
  ('test-dash-k2', 'done', 10, '2020-08-05T09:00:00+05:30', '2020-08-06T00:00:00Z'),
  ('test-dash-m-cur', 'done', 2, '2020-10-12T09:00:00+05:30', '2020-10-13T00:00:00Z'),
  ('test-dash-m-prev', 'done', 10, '2020-10-02T09:00:00+05:30', '2020-10-03T00:00:00Z'),
  ('test-dash-n-cur', 'done', 10, '2020-11-12T09:00:00+05:30', '2020-11-13T00:00:00Z'),
  ('test-dash-n-prev', 'done', 2, '2020-11-02T09:00:00+05:30', '2020-11-03T00:00:00Z');

insert into public.results (run_id, observed_at, keyword, region, pin_code, category, slot, brand, size,
                            selling_price_rs, mrp_rs, sponsored, merchant_store_id, merchant_type)
select t.run_id, t.obs::timestamptz, t.kw, 'TzR1', t.pin, 'Tz C1', t.slot, t.brand, '50 ml', 100, 100, t.paid, 'tzs1', t.mtype
from (values
  ('test-dash-j1', '2020-07-01T10:00:00+05:30', 'tz kw1', '900001', 1, 'Tz Alpha', false, 'express'),
  ('test-dash-j1', '2020-07-01T10:00:00+05:30', 'tz kw1', '900001', 2, 'Tz Beta', false, 'express'),
  ('test-dash-j1', '2020-07-01T10:00:00+05:30', 'tz kw1', '900001', 3, 'Tz Gamma', false, 'express'),
  ('test-dash-j2', '2020-07-08T10:00:00+05:30', 'tz kw2', '900002', 1, 'Tz Alpha', false, 'express'),
  ('test-dash-j2', '2020-07-08T10:00:00+05:30', 'tz kw2', '900002', 2, 'Tz Alpha', false, 'express'),
  ('test-dash-j2', '2020-07-08T10:00:00+05:30', 'tz kw2', '900002', 3, 'Tz Beta', false, 'express'),
  ('test-dash-k1', '2020-08-03T10:00:00+05:30', 'tz kw1', '900001', 1, 'Tz Alpha', false, 'express'),
  ('test-dash-k1', '2020-08-03T10:00:00+05:30', 'tz kw1', '900001', 2, 'Tz Beta', false, 'express'),
  ('test-dash-k1', '2020-08-03T10:00:00+05:30', 'tz kw1', '900001', 3, 'Tz Gamma', false, 'express'),
  ('test-dash-k2', '2020-08-05T10:00:00+05:30', 'tz kw2', '900002', 1, 'Tz Beta', false, 'express'),
  ('test-dash-k2', '2020-08-05T10:00:00+05:30', 'tz kw2', '900002', 2, 'Tz Beta', false, 'express'),
  ('test-dash-k2', '2020-08-05T10:00:00+05:30', 'tz kw2', '900002', 3, 'Tz Gamma', false, 'express'),
  -- October, current (N = 2 in the run): slot 3 is paid and express but lies below the depth of the comparison.
  ('test-dash-m-cur', '2020-10-12T10:00:00+05:30', 'tz kw1', '900001', 1, 'Tz Alpha', true, 'express'),
  ('test-dash-m-cur', '2020-10-12T10:00:00+05:30', 'tz kw1', '900001', 2, 'Tz Beta', false, 'express'),
  ('test-dash-m-cur', '2020-10-12T10:00:00+05:30', 'tz kw1', '900001', 3, 'Tz Gamma', true, 'express'),
  ('test-dash-m-cur', '2020-10-12T10:00:00+05:30', 'tz kw2', '900001', 1, 'Tz Alpha', true, 'longtail'),
  -- October, previous (N = 10): slots 3 and 4 are paid and not express; at depth 4 they would change the answer.
  ('test-dash-m-prev', '2020-10-02T10:00:00+05:30', 'tz kw1', '900001', 1, 'Tz Alpha', false, 'longtail'),
  ('test-dash-m-prev', '2020-10-02T10:00:00+05:30', 'tz kw1', '900001', 2, 'Tz Beta', false, 'express'),
  ('test-dash-m-prev', '2020-10-02T10:00:00+05:30', 'tz kw1', '900001', 3, 'Tz Gamma', true, 'longtail'),
  ('test-dash-m-prev', '2020-10-02T10:00:00+05:30', 'tz kw1', '900001', 4, 'Tz Gamma', true, 'longtail'),
  ('test-dash-m-prev', '2020-10-02T10:00:00+05:30', 'tz kw2', '900001', 1, 'Tz Alpha', false, 'express'),
  -- November, the other way round: current N = 10 (slot 3 paid), previous N = 2.
  ('test-dash-n-cur', '2020-11-12T10:00:00+05:30', 'tz kw1', '900001', 1, 'Tz Alpha', false, 'express'),
  ('test-dash-n-cur', '2020-11-12T10:00:00+05:30', 'tz kw1', '900001', 2, 'Tz Beta', false, 'express'),
  ('test-dash-n-cur', '2020-11-12T10:00:00+05:30', 'tz kw1', '900001', 3, 'Tz Gamma', true, 'express'),
  ('test-dash-n-prev', '2020-11-02T10:00:00+05:30', 'tz kw1', '900001', 1, 'Tz Alpha', false, 'express'),
  ('test-dash-n-prev', '2020-11-02T10:00:00+05:30', 'tz kw1', '900001', 2, 'Tz Beta', false, 'express')
) as t(run_id, obs, kw, pin, slot, brand, paid, mtype);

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

-- An error run inside the latest completed cycle must not change R.
do $$
begin
  assert public.cycle_days(901) = 7, 'error runs must not extend cycle 901';
  assert public.cycle_window_days() = 7, 'error runs must not change R';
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

-- m_kpis (spec 4.4a, 4.5): headline numbers from every slot of the period, shares keyword-balanced (rule 1),
-- changes like for like on matched keyword x PIN pairs (rule 2), coverage counts (rule 3).
-- January 2020 against December 2019 (the 31 days before). Keywords: kw1 (S1, S3, S4: 12 slots) and kw2 (S2: 3 slots).
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
  k record;
  c record;
begin
  select * into k from public.m_kpis(jan);
  assert k.top_n = 10, 'm_kpis: top_n';
  assert k.searches = 4 and k.slots = 15 and k.brands = 5, 'm_kpis: searches, slots, brands';
  -- Paid slots: kw1 3 of 12, kw2 1 of 3. The keyword-balanced share is (1/4 + 1/3) / 2 = 7/24, not the pooled 4/15.
  assert pg_temp.near(k.paid_share, 7.0 / 24), 'm_kpis: paid share is the mean over keywords';
  assert abs(k.paid_share - 4.0 / 15) > 0.01, 'm_kpis: paid share must differ from the pooled ratio here';
  -- Express slots: kw1 6 of 12, kw2 2 of 3: (1/2 + 2/3) / 2 = 7/12.
  assert pg_temp.near(k.express_share, 7.0 / 12), 'm_kpis: express share is the mean over keywords';
  -- Matched pairs: only (kw1, 900001) was searched in both periods (S1 in January, S0 in December).
  assert k.matched_pairs = 1 and k.matched_keywords = 1 and k.current_pairs = 4 and k.current_keywords = 2,
    'm_kpis: coverage is 1 of 2 keywords and 1 of 4 pairs';
  -- On that pair alone: January S1 paid 1 of 4, express 2 of 4; December S0 paid 1 of 2, express 2 of 2.
  assert pg_temp.near(k.lfl_paid_share, 0.25) and pg_temp.near(k.lfl_paid_share_prev, 0.5)
         and pg_temp.near(k.paid_share_change, -0.25), 'm_kpis: like-for-like paid share';
  assert pg_temp.near(k.lfl_express_share, 0.5) and pg_temp.near(k.lfl_express_share_prev, 1)
         and pg_temp.near(k.express_share_change, -0.5), 'm_kpis: like-for-like express share';

  -- The same two periods chosen as cycle 901 against cycle 900.
  select * into c from public.m_kpis('{"cycle": 901}');
  assert c.slots = 15 and pg_temp.near(c.paid_share, k.paid_share) and pg_temp.near(c.paid_share_change, -0.25)
         and c.matched_pairs = 1 and c.current_pairs = 4, 'm_kpis: cycle 901 against 900';

  -- No overlap: 16 January (S4: kw1, PIN 900003) against 15 January (nothing): changes empty, headline still there.
  select * into k from public.m_kpis('{"from": "2020-01-16", "to": "2020-01-16"}');
  assert k.slots = 5 and k.current_pairs = 1 and k.matched_pairs = 0 and k.matched_keywords = 0, 'm_kpis: no overlap coverage';
  assert k.paid_share_change is null and k.express_share_change is null and k.lfl_paid_share is null, 'm_kpis: no overlap, no change';
  assert pg_temp.near(k.paid_share, 0.2) and pg_temp.near(k.express_share, 0.4), 'm_kpis: no overlap, headline stays';

  -- January plus February: N falls to 2 and every number counts slots 1 and 2 only (5 searches, 10 slots).
  select * into k from public.m_kpis('{"from": "2020-01-01", "to": "2020-02-29"}');
  assert k.top_n = 2 and k.searches = 5 and k.slots = 10, 'm_kpis: N = 2 over January and February';
  -- A range with no slots: zeros, ratios null.
  select * into k from public.m_kpis('{"from": "2020-06-01", "to": "2020-06-30"}');
  assert k.slots = 0 and k.paid_share is null and k.express_share is null and k.top_n = 10 and k.current_keywords = 0,
    'm_kpis: empty range';
  perform pg_temp.expect_error('select * from public.m_kpis(''{}'')', 'Filters need "from" and "to" dates (YYYY-MM-DD).');
end $$;

-- m_sos_by_brand, keyword-balanced (rule 1). Per keyword (slots in kw1 = 12, in kw2 = 3):
-- Alpha 4 and 1, Beta 3 and 1, Dot & Key 2 and 1, Gamma 1 and 0, Minimalist 2 and 0 (alias joined).
-- SoS = mean of the per-keyword shares: Alpha (4/12 + 1/3)/2 = 1/3, Beta (3/12 + 1/3)/2 = 7/24, Dot & Key
-- (2/12 + 1/3)/2 = 1/4, Gamma 1/24, Minimalist 1/12 (the pooled ratios would be 5/15, 4/15, 3/15, 1/15, 2/15).
-- Weighted (sum of 1/slot, per keyword: all slots 372/60 in kw1 and 110/60 in kw2): Alpha (130/372 + 3/11)/2 ...
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
  a record;
  b record;
begin
  assert array(select brand from public.m_sos_by_brand(jan))
         = array['Tz Alpha', 'Tz Beta', 'Tz Dot & Key', 'Tz Minimalist', 'Tz Gamma'], 'm_sos_by_brand: order by slots';
  select * into a from public.m_sos_by_brand(jan) where brand = 'Tz Alpha';
  assert a.slots = 5 and a.organic_slots = 3 and a.paid_slots = 2 and a.total_slots = 15 and a.keywords = 2,
    'm_sos_by_brand: Alpha counts are plain totals';
  assert pg_temp.near(a.sos, 1.0 / 3) and pg_temp.near(a.organic_sos, 0.25) and pg_temp.near(a.paid_sos, 1.0 / 12),
    'm_sos_by_brand: Alpha SoS (organic 1/4, paid 1/12)';
  assert pg_temp.near(a.weighted_sos, (130.0 / 372 + 3.0 / 11) / 2), 'm_sos_by_brand: Alpha weighted SoS';
  select * into b from public.m_sos_by_brand(jan) where brand = 'Tz Beta';
  assert b.slots = 4 and b.organic_slots = 2 and b.paid_slots = 2, 'm_sos_by_brand: Beta counts';
  assert pg_temp.near(b.sos, 7.0 / 24) and abs(b.sos - 4.0 / 15) > 0.01, 'm_sos_by_brand: Beta SoS is 7/24, not the pooled 4/15';
  assert pg_temp.near(b.organic_sos, 1.0 / 12) and pg_temp.near(b.paid_sos, 5.0 / 24), 'm_sos_by_brand: Beta organic 1/12, paid 5/24';
  assert pg_temp.near(b.weighted_sos, (110.0 / 372 + 6.0 / 11) / 2), 'm_sos_by_brand: Beta weighted SoS';
  assert (select pg_temp.near(sos, 0.25) and pg_temp.near(weighted_sos, (45.0 / 372 + 2.0 / 11) / 2) and organic_slots = 3 and paid_slots = 0
          from public.m_sos_by_brand(jan) where brand = 'Tz Dot & Key'), 'm_sos_by_brand: Dot & Key (names joined)';
  assert (select pg_temp.near(sos, 1.0 / 24) and pg_temp.near(weighted_sos, (60.0 / 372) / 2)
          from public.m_sos_by_brand(jan) where brand = 'Tz Gamma'), 'm_sos_by_brand: Gamma';
  assert (select slots = 2 and pg_temp.near(sos, 1.0 / 12) and pg_temp.near(weighted_sos, (27.0 / 372) / 2)
          from public.m_sos_by_brand(jan) where brand = 'Tz Minimalist'), 'm_sos_by_brand: alias joined into Minimalist';
  assert (select pg_temp.near(sum(sos), 1) and pg_temp.near(sum(weighted_sos), 1) and pg_temp.near(sum(organic_sos) + sum(paid_sos), 1)
          from public.m_sos_by_brand(jan)), 'm_sos_by_brand: brand shares add up to 1';
  assert (select bool_and(pg_temp.near(sos, organic_sos + paid_sos)) from public.m_sos_by_brand(jan)),
    'm_sos_by_brand: organic plus paid is SoS';
  -- With one keyword filtered every rule gives the plain definition: Alpha 4 of 12, Beta 3 of 12.
  assert (select keywords = 1 and pg_temp.near(sos, 4.0 / 12) from public.m_sos_by_brand(jan || '{"keywords": ["tz kw1"]}') where brand = 'Tz Alpha'),
    'm_sos_by_brand: one keyword gives the plain share';
  assert (select pg_temp.near(sos, 0.25) from public.m_sos_by_brand(jan || '{"keywords": ["tz kw1"]}') where brand = 'Tz Beta'),
    'm_sos_by_brand: one keyword, Beta';
  assert (select pg_temp.near(sos, 1.0 / 3) from public.m_sos_by_brand('{"cycle": 901}') where brand = 'Tz Alpha'),
    'm_sos_by_brand: by cycle';
  assert (select sum(slots) = 10 from public.m_sos_by_brand('{"from": "2020-01-01", "to": "2020-02-29"}')),
    'm_sos_by_brand: N = 2 counts 10 slots';
end $$;

-- m_sos_by_region: brand x region; brand x PIN when exactly one region is filtered. Keyword-balanced within the cell.
-- TzR1 has kw1 7 slots (S1, S3) and kw2 3 slots; TzR2 has kw1 5 slots (S4).
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert (select count(*) = 8 and min(place_kind) = 'region' and max(place_kind) = 'region'
          from public.m_sos_by_region(jan)), 'm_sos_by_region: 8 brand-region rows';
  assert (select slots = 4 and place_slots = 10 and keywords = 2 and pg_temp.near(sos, (3.0 / 7 + 1.0 / 3) / 2)
          from public.m_sos_by_region(jan) where brand = 'Tz Alpha' and place = 'TzR1'), 'm_sos_by_region: Alpha in TzR1 is 8/21';
  assert (select slots = 1 and place_slots = 5 and keywords = 1 and pg_temp.near(sos, 0.2)
          from public.m_sos_by_region(jan) where brand = 'Tz Alpha' and place = 'TzR2'), 'm_sos_by_region: Alpha in TzR2';
  assert (select slots = 2 and pg_temp.near(sos, 0.4)
          from public.m_sos_by_region(jan) where brand = 'Tz Minimalist' and place = 'TzR2'), 'm_sos_by_region: alias joined';
  assert (select pg_temp.near(sum(sos), 1) from public.m_sos_by_region(jan) where place = 'TzR1'), 'm_sos_by_region: a region adds up to 1';
  -- Exactly one region: PINs. PIN 900001: kw1 4 slots (S1), kw2 3 slots (S2); PIN 900002: kw1 3 slots (S3).
  assert (select count(*) = 6 and min(place_kind) = 'pin' and max(place_kind) = 'pin'
          from public.m_sos_by_region(jan || '{"regions": ["TzR1"]}')), 'm_sos_by_region: one region gives PINs';
  assert (select slots = 3 and place_slots = 7 and pg_temp.near(sos, (2.0 / 4 + 1.0 / 3) / 2)
          from public.m_sos_by_region(jan || '{"regions": ["TzR1"]}') where brand = 'Tz Alpha' and place = '900001'),
    'm_sos_by_region: Alpha in PIN 900001 is 5/12';
  assert (select pg_temp.near(sos, 1.0 / 3) and keywords = 1
          from public.m_sos_by_region(jan || '{"regions": ["TzR1"]}') where brand = 'Tz Alpha' and place = '900002'),
    'm_sos_by_region: Alpha in PIN 900002';
  assert (select min(place_kind) = 'region' from public.m_sos_by_region(jan || '{"regions": ["TzR1", "TzR2"]}')),
    'm_sos_by_region: two regions stay regions';
end $$;

-- m_sos_trend (rule 4). R = 7 here (cycle_window_days: the latest completed cycle is 901, 10 to 16 January).
-- Each point takes, per keyword x PIN pair, its latest search in the R days ending on it, then keyword-balanced shares.
do $$
declare
  brands constant text[] := array['Tz Alpha', 'Tz Gamma', 'Tz Nobody'];
  jan constant jsonb := '{"from": "2020-01-02", "to": "2020-02-01"}';
begin
  assert public.latest_cycle() = 902 and public.cycle_days(901) = 7 and public.cycle_days(900) = 1
         and public.cycle_days(999999) is null, 'cycle helpers';
  assert public.cycle_window_days() = 7, 'R is the length of the latest completed cycle (901: 7 days)';

  -- 31 days (2 January to 1 February): points on the 10th, 14th, 16th (days with slots).
  assert (select count(*) = 9 from public.m_sos_trend(jan, brands)), 'm_sos_trend: 3 days x 3 brands';
  -- 10th: S1 (kw1, 4 slots) and S2 (kw2, 3 slots): Alpha (2/4 + 1/3)/2 = 5/12.
  assert (select slots = 3 and period_slots = 7 and keywords_covered = 2 and pg_temp.near(sos, 5.0 / 12)
          from public.m_sos_trend(jan, brands) where period = date '2020-01-10' and brand = 'Tz Alpha'), 'm_sos_trend: Alpha on the 10th';
  -- 14th (India day, not the UTC day): S1, S2 still inside the window, plus S3: kw1 7 slots, kw2 3. Alpha (3/7 + 1/3)/2.
  assert (select slots = 4 and period_slots = 10 and pg_temp.near(sos, (3.0 / 7 + 1.0 / 3) / 2)
          from public.m_sos_trend(jan, brands) where period = date '2020-01-14' and brand = 'Tz Alpha'), 'm_sos_trend: Alpha on the 14th';
  assert (select slots = 1 and pg_temp.near(sos, 1.0 / 14)
          from public.m_sos_trend(jan, brands) where period = date '2020-01-14' and brand = 'Tz Gamma'), 'm_sos_trend: Gamma on the 14th';
  -- 16th: S4 joins: kw1 12 slots, kw2 3. Alpha (4/12 + 1/3)/2 = 1/3; Gamma (1/12)/2 = 1/24.
  assert (select slots = 5 and period_slots = 15 and pg_temp.near(sos, 1.0 / 3)
          from public.m_sos_trend(jan, brands) where period = date '2020-01-16' and brand = 'Tz Alpha'), 'm_sos_trend: Alpha on the 16th';
  assert (select pg_temp.near(sos, 1.0 / 24) from public.m_sos_trend(jan, brands) where period = date '2020-01-16' and brand = 'Tz Gamma'),
    'm_sos_trend: Gamma on the 16th';
  assert (select slots = 0 and sos = 0 and keywords_covered = 2 from public.m_sos_trend(jan, brands)
          where period = date '2020-01-16' and brand = 'Tz Nobody'), 'm_sos_trend: a brand with no slots gets 0';

  -- The window reaches back before "from": 12 to 31 January still sees S1 and S2 (10 January) on the 14th.
  assert (select count(*) = 6 and bool_and(period in (date '2020-01-14', date '2020-01-16'))
          from public.m_sos_trend('{"from": "2020-01-12", "to": "2020-01-31"}', brands)), 'm_sos_trend: points are inside the range';
  assert (select pg_temp.near(sos, (3.0 / 7 + 1.0 / 3) / 2)
          from public.m_sos_trend('{"from": "2020-01-12", "to": "2020-01-31"}', brands)
          where period = date '2020-01-14' and brand = 'Tz Alpha'), 'm_sos_trend: look-back before from';

  -- With a cycle the points are the days of that cycle.
  assert (select count(*) = 9 and pg_temp.near(max(sos) filter (where brand = 'Tz Alpha' and period = date '2020-01-16'), 1.0 / 3)
          from public.m_sos_trend('{"cycle": 901}', brands)), 'm_sos_trend: by cycle';

  -- 32 days (1 January to 1 February): per ISO week, at the week's end. Week of 6 January ends on the 12th (S1, S2:
  -- Alpha 5/12). Week of 13 January ends on the 19th: the window (13 to 19) has lost S1 and S2, so only S3 and S4 are
  -- read: kw1 8 slots, one keyword covered, Alpha 2/8, Gamma 1/8.
  assert (select count(*) = 6 from public.m_sos_trend('{"from": "2020-01-01", "to": "2020-02-01"}', brands)),
    'm_sos_trend: 32 days gives 2 weeks x 3 brands';
  assert (select slots = 3 and keywords_covered = 2 and pg_temp.near(sos, 5.0 / 12)
          from public.m_sos_trend('{"from": "2020-01-01", "to": "2020-02-01"}', brands)
          where period = date '2020-01-12' and brand = 'Tz Alpha'), 'm_sos_trend: week ending the 12th';
  assert (select slots = 2 and period_slots = 8 and keywords_covered = 1 and pg_temp.near(sos, 0.25)
          from public.m_sos_trend('{"from": "2020-01-01", "to": "2020-02-01"}', brands)
          where period = date '2020-01-19' and brand = 'Tz Alpha'), 'm_sos_trend: week ending the 19th, window has lost S1 and S2';
  assert (select pg_temp.near(sos, 0.125) from public.m_sos_trend('{"from": "2020-01-01", "to": "2020-02-01"}', brands)
          where period = date '2020-01-19' and brand = 'Tz Gamma'), 'm_sos_trend: Gamma in the week ending the 19th';
end $$;

-- m_sos_trend, April: the pair kw1/900001 is searched on 1 April (A) and again on 3 April (C); kw2 at 900002 on the
-- 2nd (B); kw2 at 900003 on the 12th (D). Brands Alpha, Beta, Gamma; R = 7.
do $$
declare
  brands constant text[] := array['Tz Alpha', 'Tz Beta', 'Tz Gamma'];
  apr constant jsonb := '{"from": "2020-04-01", "to": "2020-04-30"}';
begin
  assert (select count(*) = 12 from public.m_sos_trend(apr, brands)), 'April: 4 points x 3 brands';
  -- 1 April: A only (kw1): Alpha 1/2, Beta 1/2.
  assert (select keywords_covered = 1 and period_slots = 2 and pg_temp.near(sos, 0.5)
          from public.m_sos_trend(apr, brands) where period = date '2020-04-01' and brand = 'Tz Alpha'), 'April 1: Alpha';
  assert (select sos = 0 from public.m_sos_trend(apr, brands) where period = date '2020-04-01' and brand = 'Tz Gamma'), 'April 1: Gamma';
  -- 2 April: A (kw1) and B (kw2): Alpha (1/2 + 1/2)/2, Beta (1/2 + 0)/2, Gamma (0 + 1/2)/2.
  assert (select keywords_covered = 2 and period_slots = 4 and pg_temp.near(sos, 0.5)
          from public.m_sos_trend(apr, brands) where period = date '2020-04-02' and brand = 'Tz Alpha'), 'April 2: Alpha';
  assert (select pg_temp.near(sos, 0.25) from public.m_sos_trend(apr, brands) where period = date '2020-04-02' and brand = 'Tz Beta'), 'April 2: Beta';
  -- 3 April: C replaces A for the pair (latest reading), B stays: Alpha (0 + 1/2)/2, Beta (1/2 + 0)/2, Gamma (1/2 + 1/2)/2.
  assert (select slots = 1 and period_slots = 4 and pg_temp.near(sos, 0.25)
          from public.m_sos_trend(apr, brands) where period = date '2020-04-03' and brand = 'Tz Alpha'), 'April 3: Alpha (A no longer counts)';
  assert (select pg_temp.near(sos, 0.5) from public.m_sos_trend(apr, brands) where period = date '2020-04-03' and brand = 'Tz Gamma'), 'April 3: Gamma';
  -- 12 April: the window (6 to 12) has lost A, B and C; only D is read: kw2, Alpha 1/2, Beta 1/2.
  assert (select keywords_covered = 1 and period_slots = 2 and pg_temp.near(sos, 0.5)
          from public.m_sos_trend(apr, brands) where period = date '2020-04-12' and brand = 'Tz Beta'), 'April 12: only D is left';
  -- Weekly (1 April to 2 May): points 5 April (reads B and C, same as the 3rd) and 12 April.
  assert (select count(*) = 6 and min(period) = date '2020-04-05' and max(period) = date '2020-04-12'
          from public.m_sos_trend('{"from": "2020-04-01", "to": "2020-05-02"}', brands)), 'April weekly: two points';
  assert (select pg_temp.near(sos, 0.25) from public.m_sos_trend('{"from": "2020-04-01", "to": "2020-05-02"}', brands)
          where period = date '2020-04-05' and brand = 'Tz Alpha'), 'April weekly: the 5th';
end $$;

-- m_filter_options and m_data_as_of.
do $$
declare
  o record;
begin
  select * into o from public.m_filter_options('{"from": "2020-01-01", "to": "2020-01-31", "regions": ["TzR2"]}');
  assert o.regions = array['TzR1', 'TzR2'], 'm_filter_options: regions (other filters ignored)';
  assert o.pins = array['900001', '900002', '900003'], 'm_filter_options: pins';
  assert o.categories = array['Tz C1', 'Tz C2'], 'm_filter_options: categories';
  assert o.keywords = array['tz kw1', 'tz kw2'], 'm_filter_options: keywords';
  assert o.merchant_types = array['express', 'longtail', 'super_longtail'], 'm_filter_options: merchant types (null left out)';
  assert o.keyword_categories = '{"tz kw1": "Tz C1", "tz kw2": "Tz C2"}'::jsonb, 'm_filter_options: keyword to category';
  select * into o from public.m_filter_options('{"cycle": 901}');
  assert o.regions = array['TzR1', 'TzR2'] and o.keywords = array['tz kw1', 'tz kw2'], 'm_filter_options: by cycle';
  select * into o from public.m_filter_options('{"from": "2020-06-01", "to": "2020-06-30"}');
  assert o.regions = '{}' and o.keywords = '{}' and o.keyword_categories = '{}'::jsonb, 'm_filter_options: empty range gives empty lists';

  insert into public.runs (run_id, status, pushed_at) values ('test-dash-asof', 'done', '2099-01-01T00:00:00Z');
  assert (select data_as_of = timestamptz '2099-01-01T00:00:00Z' and latest_cycle = 902 from public.m_data_as_of()),
    'm_data_as_of: latest push and newest cycle';
  delete from public.runs where run_id = 'test-dash-asof';
end $$;
-- Review fixes. Like-for-like depth (spec 4.1): October 2020 (current, N = 2) against 1 to 10 October (N = 10). Both
-- pairs (kw1, kw2 at PIN 900001) are matched; kw1 has slots 1 to 2 and kw2 slot 1 only, so keyword balance matters.
-- Both sides keep slots 1 and 2 only. Paid: current kw1 1/2, kw2 1/1; previous kw1 0/2, kw2 0/1. Keyword mean 3/4 and 0,
-- change 3/4 (pooled would be 2/3 and 0). Express: current kw1 2/2, kw2 0/1; previous kw1 1/2, kw2 1/1: means 1/2 and 3/4,
-- change -1/4 (pooled 2/3 and 2/3, change 0). If the previous side kept its own N = 10 its paid mean would be 1/4
-- (kw1 2/4) and express 5/8 (kw1 1/4), and the changes 1/2 and -1/8.
do $$
declare
  k record;
begin
  select * into k from public.m_kpis('{"from": "2020-10-11", "to": "2020-10-20"}');
  assert k.top_n = 2 and k.slots = 3 and k.matched_pairs = 2 and k.matched_keywords = 2 and k.current_pairs = 2,
    'm_kpis depth: N is the current period''s, coverage 2 of 2';
  assert pg_temp.near(k.paid_share, 0.75) and pg_temp.near(k.express_share, 0.5), 'm_kpis depth: headline shares at N = 2';
  assert pg_temp.near(k.lfl_paid_share, 0.75) and pg_temp.near(k.lfl_paid_share_prev, 0)
         and pg_temp.near(k.paid_share_change, 0.75), 'm_kpis depth: paid change on slots 1-2 on both sides, keyword mean';
  assert pg_temp.near(k.lfl_express_share, 0.5) and pg_temp.near(k.lfl_express_share_prev, 0.75)
         and pg_temp.near(k.express_share_change, -0.25), 'm_kpis depth: express change on slots 1-2 on both sides, keyword mean';
  -- 11 to 20 November: current N = 10 (headline paid 1/3, top_n 10), previous N = 2, so the change is on slots 1-2:
  -- current 0/2, previous 0/2, change 0 (at depth 10 the current side would read 1/3).
  select * into k from public.m_kpis('{"from": "2020-11-11", "to": "2020-11-20"}');
  assert k.top_n = 10 and pg_temp.near(k.paid_share, 1.0 / 3) and k.matched_pairs = 1, 'm_kpis depth: headline keeps N = 10';
  assert pg_temp.near(k.lfl_paid_share, 0) and pg_temp.near(k.lfl_paid_share_prev, 0) and pg_temp.near(k.paid_share_change, 0),
    'm_kpis depth: the smaller previous N also caps the current side';
end $$;

-- Trend depth (spec 4.1): N is the smallest top N of every run whose slots feed the trend, look-back included.
-- 5 to 10 August: the point on the 5th reads U (top N 2, 3 August, in the look-back) and V (top N 10): N = 2.
-- kw1 (U): Alpha 1/2, Beta 1/2; kw2 (V): Beta 2/2. Alpha (1/2 + 0)/2 = 1/4, Beta (1/2 + 1)/2 = 3/4, Gamma 0; 4 slots.
-- 2 to 31 July: P (1 July) lies outside the range but inside the look-back, so N = 2 there as well.
do $$
declare
  brands constant text[] := array['Tz Alpha', 'Tz Beta', 'Tz Gamma'];
begin
  assert (select count(*) = 3 and bool_and(keywords_covered = 2 and period_slots = 4 and period = date '2020-08-05')
          from public.m_sos_trend('{"from": "2020-08-05", "to": "2020-08-10"}', brands)),
    'm_sos_trend depth: the look-back run lowers N to 2';
  assert (select pg_temp.near(sos, 0.25) from public.m_sos_trend('{"from": "2020-08-05", "to": "2020-08-10"}', brands)
          where brand = 'Tz Alpha') and
         (select pg_temp.near(sos, 0.75) from public.m_sos_trend('{"from": "2020-08-05", "to": "2020-08-10"}', brands)
          where brand = 'Tz Beta') and
         (select sos = 0 and slots = 0 from public.m_sos_trend('{"from": "2020-08-05", "to": "2020-08-10"}', brands)
          where brand = 'Tz Gamma'), 'm_sos_trend depth: Alpha 1/4, Beta 3/4, Gamma 0 at N = 2';

  -- Window edges, R = 7. From 1 July: points on the 1st (P) and the 8th (Q). The 8th reads 2 to 8 July: P (1 July,
  -- exactly R days earlier) has dropped out, only Q (kw2, N = 2: Alpha 2/2) is read.
  assert (select count(*) = 6 and min(period) = date '2020-07-01' and max(period) = date '2020-07-08'
          from public.m_sos_trend('{"from": "2020-07-01", "to": "2020-07-31"}', brands)), 'July: points on the 1st and the 8th';
  assert (select keywords_covered = 1 and period_slots = 2 and pg_temp.near(sos, 1) and slots = 2
          from public.m_sos_trend('{"from": "2020-07-01", "to": "2020-07-31"}', brands)
          where period = date '2020-07-08' and brand = 'Tz Alpha'), 'July 8: the reading of 1 July (R days earlier) is out of the window';
  assert (select keywords_covered = 1 and period_slots = 2 and pg_temp.near(sos, 0.5)
          from public.m_sos_trend('{"from": "2020-07-01", "to": "2020-07-31"}', brands)
          where period = date '2020-07-01' and brand = 'Tz Beta'), 'July 1: P alone, N = 2';
  -- First point at from = 8 July: the look-back starts 2 July (from - (R - 1)), so P (1 July = from - R) is neither read
  -- nor lowers N. Q has 3 slots at N = 10: Alpha 2/3, Beta 1/3, Gamma 0.
  assert (select count(*) = 3 and bool_and(period = date '2020-07-08' and keywords_covered = 1 and period_slots = 3)
          from public.m_sos_trend('{"from": "2020-07-08", "to": "2020-07-31"}', brands)), 'July 8 from: P is outside the look-back';
  assert (select pg_temp.near(sos, 2.0 / 3) from public.m_sos_trend('{"from": "2020-07-08", "to": "2020-07-31"}', brands)
          where brand = 'Tz Alpha') and
         (select pg_temp.near(sos, 1.0 / 3) from public.m_sos_trend('{"from": "2020-07-08", "to": "2020-07-31"}', brands)
          where brand = 'Tz Beta'), 'July 8 from: Alpha 2/3, Beta 1/3 at N = 10';

  -- A cycle longer than 31 days still gets one point per day (cycle 902: 10 February, 1 March, 1, 2, 3 and 12 April).
  assert (select count(*) = 18 and count(distinct period) = 6 and min(period) = date '2020-02-10'
          from public.m_sos_trend('{"cycle": 902}', brands)), 'm_sos_trend: a cycle over 31 days is daily, not weekly';
end $$;
-- Fix 2: the 366-day limit is the user's own range; m_sos_trend's R-1 day look-back does not count against it.
do $$
begin
  -- 366 days (14 January 2019 to 14 January 2020): the first (only data) point still reads the look-back (10 January).
  assert (select pg_temp.near(sos, (3.0 / 7 + 1.0 / 3) / 2)
          from public.m_sos_trend('{"from": "2019-01-14", "to": "2020-01-14"}', array['Tz Alpha'])
          where period = date '2020-01-14'), 'm_sos_trend: 366-day range works and reads the look-back';
  assert (select count(*) > 0 from public.m_sos_trend('{"from": "2019-12-01", "to": "2020-11-30"}', array['Tz Alpha'])),
    'm_sos_trend: the 1 Dec 2019 to 30 Nov 2020 range works';
  -- 367 days still fails, for the trend and another metric.
  perform pg_temp.expect_error('select * from public.m_sos_trend(''{"from": "2019-01-13", "to": "2020-01-14"}'', array[''Tz Alpha''])',
    'The date range is longer than 366 days.');
  perform pg_temp.expect_error('select * from public.m_sos_by_region(''{"from": "2019-01-13", "to": "2020-01-14"}'')',
    'The date range is longer than 366 days.');
  -- A lookback key smuggled into a user filter extends nothing.
  perform pg_temp.expect_error('select * from public.m_sos_trend(''{"from": "2019-01-13", "to": "2020-01-14", "lookback": 7}'', array[''Tz Alpha''])',
    'The date range is longer than 366 days.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2019-01-13", "to": "2020-01-14", "lookback": 7}'')',
    'The date range is longer than 366 days.');
end $$;
-- m_ad_pressure_by_keyword, m_paid_by_brand, m_brand_ad_intensity_by_region, m_promotion_mix.
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  -- kw1: 3 searches, 12 slots, 3 paid; slot 1 paid in 2 searches (S1, S4). kw2: 1 search, 3 slots, 1 paid, slot 1 paid.
  assert (select searches = 3 and slots = 12 and paid_slots = 3 and pg_temp.near(paid_share, 0.25)
                 and paid_first_searches = 2 and pg_temp.near(paid_first_rate, 2.0 / 3) and category = 'Tz C1'
          from public.m_ad_pressure_by_keyword(jan) where keyword = 'tz kw1'), 'm_ad_pressure_by_keyword: kw1';
  assert (select searches = 1 and slots = 3 and paid_slots = 1 and pg_temp.near(paid_share, 1.0 / 3)
                 and paid_first_searches = 1 and pg_temp.near(paid_first_rate, 1) and category = 'Tz C2'
          from public.m_ad_pressure_by_keyword(jan) where keyword = 'tz kw2'), 'm_ad_pressure_by_keyword: kw2';
  assert array(select keyword from public.m_ad_pressure_by_keyword(jan)) = array['tz kw2', 'tz kw1'],
    'm_ad_pressure_by_keyword: highest paid share first';

  -- Paid slots: Alpha 2 (of 5 slots), Beta 2 (of 4); 4 in all. Brands with no paid slot are left out.
  assert (select count(*) = 2 from public.m_paid_by_brand(jan)), 'm_paid_by_brand: two brands buy ads';
  assert (select slots = 5 and paid_slots = 2 and all_paid_slots = 4 and pg_temp.near(share_of_paid, 0.5)
                 and pg_temp.near(ad_dependence, 0.4) from public.m_paid_by_brand(jan) where brand = 'Tz Alpha'),
    'm_paid_by_brand: Alpha';
  assert (select slots = 4 and pg_temp.near(share_of_paid, 0.5) and pg_temp.near(ad_dependence, 0.5)
          from public.m_paid_by_brand(jan) where brand = 'Tz Beta'), 'm_paid_by_brand: Beta';

  -- TzR1 has 3 paid slots (Alpha S1:1, Beta S2:1, Alpha S3:2); TzR2 has 1 (Beta S4:1).
  assert (select count(*) = 8 from public.m_brand_ad_intensity_by_region(jan)), 'm_brand_ad_intensity_by_region: 8 rows';
  assert (select slots = 4 and paid_slots = 2 and region_paid_slots = 3 and pg_temp.near(ad_intensity, 0.5)
                 and pg_temp.near(share_of_paid, 2.0 / 3)
          from public.m_brand_ad_intensity_by_region(jan) where brand = 'Tz Alpha' and region = 'TzR1'),
    'm_brand_ad_intensity_by_region: Alpha in TzR1';
  assert (select pg_temp.near(ad_intensity, 1.0 / 3) and pg_temp.near(share_of_paid, 1.0 / 3)
          from public.m_brand_ad_intensity_by_region(jan) where brand = 'Tz Beta' and region = 'TzR1'),
    'm_brand_ad_intensity_by_region: Beta in TzR1';
  assert (select ad_intensity = 0 and share_of_paid = 0 and region_paid_slots = 1
          from public.m_brand_ad_intensity_by_region(jan) where brand = 'Tz Alpha' and region = 'TzR2'),
    'm_brand_ad_intensity_by_region: Alpha in TzR2 buys none';
  assert (select pg_temp.near(ad_intensity, 1) and pg_temp.near(share_of_paid, 1)
          from public.m_brand_ad_intensity_by_region(jan) where brand = 'Tz Beta' and region = 'TzR2'),
    'm_brand_ad_intensity_by_region: Beta in TzR2';

  -- Alpha in TzR1: paid only S3:2, offer only S1:3, both S1:1, neither S2:2. Beta in TzR1: both S2:1; S1:2 and S3:3
  -- (offer is an empty string) have neither. Beta in TzR2: both S4:1.
  assert (select slots = 4 and paid_only = 1 and offer_only = 1 and both_paid_and_offer = 1 and neither = 1
          from public.m_promotion_mix(jan) where brand = 'Tz Alpha' and region = 'TzR1'), 'm_promotion_mix: Alpha in TzR1';
  assert (select slots = 3 and paid_only = 0 and offer_only = 0 and both_paid_and_offer = 1 and neither = 2
          from public.m_promotion_mix(jan) where brand = 'Tz Beta' and region = 'TzR1'), 'm_promotion_mix: Beta in TzR1';
  assert (select slots = 1 and both_paid_and_offer = 1
          from public.m_promotion_mix(jan) where brand = 'Tz Beta' and region = 'TzR2'), 'm_promotion_mix: Beta in TzR2';
  assert (select bool_and(slots = paid_only + offer_only + both_paid_and_offer + neither) and sum(slots) = 15
          from public.m_promotion_mix(jan)), 'm_promotion_mix: the four parts add up to all slots';
end $$;

-- m_discount_by_brand (discount = (MRP - price) / MRP): Alpha .2 .1 .1 .12 .05; Beta 0 0 .1 .2; Minimalist 0 .1.
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert (select slots = 5 and listings = 5 and pg_temp.near(median, 0.1) and pg_temp.near(p25, 0.1)
                 and pg_temp.near(p75, 0.12) and pg_temp.near(min, 0.05) and pg_temp.near(max, 0.2)
          from public.m_discount_by_brand(jan) where brand = 'Tz Alpha'), 'm_discount_by_brand: Alpha';
  assert (select listings = 4 and pg_temp.near(median, 0.05) and pg_temp.near(p25, 0) and pg_temp.near(p75, 0.125)
                 and min = 0 and pg_temp.near(max, 0.2)
          from public.m_discount_by_brand(jan) where brand = 'Tz Beta'), 'm_discount_by_brand: Beta';
  assert (select listings = 2 and pg_temp.near(median, 0.05) and min = 0 and pg_temp.near(max, 0.1)
          from public.m_discount_by_brand(jan) where brand = 'Tz Minimalist'), 'm_discount_by_brand: Minimalist';
  assert (select count(*) = 5 from public.m_discount_by_brand(jan)), 'm_discount_by_brand: five brands';
end $$;

-- m_price_index. Unit prices per 100 ml in kw1: 200 160 180 150 140 220 180 170 190 (median 180); in kw2: 200 150 50
-- (median 150). Per 100 g in kw1: 40 36 (median 38). Alpha: (4 x 195/180 + 1 x 150/150) / 5, and so on.
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert (select count(*) = 5 from public.m_price_index(jan)), 'm_price_index: five brand-unit rows';
  assert (select unit = 'ml' and pg_temp.near(price_index, (4 * 195.0 / 180 + 1) / 5) and median_unit_price = 190
                 and priced_slots = 5 and left_out_slots = 0
          from public.m_price_index(jan) where brand = 'Tz Alpha'), 'm_price_index: Alpha';
  assert (select pg_temp.near(price_index, (2 * 170.0 / 180 + 200.0 / 150) / 3) and median_unit_price = 180
                 and priced_slots = 3 and left_out_slots = 1
          from public.m_price_index(jan) where brand = 'Tz Beta'), 'm_price_index: Beta (pack of 3 left out)';
  assert (select pg_temp.near(price_index, (2 * 160.0 / 180 + 50.0 / 150) / 3) and median_unit_price = 150
          from public.m_price_index(jan) where brand = 'Tz Dot & Key'), 'm_price_index: Dot & Key';
  assert (select pg_temp.near(price_index, 140.0 / 180) and priced_slots = 1
          from public.m_price_index(jan) where brand = 'Tz Gamma'), 'm_price_index: Gamma';
  assert (select unit = 'g' and pg_temp.near(price_index, 1) and median_unit_price = 38 and priced_slots = 2
          from public.m_price_index(jan) where brand = 'Tz Minimalist'), 'm_price_index: Minimalist is priced per 100 g';
  assert array(select brand from public.m_price_index(jan))
         = array['Tz Minimalist', 'Tz Dot & Key', 'Tz Gamma', 'Tz Alpha', 'Tz Beta'], 'm_price_index: g first, then cheapest first';
end $$;

-- m_pack_size and m_brand_pack_size (ties go to the smaller pack).
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert (select count(*) = 3 and min(place_kind) = 'region' from public.m_pack_size(jan)), 'm_pack_size: three cells';
  assert (select pack_size = '50 ml' and pack_slots = 4 and cell_slots = 7 and pg_temp.near(share, 4.0 / 7)
          from public.m_pack_size(jan) where keyword = 'tz kw1' and place = 'TzR1'), 'm_pack_size: kw1 in TzR1';
  -- TzR2 kw1: 100 ml twice (100 ml and 100 ml), 1500 g twice (1.5 kg x2): a tie; the smaller pack wins.
  assert (select pack_size = '100 ml' and pack_slots = 2 and cell_slots = 5 and pg_temp.near(share, 0.4)
          from public.m_pack_size(jan) where keyword = 'tz kw1' and place = 'TzR2'), 'm_pack_size: tie goes to 100 ml';
  assert (select pack_size = '30 ml' and pg_temp.near(share, 2.0 / 3)
          from public.m_pack_size(jan) where keyword = 'tz kw2' and place = 'TzR1'), 'm_pack_size: kw2 in TzR1';
  -- One region: PINs. PIN 900001 kw1: 50 ml twice and 100 ml twice (one is 2 x 50 ml): tie, 50 ml.
  assert (select count(*) = 3 and min(place_kind) = 'pin' from public.m_pack_size(jan || '{"regions": ["TzR1"]}')),
    'm_pack_size: one region gives PINs';
  assert (select pack_size = '50 ml' and pg_temp.near(share, 0.5)
          from public.m_pack_size(jan || '{"regions": ["TzR1"]}') where keyword = 'tz kw1' and place = '900001'),
    'm_pack_size: PIN 900001 tie';
  assert (select pack_size = '50 ml' and pg_temp.near(share, 2.0 / 3)
          from public.m_pack_size(jan || '{"regions": ["TzR1"]}') where keyword = 'tz kw1' and place = '900002'),
    'm_pack_size: PIN 900002';
  -- An unparsed size shows as its raw text, with no quantity.
  assert (select pack_size = 'pack of 3' and pack_qty is null and pack_unit is null and share = 1
          from public.m_pack_size(jan || '{"pins": ["900002"], "merchant_types": ["longtail"]}')), 'm_pack_size: raw size text';

  assert (select count(*) = 8 from public.m_brand_pack_size(jan)), 'm_brand_pack_size: eight brand-keyword rows';
  assert (select pack_size = '50 ml' and pack_slots = 2 and brand_slots = 4 and pg_temp.near(share, 0.5)
          from public.m_brand_pack_size(jan) where brand = 'Tz Alpha' and keyword = 'tz kw1'),
    'm_brand_pack_size: Alpha kw1 tie, 50 ml';
  assert (select pack_size = '30 ml' and share = 1
          from public.m_brand_pack_size(jan) where brand = 'Tz Alpha' and keyword = 'tz kw2'), 'm_brand_pack_size: Alpha kw2';
  assert (select pack_size = '50 ml' and pg_temp.near(share, 2.0 / 3)
          from public.m_brand_pack_size(jan) where brand = 'Tz Beta' and keyword = 'tz kw1'), 'm_brand_pack_size: Beta kw1';
  assert (select pack_size = '1500 g' and share = 1 and brand_slots = 2
          from public.m_brand_pack_size(jan) where brand = 'Tz Minimalist' and keyword = 'tz kw1'),
    'm_brand_pack_size: Minimalist (alias joined)';
end $$;

-- m_dark_store_mix, m_stores_by_pin, m_explore.
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
  d record;
begin
  -- Express stores in the filtered slots: tzs1, tzs4, tzs6 (3).
  select * into d from public.m_dark_store_mix(jan) where brand = 'Tz Alpha';
  assert d.slots = 5 and d.express_slots = 4 and d.longtail_slots = 1 and d.super_longtail_slots = 0 and d.other_slots = 0,
    'm_dark_store_mix: Alpha slots by type';
  assert pg_temp.near(d.express_share, 0.8) and d.brand_express_stores = 3 and d.all_express_stores = 3
         and pg_temp.near(d.store_reach, 1), 'm_dark_store_mix: Alpha express share and reach';
  select * into d from public.m_dark_store_mix(jan) where brand = 'Tz Beta';
  assert d.express_slots = 3 and d.longtail_slots = 1 and pg_temp.near(d.express_share, 0.75)
         and d.brand_express_stores = 2 and pg_temp.near(d.store_reach, 2.0 / 3), 'm_dark_store_mix: Beta';
  select * into d from public.m_dark_store_mix(jan) where brand = 'Tz Gamma';
  assert pg_temp.near(d.store_reach, 1.0 / 3) and d.express_share = 1, 'm_dark_store_mix: Gamma';
  select * into d from public.m_dark_store_mix(jan) where brand = 'Tz Dot & Key';
  assert d.express_slots = 0 and d.longtail_slots = 2 and d.super_longtail_slots = 1 and d.store_reach = 0,
    'm_dark_store_mix: Dot & Key';
  select * into d from public.m_dark_store_mix(jan) where brand = 'Tz Minimalist';
  assert d.longtail_slots = 1 and d.other_slots = 1 and d.express_share = 0, 'm_dark_store_mix: a slot with no store type is other';
  assert (select bool_and(slots = express_slots + longtail_slots + super_longtail_slots + other_slots)
          from public.m_dark_store_mix(jan)), 'm_dark_store_mix: the types add up to all slots';

  assert (select count(*) = 7 from public.m_stores_by_pin(jan)), 'm_stores_by_pin: seven PIN-store rows (no-store slot left out)';
  assert (select searches = 2 and slots = 4 and first_day = date '2020-01-10' and last_day = date '2020-01-10'
                 and merchant_type = 'express' and region = 'TzR1'
          from public.m_stores_by_pin(jan) where pin_code = '900001' and merchant_store_id = 'tzs1'), 'm_stores_by_pin: tzs1';
  assert (select slots = 2 and first_day = date '2020-01-14' from public.m_stores_by_pin(jan)
          where pin_code = '900002' and merchant_store_id = 'tzs4'), 'm_stores_by_pin: tzs4 (India day)';
  assert (select slots = 2 and first_day = date '2020-01-16' and merchant_type = 'longtail'
          from public.m_stores_by_pin(jan) where pin_code = '900003' and merchant_store_id = 'tzs7'), 'm_stores_by_pin: tzs7';
  -- January plus February (N = 2): tzs1 at PIN 900001 is seen in S1, S2 and the February search.
  assert (select searches = 3 and slots = 6 and first_day = date '2020-01-10' and last_day = date '2020-02-10'
          from public.m_stores_by_pin('{"from": "2020-01-01", "to": "2020-02-29"}')
          where pin_code = '900001' and merchant_store_id = 'tzs1'), 'm_stores_by_pin: first and last day over two months';

  -- m_explore: newest first. 15 slots: S4 (5), S3 (3), S2 (3), S1 (4).
  assert (select count(*) = 5 and count(*) filter (where pin_code = '900003') = 5 from public.m_explore(jan, 1, 5)),
    'm_explore: page 1 is the newest search (PIN 900003)';
  assert (select pin_code = '900003' and slot = 1 and brand_display = 'Tz Beta' and day = date '2020-01-16'
                 and pg_temp.near(unit_price, 180)
          from (select * from public.m_explore(jan, 1, 5) limit 1) e), 'm_explore: first row, day and unit_price columns';
  assert (select count(*) = 5 from public.m_explore(jan, 2, 5)) and (select count(*) = 5 from public.m_explore(jan, 3, 5)),
    'm_explore: pages 2 and 3 have 5 rows';
  assert (select pin_code = '900001' and keyword = 'tz kw1' and slot = 4 and brand_display = 'Tz Dot & Key'
          from (select * from public.m_explore(jan, 3, 5) offset 4) e), 'm_explore: the oldest slot is last';
  assert (select count(*) = 0 from public.m_explore(jan, 4, 5)), 'm_explore: page 4 is empty';
  assert (select count(*) = 15 from public.m_explore(jan, 1, 500)), 'm_explore: page_size 500 is allowed';
  perform pg_temp.expect_error('select * from public.m_explore(''{"from": "2020-01-01", "to": "2020-01-31"}'', 1, 501)',
    'page_size must be between 1 and 500.');
  perform pg_temp.expect_error('select * from public.m_explore(''{"from": "2020-01-01", "to": "2020-01-31"}'', 1, 0)',
    'page_size must be between 1 and 500.');
  perform pg_temp.expect_error('select * from public.m_explore(''{"from": "2020-01-01", "to": "2020-01-31"}'', 0, 10)',
    'page must be 1 or more.');
end $$;
-- Precomputed columns and brand_name_counts (written by triggers on results).
do $$
declare
  run jsonb := '{"run_id": "test-dash-pre", "started_at": "2020-05-01T09:00:00+05:30", "ended_at": "2020-05-01T09:10:00+05:30", "keywords": ["tz kw1"], "pins": 1, "rows": 3, "status": "done", "blinkit_requests": 1, "nominatim_requests": 0, "errors": 0, "left_out": [], "error": "", "duplicates_dropped": 0, "files_missing": false}';
  r1 jsonb := '[{"run_id": "test-dash-pre", "keyword": "tz kw1", "pin_code": "900001", "observed_at": "2020-05-01T23:30:00Z", "slot": 1, "brand": "Tz Pre & Co", "size": "2 x 1.5 L", "selling_price_rs": 60},
                {"run_id": "test-dash-pre", "keyword": "tz kw1", "pin_code": "900001", "observed_at": "2020-05-01T09:00:00Z", "slot": 2, "brand": "Tz Pre and Co", "size": "bogus", "selling_price_rs": 10},
                {"run_id": "test-dash-pre", "keyword": "tz kw1", "pin_code": "900001", "observed_at": "2020-05-01T09:00:00Z", "slot": 3, "brand": "Tz Pre & Co", "size": "250 g", "selling_price_rs": 50}]';
  r2 jsonb := '[{"run_id": "test-dash-pre", "keyword": "tz kw1", "pin_code": "900001", "observed_at": "2020-05-01T09:00:00Z", "slot": 1, "brand": "Tz Pre and Co", "size": "1 kg"}]';
begin
  perform public.push_run(run, r1);
  -- 23:30 UTC is 05:00 next day in India; 2 x 1.5 L = 3000 ml; unit price 60 / 3000 * 100 = 2
  assert (select day = date '2020-05-02' and brand_key = 'tz pre and co' and pack_qty = 3000 and pack_unit = 'ml'
                 and unit_price = 2 from public.results where run_id = 'test-dash-pre' and slot = 1), 'trigger: insert fills columns';
  assert (select pack_qty is null and pack_unit is null and unit_price is null from public.results
          where run_id = 'test-dash-pre' and slot = 2), 'trigger: unparsed size leaves pack columns null';
  update public.results set size = '500 ml', selling_price_rs = 25, brand = 'Tz Upd' where run_id = 'test-dash-pre' and slot = 2;
  assert (select pack_qty = 500 and pack_unit = 'ml' and unit_price = 5 and brand_key = 'tz upd'
          from public.results where run_id = 'test-dash-pre' and slot = 2), 'trigger: update refills columns';
  assert (select n = 1 from public.brand_name_counts where k = 'tz upd'), 'counts: update moves the brand count';
  perform public.push_run(run, r1);  -- re-push: delete then insert
  perform public.push_run(run, r2);  -- different rows: counts for the old ones must go, those at 0 deleted
  assert not exists (select 1 from public.brand_name_counts where k = 'tz upd'), 'counts: zero rows are deleted';
  assert not exists (
    (select k, brand, n from public.brand_name_counts where k like 'tz %'
     except select brand_key, brand, count(*)::int from public.results
            where brand is not null and brand_key <> '' and brand_key like 'tz %' group by 1, 2)
    union all
    (select brand_key, brand, count(*)::int from public.results
     where brand is not null and brand_key <> '' and brand_key like 'tz %' group by 1, 2
     except select k, brand, n from public.brand_name_counts where k like 'tz %')), 'counts: equal a fresh aggregate of results';
end $$;
do $$
begin
  assert (select relrowsecurity from pg_class where oid = 'public.brand_name_counts'::regclass), 'brand_name_counts: RLS is off';
  assert not has_table_privilege('anon', 'public.brand_name_counts', 'select'), 'brand_name_counts: anon can read';
  assert not has_table_privilege('authenticated', 'public.brand_name_counts', 'insert'), 'brand_name_counts: authenticated can write';
  assert exists (select 1 from pg_policies where tablename = 'brand_name_counts' and cmd = 'SELECT'), 'brand_name_counts: no member policy';
end $$;
-- >>> NEW CHECKS GO ABOVE THIS LINE <<<

delete from public.runs where run_id like 'test-dash-%';
delete from public.brand_aliases where alias_key = 'tz be minimalist';
select 'dashboard checks passed' as result,
       (select count(*) from public.runs where run_id like 'test-dash-%') as runs_left_behind,
       (select count(*) from public.brand_aliases where alias_key = 'tz be minimalist') as aliases_left_behind;
