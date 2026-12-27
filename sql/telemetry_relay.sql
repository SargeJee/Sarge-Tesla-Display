-- Sarge Tesla Pro — car-screen relay (web dashboard <-> phone app)
-- Run once in Supabase Dashboard -> SQL Editor, in the SAME project as the forum.
--
-- Two owner-only tables (Row Level Security: auth.uid() = user_id):
--   telemetry_live : one row per account, upserted by the phone app while
--                    "Share live to web" is ON
--   app_commands   : safe app commands queued from the web page, polled and
--                    finished by the phone app
--
-- Requires the forum schema first (forum_schema.sql) because both the phone
-- and the web page sign in with the same Supabase Auth account.

create extension if not exists pgcrypto;

-- Live telemetry snapshot ------------------------------------------------------
create table if not exists public.telemetry_live (
    user_id uuid primary key references auth.users(id) on delete cascade,
    updated_at timestamptz not null default now(),
    phone_ts bigint,
    connected boolean not null default false,
    fresh boolean not null default false,
    soc double precision,
    soc_min double precision,
    soc_max double precision,
    rated_range_mi double precision,
    ideal_range_mi double precision,
    pack_voltage_v double precision,
    pack_current_a double precision,
    pack_power_kw double precision,
    mech_power_kw double precision,
    speed_mph double precision,
    cell_temp_min_c double precision,
    cell_temp_max_c double precision,
    ambient_temp_c double precision,
    cabin_temp_c double precision,
    v12_v double precision,
    odometer_km double precision,
    brick_min_v double precision,
    brick_max_v double precision,
    soh_pct double precision,
    charge_status integer,
    charge_mins integer,
    front_power_kw double precision,
    rear_power_kw double precision,
    -- everything the phone app currently has (metrics list + cell voltages):
    extra jsonb
);

-- For projects that already ran the first version of this script:
alter table public.telemetry_live add column if not exists extra jsonb;

alter table public.telemetry_live enable row level security;

drop policy if exists "telemetry_own_select" on public.telemetry_live;
create policy "telemetry_own_select" on public.telemetry_live
    for select to authenticated using (auth.uid() = user_id);

drop policy if exists "telemetry_own_insert" on public.telemetry_live;
create policy "telemetry_own_insert" on public.telemetry_live
    for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "telemetry_own_update" on public.telemetry_live;
create policy "telemetry_own_update" on public.telemetry_live
    for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "telemetry_own_delete" on public.telemetry_live;
create policy "telemetry_own_delete" on public.telemetry_live
    for delete to authenticated using (auth.uid() = user_id);

-- Remote command queue (phone app actions only — nothing is written to the car)
create table if not exists public.app_commands (
    id bigint generated always as identity primary key,
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    action text not null check (char_length(action) between 1 and 40),
    arg text not null default '',
    status text not null default 'pending' check (status in ('pending', 'done', 'error')),
    result text not null default '',
    created_at timestamptz not null default now(),
    finished_at timestamptz
);

create index if not exists app_commands_pending_idx
    on public.app_commands (user_id, status, created_at desc);

alter table public.app_commands enable row level security;

drop policy if exists "commands_own_select" on public.app_commands;
create policy "commands_own_select" on public.app_commands
    for select to authenticated using (auth.uid() = user_id);

drop policy if exists "commands_own_insert" on public.app_commands;
create policy "commands_own_insert" on public.app_commands
    for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "commands_own_update" on public.app_commands;
create policy "commands_own_update" on public.app_commands
    for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "commands_own_delete" on public.app_commands;
create policy "commands_own_delete" on public.app_commands
    for delete to authenticated using (auth.uid() = user_id);

-- Grants (Supabase's default privileges normally cover these already)
grant select, insert, update, delete on public.telemetry_live to authenticated;
grant select, insert, update, delete on public.app_commands to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Supported app_commands.action values (sent by the web page, run by the phone app):
--   ping, status
--   csv_on, csv_off        start/stop CSV telemetry recording
--   raw_on, raw_off        start/stop raw console log recording
--   can_on, can_off        start/stop raw CAN frame dump recording
--   trip_new, trip_reset   start a fresh trip / clear trip totals
--   obd_start, obd_stop    start/stop the Bluetooth OBD link
--   log_on, log_off        toggle the automatic activity log
