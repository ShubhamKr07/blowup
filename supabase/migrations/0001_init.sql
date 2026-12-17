-- Part 1 of 4: scheduled-sweep data. Spec: docs/superpowers/specs/2026-12-18-supabase-data-design.md, section 3.
-- Applied through the Supabase connector; kept here so the project can be rebuilt.

create table public.pins (
  pin text primary key,
  region text,
  city text,
  area text,
  search boolean not null default true
);

create table public.keywords (
  keyword text primary key,
  category text,
  category_rank int,  -- rotation order: category rank, then keyword A to Z
  active boolean not null default true
);

create table public.runs (
  run_id text primary key,
  started_at timestamptz,
  ended_at timestamptz,
  keywords text[],
  pins int,
  rows int,
  status text check (status in ('done', 'capped', 'blocked', 'partial', 'error')),
  blinkit_requests int,
  nominatim_requests int,
  errors int,
  left_out jsonb,
  error text,
  duplicates_dropped int not null default 0,
  files_missing boolean not null default false,
  pushed_at timestamptz
);

-- One column per raw_response_model.DB_COLUMNS entry ("Run ID" is run_id); the selftest checks they match.
create table public.results (
  run_id text not null references public.runs on delete cascade,
  observed_at timestamptz,
  source text,
  keyword text,
  region text,
  city text,
  pin_code text,
  platform text,
  category text,
  area text,
  slot int,
  product text,
  size text,
  selling_price_rs numeric,
  mrp_rs numeric,
  sponsored boolean,
  in_stock boolean,
  brand text,
  matched_alias text,
  read text,
  notes text,
  screenshot text,
  check_key text,
  product_id text,
  merchant_store_id text,
  merchant_type text,
  eta_identifier text,
  product_type text,
  category_l0 text,
  category_l1 text,
  category_l2 text,
  rating numeric,
  offer text,
  offer_type text,
  discount_rs numeric,
  discount_pct numeric,
  inventory_units int,
  inventory_limit int,
  inventory_text text,
  currency text,
  badge text,
  product_state text,
  ad_type text,
  ad_campaign_id text,
  ad_subcampaign_id text,
  ad_cost_id text,
  ad_asset_id text,
  widget_type text,
  widget_variation text,
  product_highlights_id text,
  search_result_reason text,
  primary key (run_id, pin_code, keyword, slot)
);

create index results_keyword_observed_at on public.results (keyword, observed_at);
create index results_brand on public.results (brand);
create index results_pin_code on public.results (pin_code);

-- Supabase grants this by default; stated here so the migration does not depend on it.
grant select, insert, update, delete on public.pins, public.keywords, public.runs, public.results to service_role;

-- Row level security on, no policies: the public (anon) key reads and writes nothing. Part 2 adds read policies.
alter table public.pins enable row level security;
alter table public.keywords enable row level security;
alter table public.runs enable row level security;
alter table public.results enable row level security;

-- One transaction: the run and all its rows are in, or nothing changed.
create function public.push_run(run jsonb, rows jsonb)
returns int
language plpgsql
set search_path = ''
as $$
declare
  n int;
begin
  -- Every row must belong to this run (a missing run_id counts as different): checked before any write.
  if exists (select 1 from jsonb_array_elements(push_run.rows) r
             where r ->> 'run_id' is distinct from push_run.run ->> 'run_id') then
    raise exception 'push_run: every row must belong to run %', push_run.run ->> 'run_id';
  end if;
  insert into public.runs
  select * from jsonb_populate_record(null::public.runs, push_run.run || jsonb_build_object('pushed_at', now()))
  on conflict (run_id) do update set
    started_at = excluded.started_at,
    ended_at = excluded.ended_at,
    keywords = excluded.keywords,
    pins = excluded.pins,
    rows = excluded.rows,
    status = excluded.status,
    blinkit_requests = excluded.blinkit_requests,
    nominatim_requests = excluded.nominatim_requests,
    errors = excluded.errors,
    left_out = excluded.left_out,
    error = excluded.error,
    duplicates_dropped = excluded.duplicates_dropped,
    files_missing = excluded.files_missing,
    pushed_at = excluded.pushed_at;  -- now(), in the same transaction as the rows below
  delete from public.results where run_id = push_run.run ->> 'run_id';
  insert into public.results
  select * from jsonb_populate_recordset(null::public.results, push_run.rows);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Postgres grants execute to public by default: revoke it there too, or anon could still call push_run.
revoke execute on function public.push_run(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.push_run(jsonb, jsonb) to service_role;
