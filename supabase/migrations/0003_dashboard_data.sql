-- Part 2 of 4: market dashboard. Spec: docs/superpowers/specs/2026-12-18-market-dashboard-design.md, sections 4.1 to 4.4.
-- Applied through the Supabase connector; kept here so the project can be rebuilt.

-- 4.2: one normalised key per brand: lower case, & becomes "and", everything that is not a letter, digit or space
-- removed, runs of spaces collapsed, trimmed. 'Dot & Key', 'DOT & KEY' and 'Dot and Key' all give 'dot and key'.
create function public.brand_key(t text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select btrim(regexp_replace(
           regexp_replace(lower(replace(t, '&', ' and ')), '[^[:alnum:] ]', '', 'g'),
           ' +', ' ', 'g'))
$$;

-- Date predicates in base_slots stay on the raw timestamptz column so PostgreSQL can use this index
-- before the slots view parses sizes and normalises brands.
create index results_observed_at on public.results (observed_at);
create index results_brand_key on public.results (public.brand_key(brand));

-- 4.2: the admin's corrections for names the rule cannot join (e.g. 'be minimalist' to 'Minimalist').
create table public.brand_aliases (
  alias_key text primary key check (alias_key = public.brand_key(alias_key)),
  brand text not null
);
alter table public.brand_aliases enable row level security;
revoke all on table public.brand_aliases from anon, authenticated, public;
grant select, insert, update, delete on table public.brand_aliases to authenticated;

-- 4.3: every results column, plus what the metrics need. security_invoker: the view runs with the caller's
-- permissions, so row level security on results and brand_aliases applies.
create view public.slots with (security_invoker = true) as
with names as materialized (
  -- the most frequent raw brand per key over all slots; ties: alphabetically first
  select distinct on (k) k, brand
  from (select public.brand_key(brand) as k, brand, count(*) as n
        from public.results
        where brand is not null and public.brand_key(brand) <> ''
        group by 1, 2) c
  order by k, n desc, brand
), parsed0 as (
  select r.*,
         regexp_match(r.size, '^\s*(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(ml|l|g|kg)\s*$', 'i') as m,
         public.brand_key(coalesce(r.brand, '')) as bk
  from public.results r
), parsed as (
  select q.*,
         case when q.m is not null
              then coalesce(q.m[1]::numeric, 1) * q.m[2]::numeric
                   * case when lower(q.m[3]) in ('l', 'kg') then 1000 else 1 end end as pack_qty
  from parsed0 q
)
select p.run_id, p.observed_at, p.source, p.keyword, p.region, p.city, p.pin_code, p.platform, p.category, p.area,
       p.slot, p.product, p.size, p.selling_price_rs, p.mrp_rs, p.sponsored, p.in_stock, p.brand, p.matched_alias,
       p.read, p.notes, p.screenshot, p.check_key, p.product_id, p.merchant_store_id, p.merchant_type,
       p.eta_identifier, p.product_type, p.category_l0, p.category_l1, p.category_l2, p.rating, p.offer,
       p.offer_type, p.discount_rs, p.discount_pct, p.inventory_units, p.inventory_limit, p.inventory_text,
       p.currency, p.badge, p.product_state, p.ad_type, p.ad_campaign_id, p.ad_subcampaign_id, p.ad_cost_id,
       p.ad_asset_id, p.widget_type, p.widget_variation, p.product_highlights_id, p.search_result_reason,
       (p.observed_at at time zone 'Asia/Kolkata')::date as day,
       p.bk as brand_key,
       case when p.bk = '' then '(no brand)'
            else coalesce(a.brand, n.brand) end as brand_display,
       coalesce(p.sponsored, false) as is_paid,
       coalesce(btrim(p.offer), '') <> '' as has_offer,
       case when p.mrp_rs > 0 and p.selling_price_rs is not null
            then (p.mrp_rs - p.selling_price_rs) / p.mrp_rs end as discount_pct_calc,
       p.pack_qty,
       case lower(p.m[3]) when 'ml' then 'ml' when 'l' then 'ml' when 'g' then 'g' when 'kg' then 'g' end as pack_unit,
       case when p.selling_price_rs is not null and p.pack_qty > 0
            then p.selling_price_rs / p.pack_qty * 100 end as unit_price
from parsed p
left join public.brand_aliases a on a.alias_key = p.bk
left join names n on n.k = p.bk;

-- 4.4: the filter list for one key: missing or null is empty (= all); anything but a list of text is an error.
create function public.f_list(f jsonb, k text)
returns text[]
language plpgsql
stable
set search_path = ''
as $$
begin
  if f -> k is null or jsonb_typeof(f -> k) = 'null' then
    return '{}';
  end if;
  if jsonb_typeof(f -> k) <> 'array'
     or exists (select 1 from jsonb_array_elements(f -> k) e where jsonb_typeof(e) <> 'string') then
    raise exception '% must be a list of text values.', k;
  end if;
  return array(select jsonb_array_elements_text(f -> k));
end;
$$;

-- 4.4: the optional cycle filter: null when missing, else a whole number.
create function public.f_cycle(f jsonb)
returns int
language plpgsql
stable
set search_path = ''
as $$
begin
  if f -> 'cycle' is null or jsonb_typeof(f -> 'cycle') = 'null' then
    return null;
  end if;
  if jsonb_typeof(f -> 'cycle') <> 'number' or (f ->> 'cycle')::numeric <> trunc((f ->> 'cycle')::numeric)
     or abs((f ->> 'cycle')::numeric) > 2147483647 then
    raise exception 'cycle must be a whole number.';
  end if;
  return (f ->> 'cycle')::int;
end;
$$;

-- 4.4: the checked date range. Every metric function starts here, so a malformed f gets one plain message.
-- With a cycle the dates are not required and are ignored: the range is the days that cycle's slots span
-- (today, if it has none).
create function public.f_range(f jsonb, lookback int default 0)
returns table (d1 date, d2 date)
language plpgsql
stable
set search_path = ''
as $$
declare
  c int;
  a date;
  b date;
  lim int := 366;
begin
  if jsonb_typeof(f) is distinct from 'object' then
    raise exception 'Filters need "from" and "to" dates (YYYY-MM-DD).';
  end if;
  c := public.f_cycle(f);
  if c is not null then
    select min((r.observed_at at time zone 'Asia/Kolkata')::date), max((r.observed_at at time zone 'Asia/Kolkata')::date)
      into a, b
    from public.results r join public.runs u on u.run_id = r.run_id
    where u.cycle = c;
    return query select coalesce(a, (now() at time zone 'Asia/Kolkata')::date), coalesce(b, (now() at time zone 'Asia/Kolkata')::date);
    return;
  end if;
  if coalesce(f ->> 'from', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(f ->> 'to', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Filters need "from" and "to" dates (YYYY-MM-DD).';
  end if;
  begin
    a := (f ->> 'from')::date;
    b := (f ->> 'to')::date;
  exception when others then
    raise exception 'Filters need "from" and "to" dates (YYYY-MM-DD).';
  end;
  if a > b then
    raise exception 'The "from" date is after the "to" date.';
  end if;
  -- lookback: extra days an internal caller (m_sos_trend's rotation look-back) may add; capped at R - 1, so no caller can stretch the limit further.
  if coalesce(lookback, 0) > 0 then
    lim := 366 + least(lookback, public.cycle_window_days() - 1);  -- cycle_window_days lives in 0004; only reached with a look-back
  end if;
  if b - a + 1 > lim then
    raise exception 'The date range is longer than 366 days.';
  end if;
  return query select a, b;
end;
$$;

-- 4.4: the slots that match f (the days of from..to, or the runs of the cycle), before the top-N cap.
create function public.base_slots(f jsonb, lookback int default 0)
returns setof public.slots
language plpgsql
stable
set search_path = ''
as $$
declare
  r record;
  cyc int := public.f_cycle(f);
  regions text[] := public.f_list(f, 'regions');
  pins text[] := public.f_list(f, 'pins');
  cats text[] := public.f_list(f, 'categories');
  kws text[] := public.f_list(f, 'keywords');
  mts text[] := public.f_list(f, 'merchant_types');
begin
  select * into r from public.f_range(f, lookback);
  return query
    select s.* from public.slots s
    where (s.observed_at >= (r.d1::timestamp without time zone at time zone 'Asia/Kolkata')
           and s.observed_at < ((r.d2 + 1)::timestamp without time zone at time zone 'Asia/Kolkata'))
      and (cyc is null or s.run_id in (select u.run_id from public.runs u where u.cycle = cyc))
      and (cardinality(regions) = 0 or s.region = any (regions))
      and (cardinality(pins) = 0 or s.pin_code = any (pins))
      and (cardinality(cats) = 0 or s.category = any (cats))
      and (cardinality(kws) = 0 or s.keyword = any (kws))
      and (cardinality(mts) = 0 or s.merchant_type = any (mts));
end;
$$;

-- 4.1: N = the smallest top_n among the runs in the filtered slots (a run with top_n null counts as 10); 10 if none.
create function public.top_n_cap(f jsonb, lookback int default 0)
returns int
language sql
stable
set search_path = ''
as $$
  select coalesce(min(coalesce(r.top_n, 10)), 10)::int
  from public.runs r
  where r.run_id in (select b.run_id from public.base_slots(f, lookback) b)
$$;

-- 4.4: the filtered slots every metric works from: base_slots, keeping slot <= N.
create function public.filtered_slots(f jsonb)
returns setof public.slots
language sql
stable
set search_path = ''
as $$
  with b as materialized (
    select s.* from public.base_slots(f) s
  ), cap as (
    select coalesce(min(coalesce(r.top_n, 10)), 10)::int as n
    from public.runs r
    where exists (select 1 from b where b.run_id = r.run_id)
  )
  select b.* from b cross join cap where b.slot <= cap.n
$$;
