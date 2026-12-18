-- Part 2 of 4: market dashboard. Spec: docs/superpowers/specs/2026-12-18-market-dashboard-design.md, sections 4.4a
-- and 4.5 (first half). Every function: security invoker (the default), stable, set search_path = ''. Ratios are
-- 0 to 1. Rule 1 of 4.4a ("keyword-balanced"): a share over "all slots" is computed per keyword first, then
-- averaged over the keywords in the filtered slots, each keyword counting once.
-- Applied through the Supabase connector; kept here so the project can be rebuilt.

-- Previous period: the same number of days immediately before "from", or cycle - 1 when f has a cycle.
create function public.f_prev(f jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when public.f_cycle(f) is not null
              then f || jsonb_build_object('cycle', public.f_cycle(f) - 1)
              else f || jsonb_build_object('from', r.d1 - (r.d2 - r.d1 + 1), 'to', r.d1 - 1) end
  from public.f_range(f) r
$$;

-- The newest keyword rotation cycle any run belongs to (null when no run has one).
create function public.latest_cycle()
returns int
language sql
stable
set search_path = ''
as $$
  select max(cycle) from public.runs
$$;

-- Length in days (first run day to last run day, India days, inclusive) of one cycle; null if it has no run.
create function public.cycle_days(c int)
returns int
language sql
stable
set search_path = ''
as $$
  select (max((started_at at time zone 'Asia/Kolkata')::date) - min((started_at at time zone 'Asia/Kolkata')::date) + 1)::int
  from public.runs
  where cycle = c and started_at is not null and status is distinct from 'error'
$$;

-- R of rule 4: the length of the latest completed cycle (any cycle older than the newest one); 18 until one exists.
create function public.cycle_window_days()
returns int
language sql
stable
set search_path = ''
as $$
  select coalesce(public.cycle_days((select max(cycle) from public.runs where cycle < public.latest_cycle())), 18)
$$;

-- One row. Headline numbers use every slot of the current period; the two shares are keyword-balanced (rule 1).
-- Changes are like for like (rule 2): both sides use only the matched keyword x PIN pairs, those searched in both
-- periods; no matched pair gives null changes. Both sides of a change keep only slots <= the smallest top N across
-- the two periods (spec 4.1), so a run with a smaller top N on either side cannot skew the change. Counts have no
-- change (the rotation drives them). Coverage (rule 3): keywords and pairs, matched against current. top_n = the top
-- N of the current period (spec 4.1).
create function public.m_kpis(f jsonb)
returns table (
  top_n int, searches bigint, slots bigint, brands bigint, paid_share numeric, express_share numeric,
  lfl_paid_share numeric, lfl_paid_share_prev numeric, paid_share_change numeric,
  lfl_express_share numeric, lfl_express_share_prev numeric, express_share_change numeric,
  current_keywords bigint, current_pairs bigint, matched_keywords bigint, matched_pairs bigint
)
language sql
stable
set search_path = ''
as $$
  with cur_base as materialized (
    select run_id, pin_code, keyword, brand_display, slot, is_paid as paid,
           merchant_type is not distinct from 'express' as express
    from public.base_slots(f)
  ), prev_base as materialized (
    select run_id, pin_code, keyword, slot, is_paid as paid,
           merchant_type is not distinct from 'express' as express
    from public.base_slots(public.f_prev(f))
  ), caps as (
    select coalesce((select min(coalesce(r.top_n, 10)) from public.runs r
                     where exists (select 1 from cur_base c where c.run_id = r.run_id)), 10)::int as current_n,
           least(
             coalesce((select min(coalesce(r.top_n, 10)) from public.runs r
                       where exists (select 1 from cur_base c where c.run_id = r.run_id)), 10),
             coalesce((select min(coalesce(r.top_n, 10)) from public.runs r
                       where exists (select 1 from prev_base p where p.run_id = r.run_id)), 10)
           )::int as depth_n
  ), cur as (
    select c.* from cur_base c cross join caps where c.slot <= caps.current_n
  ), cl as (
    select * from cur where slot <= (select depth_n from caps)
  ), prev as (
    select p.* from prev_base p where p.slot <= (select depth_n from caps)
  ), matched as (
    select distinct c.keyword, c.pin_code from cl c join prev p on p.keyword = c.keyword and p.pin_code = c.pin_code
  ), hc as (
    select keyword, avg(paid::int) as paid, avg(express::int) as express from cur group by keyword
  ), lc as (
    select c.keyword, avg(c.paid::int) as paid, avg(c.express::int) as express
    from cl c join matched m on m.keyword = c.keyword and m.pin_code = c.pin_code group by c.keyword
  ), lp as (
    select p.keyword, avg(p.paid::int) as paid, avg(p.express::int) as express
    from prev p join matched m on m.keyword = p.keyword and m.pin_code = p.pin_code group by p.keyword
  )
  select (select current_n from caps),
         (select count(distinct (run_id, pin_code, keyword)) from cur),
         (select count(*) from cur),
         (select count(distinct brand_display) filter (where brand_display <> '(no brand)') from cur),
         (select avg(paid) from hc), (select avg(express) from hc),
         (select avg(paid) from lc), (select avg(paid) from lp), (select avg(paid) from lc) - (select avg(paid) from lp),
         (select avg(express) from lc), (select avg(express) from lp), (select avg(express) from lc) - (select avg(express) from lp),
         (select count(distinct keyword) from cur),
         (select count(distinct (keyword, pin_code)) from cur),
         (select count(distinct keyword) from matched),
         (select count(*) from matched)
$$;

-- One row per brand, most slots first. The slot counts are plain totals; the four shares are keyword-balanced:
-- SoS = mean over keywords of (brand slots / all slots in the keyword); organic and paid SoS likewise (they add up
-- to SoS); weighted SoS = mean over keywords of (sum of 1/slot over the brand's slots / sum of 1/slot over all slots
-- in the keyword). All brands' SoS add up to 1. keywords = how many keywords were averaged.
create function public.m_sos_by_brand(f jsonb)
returns table (
  brand text, slots bigint, organic_slots bigint, paid_slots bigint, total_slots bigint, keywords bigint,
  sos numeric, organic_sos numeric, paid_sos numeric, weighted_sos numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (select brand_display, keyword, is_paid, slot from public.filtered_slots(f)),
  kd as (select keyword, count(*) as n, sum(1.0 / slot) as w from s group by keyword),
  nk as (select count(*) as n from kd),
  kb as (
    select brand_display, keyword, count(*) as n, count(*) filter (where not is_paid) as o,
           count(*) filter (where is_paid) as p, sum(1.0 / slot) as w
    from s group by brand_display, keyword
  )
  select kb.brand_display, sum(kb.n)::bigint, sum(kb.o)::bigint, sum(kb.p)::bigint, (select sum(n) from kd)::bigint, nk.n,
         sum(kb.n::numeric / kd.n) / nk.n,
         sum(kb.o::numeric / kd.n) / nk.n,
         sum(kb.p::numeric / kd.n) / nk.n,
         sum(kb.w / kd.w) / nk.n
  from kb join kd on kd.keyword = kb.keyword, nk
  group by kb.brand_display, nk.n
  order by sum(kb.n) desc, kb.brand_display
$$;

-- Brand x region; brand x PIN when exactly one region is filtered. SoS within that region or PIN, keyword-balanced
-- within the cell (keywords = how many keywords the cell has).
create function public.m_sos_by_region(f jsonb)
returns table (
  brand text, place text, place_kind text, slots bigint, place_slots bigint, keywords bigint, sos numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (
    select brand_display, keyword,
           case when cardinality(public.f_list(f, 'regions')) = 1 then pin_code else region end as place
    from public.filtered_slots(f)
  ),
  pd as (select place, keyword, count(*) as n from s group by place, keyword),
  pk as (select place, count(*) as nk, sum(n) as n from pd group by place),
  pb as (select brand_display, place, keyword, count(*) as n from s group by brand_display, place, keyword)
  select pb.brand_display, pb.place,
         case when cardinality(public.f_list(f, 'regions')) = 1 then 'pin' else 'region' end,
         sum(pb.n)::bigint, pk.n::bigint, pk.nk, sum(pb.n::numeric / pd.n) / pk.nk
  from pb
  join pd on pd.place is not distinct from pb.place and pd.keyword = pb.keyword
  join pk on pk.place is not distinct from pb.place
  group by pb.brand_display, pb.place, pk.n, pk.nk
  order by pb.place, sum(pb.n) desc, pb.brand_display
$$;

-- Trend (rule 4). Points: each India day with slots in the range, or, when a date range is longer than 31 days, each ISO
-- week (Monday start) with slots, at the week's end (clamped to the range end). Each point reads, for every keyword x
-- PIN pair, its latest search inside the R days ending on the point (R = cycle_window_days()), then shares as in
-- rule 1. The window reaches back before "from". With a cycle in f the points are the days of that cycle, however long it is. Every
-- point has a row for every given brand (0 when it has no slot); keywords_covered = keywords behind the point.
create function public.m_sos_trend(f jsonb, brands text[])
returns table (
  period date, brand text, slots bigint, period_slots bigint, sos numeric, keywords_covered bigint
)
language plpgsql
stable
set search_path = ''
as $$
declare
  r record;
  rdays int := public.cycle_window_days();
  weekly boolean;
  src jsonb;
begin
  select * into r from public.f_range(f);
  weekly := public.f_cycle(f) is null and r.d2 - r.d1 + 1 > 31;
  src := case when public.f_cycle(f) is not null then f
              else f || jsonb_build_object('from', r.d1 - (rdays - 1), 'to', r.d2) end;
  return query
  with base as materialized (
         select * from public.base_slots(src, rdays - 1)
       ), depth as (
         select coalesce(min(coalesce(u.top_n, 10)), 10)::int as n
         from public.runs u
         where exists (select 1 from base b where b.run_id = u.run_id)
       ), s as (
         select b.* from base b cross join depth where b.slot <= depth.n
       ),
  srch as (
    select run_id, pin_code, keyword, min(observed_at) as at, min(day) as day from s group by run_id, pin_code, keyword
  ),
  pts as (
    select distinct case when weekly then least(date_trunc('week', day)::date + 6, r.d2) else day end as t
    from s where day between r.d1 and r.d2
  ),
  latest as (
    select p.t, l.run_id, l.pin_code, l.keyword
    from pts p
    cross join lateral (
      select distinct on (sr.keyword, sr.pin_code) sr.run_id, sr.pin_code, sr.keyword
      from srch sr
      where sr.day between p.t - (rdays - 1) and p.t
      order by sr.keyword, sr.pin_code, sr.at desc, sr.run_id desc
    ) l
  ),
  ls as (
    select la.t, s.keyword, s.brand_display
    from latest la join s on s.run_id = la.run_id and s.pin_code = la.pin_code and s.keyword = la.keyword
  ),
  kd as (select t, keyword, count(*) as n from ls group by t, keyword),
  kn as (select t, count(*) as nk, sum(n) as n from kd group by t),
  kb as (select t, keyword, brand_display, count(*) as n from ls group by t, keyword, brand_display)
  select p.t, g.brand,
         coalesce((select sum(kb.n) from kb where kb.t = p.t and kb.brand_display = g.brand), 0)::bigint,
         kn.n::bigint,
         coalesce((select sum(kb.n::numeric / kd.n) from kb join kd on kd.t = kb.t and kd.keyword = kb.keyword
                   where kb.t = p.t and kb.brand_display = g.brand), 0) / kn.nk,
         kn.nk
  from pts p cross join unnest(brands) as g(brand) join kn on kn.t = p.t
  order by p.t, g.brand;
end;
$$;

-- One row: the distinct values in the date range (or cycle), for the filter menus. Other filters are ignored on
-- purpose, so a menu never shrinks to what is already picked. keyword_categories maps each keyword to its category,
-- so the page can narrow the keyword menu to one category.
create function public.m_filter_options(f jsonb)
returns table (
  regions text[], pins text[], categories text[], keywords text[], merchant_types text[], keyword_categories jsonb
)
language sql
stable
set search_path = ''
as $$
  with s as (
    select * from public.base_slots(jsonb_strip_nulls(jsonb_build_object('from', f -> 'from', 'to', f -> 'to', 'cycle', f -> 'cycle')))
  ), kc as (
    select keyword, min(category) as category from s where keyword is not null group by keyword
  )
  select coalesce((select array_agg(distinct region) filter (where region is not null) from s), '{}'),
         coalesce((select array_agg(distinct pin_code) filter (where pin_code is not null) from s), '{}'),
         coalesce((select array_agg(distinct category) filter (where category is not null) from s), '{}'),
         coalesce((select array_agg(distinct keyword) filter (where keyword is not null) from s), '{}'),
         coalesce((select array_agg(distinct merchant_type) filter (where merchant_type is not null) from s), '{}'),
         coalesce((select jsonb_object_agg(keyword, category) from kc), '{}'::jsonb)
$$;

-- One row: the latest push, and the newest keyword rotation cycle (for the page's "This cycle vs last cycle").
create function public.m_data_as_of()
returns table (data_as_of timestamptz, latest_cycle int)
language sql
stable
set search_path = ''
as $$
  select max(pushed_at), public.latest_cycle() from public.runs
$$;
