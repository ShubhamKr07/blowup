-- A sweep the owner stops from the portal is recorded with status 'stopped' and pushed like any other run.
alter table public.runs drop constraint if exists runs_status_check;
alter table public.runs add constraint runs_status_check
  check (status in ('done', 'capped', 'blocked', 'partial', 'error', 'stopped'));
