-- Part 2 of 4: market dashboard. Spec: docs/superpowers/specs/2026-12-18-market-dashboard-design.md, section 4.5
-- (second half). Every function: security invoker (the default), stable, set search_path = ''. Ratios are 0 to 1.
-- Applied through the Supabase connector; kept here so the project can be rebuilt.

-- Per keyword: paid share of its slots, and the share of searches whose slot 1 is paid.
create function public.m_ad_pressure_by_keyword(f jsonb)
returns table (
  keyword text, category text, searches bigint, slots bigint, paid_slots bigint, paid_share numeric,
  paid_first_searches bigint, paid_first_rate numeric
)
language sql
stable
set search_path = ''
as $$
  select s.keyword, min(s.category), count(distinct (s.run_id, s.pin_code)), count(*),
         count(*) filter (where s.is_paid),
         count(*) filter (where s.is_paid)::numeric / count(*),
         count(*) filter (where s.slot = 1 and s.is_paid),
         count(*) filter (where s.slot = 1 and s.is_paid)::numeric / count(distinct (s.run_id, s.pin_code))
  from public.filtered_slots(f) s
  group by s.keyword
  order by count(*) filter (where s.is_paid)::numeric / count(*) desc, s.keyword
$$;

-- Per brand that has paid slots: its share of all paid slots, and how much of its own visibility is paid.
create function public.m_paid_by_brand(f jsonb)
returns table (
  brand text, slots bigint, paid_slots bigint, all_paid_slots bigint, share_of_paid numeric, ad_dependence numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (select brand_display, is_paid from public.filtered_slots(f)),
  t as (select count(*) filter (where is_paid) as paid from s)
  select s.brand_display, count(*), count(*) filter (where s.is_paid), t.paid,
         count(*) filter (where s.is_paid)::numeric / t.paid,
         count(*) filter (where s.is_paid)::numeric / count(*)
  from s, t
  group by s.brand_display, t.paid
  having count(*) filter (where s.is_paid) > 0
  order by count(*) filter (where s.is_paid) desc, s.brand_display
$$;

-- Brand x region: ad intensity = the brand's paid slots / its slots there; and its share of all paid slots there.
create function public.m_brand_ad_intensity_by_region(f jsonb)
returns table (
  brand text, region text, slots bigint, paid_slots bigint, region_paid_slots bigint,
  ad_intensity numeric, share_of_paid numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (select brand_display, region, is_paid from public.filtered_slots(f)),
  r as (select region, count(*) filter (where is_paid) as paid from s group by region)
  select s.brand_display, s.region, count(*), count(*) filter (where s.is_paid), r.paid,
         count(*) filter (where s.is_paid)::numeric / count(*),
         count(*) filter (where s.is_paid)::numeric / nullif(r.paid, 0)
  from s join r on r.region is not distinct from s.region
  group by s.brand_display, s.region, r.paid
  order by s.region, count(*) desc, s.brand_display
$$;

-- Brand x region: slots split four ways: paid ad only, offer only, both, neither.
create function public.m_promotion_mix(f jsonb)
returns table (
  brand text, region text, slots bigint, paid_only bigint, offer_only bigint, both_paid_and_offer bigint, neither bigint
)
language sql
stable
set search_path = ''
as $$
  select brand_display, region, count(*),
         count(*) filter (where is_paid and not has_offer),
         count(*) filter (where has_offer and not is_paid),
         count(*) filter (where is_paid and has_offer),
         count(*) filter (where not is_paid and not has_offer)
  from public.filtered_slots(f)
  group by brand_display, region
  order by region, count(*) desc, brand_display
$$;

-- Per brand: the spread of the calculated discount over the listings that have one.
create function public.m_discount_by_brand(f jsonb)
returns table (
  brand text, slots bigint, listings bigint, median numeric, p25 numeric, p75 numeric, min numeric, max numeric
)
language sql
stable
set search_path = ''
as $$
  select brand_display, count(*), count(discount_pct_calc),
         percentile_cont(0.5) within group (order by discount_pct_calc)::numeric,
         percentile_cont(0.25) within group (order by discount_pct_calc)::numeric,
         percentile_cont(0.75) within group (order by discount_pct_calc)::numeric,
         min(discount_pct_calc), max(discount_pct_calc)
  from public.filtered_slots(f)
  group by brand_display
  having count(discount_pct_calc) > 0
  order by count(*) desc, brand_display
$$;

-- Brand x unit (ml or g). For each keyword: the brand's median unit price / the median unit price of all slots in
-- that keyword with the same unit. Price index = those ratios averaged, weighted by the brand's priced slots in
-- the keyword. left_out_slots = the brand's slots with no unit price (no parsed size or no price), all units.
create function public.m_price_index(f jsonb)
returns table (
  brand text, unit text, price_index numeric, median_unit_price numeric, priced_slots bigint, left_out_slots bigint
)
language sql
stable
set search_path = ''
as $$
  with s as (select * from public.filtered_slots(f)),
  p as (select * from s where unit_price is not null),
  km as (
    select keyword, pack_unit, percentile_cont(0.5) within group (order by unit_price)::numeric as med
    from p group by keyword, pack_unit
  ),
  bk as (
    select brand_display, keyword, pack_unit, count(*) as n,
           percentile_cont(0.5) within group (order by unit_price)::numeric as med
    from p group by brand_display, keyword, pack_unit
  ),
  idx as (
    select bk.brand_display, bk.pack_unit, sum(bk.n * bk.med / nullif(km.med, 0)) / sum(bk.n) as price_index
    from bk join km on km.keyword = bk.keyword and km.pack_unit = bk.pack_unit
    group by bk.brand_display, bk.pack_unit
  ),
  bm as (
    select brand_display, pack_unit, count(*) as n,
           percentile_cont(0.5) within group (order by unit_price)::numeric as med
    from p group by brand_display, pack_unit
  ),
  lo as (select brand_display, count(*) as n from s where unit_price is null group by brand_display)
  select bm.brand_display, bm.pack_unit, idx.price_index, bm.med, bm.n, coalesce(lo.n, 0)
  from bm
  join idx on idx.brand_display = bm.brand_display and idx.pack_unit = bm.pack_unit
  left join lo on lo.brand_display = bm.brand_display
  order by bm.pack_unit, idx.price_index, bm.brand_display
$$;

-- Keyword x region (keyword x PIN when exactly one region is filtered): the most common pack size and its share of
-- the cell's slots. The label is "<qty> <unit>" when the size parsed, else the raw size text. Ties: the smaller pack
-- (unparsed sizes last, then by label).
create function public.m_pack_size(f jsonb)
returns table (
  keyword text, place text, place_kind text, pack_size text, pack_qty numeric, pack_unit text,
  pack_slots bigint, cell_slots bigint, share numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (
    select keyword,
           case when cardinality(public.f_list(f, 'regions')) = 1 then pin_code else region end as place,
           case when pack_qty is not null then trim_scale(pack_qty)::text || ' ' || pack_unit
                else coalesce(size, '(no size)') end as label,
           pack_qty, pack_unit
    from public.filtered_slots(f)
  ),
  c as (
    select keyword, place, label, pack_qty, pack_unit, count(*) as n,
           sum(count(*)) over (partition by keyword, place) as cell
    from s group by keyword, place, label, pack_qty, pack_unit
  )
  select distinct on (keyword, place)
         keyword, place, case when cardinality(public.f_list(f, 'regions')) = 1 then 'pin' else 'region' end,
         label, pack_qty, pack_unit, n, cell::bigint, n::numeric / cell
  from c
  order by keyword, place, n desc, pack_qty nulls last, pack_unit, label
$$;

-- Brand x keyword: the brand's most common pack size there and its share of the brand's slots there. Same ties.
create function public.m_brand_pack_size(f jsonb)
returns table (
  brand text, keyword text, pack_size text, pack_qty numeric, pack_unit text,
  pack_slots bigint, brand_slots bigint, share numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (
    select brand_display, keyword,
           case when pack_qty is not null then trim_scale(pack_qty)::text || ' ' || pack_unit
                else coalesce(size, '(no size)') end as label,
           pack_qty, pack_unit
    from public.filtered_slots(f)
  ),
  c as (
    select brand_display, keyword, label, pack_qty, pack_unit, count(*) as n,
           sum(count(*)) over (partition by brand_display, keyword) as cell
    from s group by brand_display, keyword, label, pack_qty, pack_unit
  )
  select distinct on (brand_display, keyword)
         brand_display, keyword, label, pack_qty, pack_unit, n, cell::bigint, n::numeric / cell
  from c
  order by brand_display, keyword, n desc, pack_qty nulls last, pack_unit, label
$$;

-- Per brand: slots by store type (express, longtail, super_longtail, other), express share, and store reach =
-- distinct express stores where the brand appears / distinct express stores seen in the filtered slots.
create function public.m_dark_store_mix(f jsonb)
returns table (
  brand text, slots bigint, express_slots bigint, longtail_slots bigint, super_longtail_slots bigint,
  other_slots bigint, express_share numeric, brand_express_stores bigint, all_express_stores bigint,
  store_reach numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (select * from public.filtered_slots(f)),
  t as (select count(distinct merchant_store_id) as stores from s where merchant_type = 'express')
  select s.brand_display, count(*),
         count(*) filter (where s.merchant_type = 'express'),
         count(*) filter (where s.merchant_type = 'longtail'),
         count(*) filter (where s.merchant_type = 'super_longtail'),
         count(*) filter (where s.merchant_type is distinct from 'express'
                            and s.merchant_type is distinct from 'longtail'
                            and s.merchant_type is distinct from 'super_longtail'),
         count(*) filter (where s.merchant_type = 'express')::numeric / count(*),
         count(distinct s.merchant_store_id) filter (where s.merchant_type = 'express'),
         t.stores,
         count(distinct s.merchant_store_id) filter (where s.merchant_type = 'express')::numeric / nullif(t.stores, 0)
  from s, t
  group by s.brand_display, t.stores
  order by count(*) desc, s.brand_display
$$;

-- PIN x store: what was seen where (slots without a store id are left out).
create function public.m_stores_by_pin(f jsonb)
returns table (
  pin_code text, region text, merchant_store_id text, merchant_type text,
  searches bigint, slots bigint, first_day date, last_day date
)
language sql
stable
set search_path = ''
as $$
  select s.pin_code, s.region, s.merchant_store_id, s.merchant_type,
         count(distinct (s.run_id, s.keyword)), count(*), min(s.day), max(s.day)
  from public.filtered_slots(f) s
  where s.merchant_store_id is not null
  group by s.pin_code, s.region, s.merchant_store_id, s.merchant_type
  order by s.pin_code, count(*) desc, s.merchant_store_id, s.region, s.merchant_type
$$;

-- The filtered slots, newest first, one page at a time (page counts from 1; page_size at most 500). Every results
-- column plus brand_display, day, unit_price and the other columns of the slots view.
create function public.m_explore(f jsonb, page int, page_size int)
returns setof public.slots
language plpgsql
stable
set search_path = ''
as $$
begin
  if page is null or page < 1 then
    raise exception 'page must be 1 or more.';
  end if;
  if page_size is null or page_size < 1 or page_size > 500 then
    raise exception 'page_size must be between 1 and 500.';
  end if;
  return query
    select s.* from public.filtered_slots(f) s
    order by s.observed_at desc, s.run_id desc, s.pin_code, s.keyword, s.slot
    limit page_size offset (page - 1) * page_size;
end;
$$;
