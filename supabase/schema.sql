-- Oakhouse Kids Screens database setup.
-- Paste this whole file into Supabase -> SQL Editor -> New query, then click Run.
-- Safe to run again: if you set up an earlier version, running it adds what's new.

create extension if not exists pgcrypto;

-- A deck that has been turned into TV images.
create table if not exists public.lessons (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  source_url text not null,
  presentation_id text not null,
  slides jsonb not null default '[]'::jsonb,   -- [{ "url": "...png", "notes": "speaker notes" }]
  created_at timestamptz not null default now()
);

-- One row per classroom TV. "code" is the short code typed into the TV's browser.
create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  lesson_id uuid references public.lessons(id) on delete set null,
  slide_index integer not null default 0,
  blank boolean not null default false,
  updated_at timestamptz not null default now()
);

-- Added for video support.
-- slides now also hold: "videos": [{ kind: "youtube" | "file", youtubeId, driveId, src, status, box, start, end, autoplay, mute }]
alter table public.lessons add column if not exists aspect real;
alter table public.lessons add column if not exists warnings jsonb not null default '[]'::jsonb;
alter table public.rooms add column if not exists video_playing boolean not null default false;
alter table public.rooms add column if not exists video_nonce integer not null default 0;  -- bumps to restart a video
alter table public.rooms add column if not exists lesson_rev integer not null default 0;   -- bumps when a lesson's videos finish copying

-- The phone remote's secret, kept apart so the public can never read it.
create table if not exists public.room_secrets (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  remote_token text not null
);

-- Security: TVs and phones may READ rooms and lessons. All changes go through the
-- app's server, which checks the remote's secret first.
alter table public.lessons enable row level security;
alter table public.rooms enable row level security;
alter table public.room_secrets enable row level security;

drop policy if exists "read lessons" on public.lessons;
create policy "read lessons" on public.lessons for select to anon, authenticated using (true);

drop policy if exists "read rooms" on public.rooms;
create policy "read rooms" on public.rooms for select to anon, authenticated using (true);
-- (room_secrets has no policies on purpose: only the server can read it.)

-- Table permissions. Newer Supabase projects don't grant these automatically.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on public.rooms, public.lessons, public.room_secrets to service_role;
grant select on public.rooms, public.lessons to anon, authenticated;
revoke all on public.room_secrets from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.rooms, public.lessons from anon, authenticated;

-- Push slide changes to TVs and phones instantly.
alter table public.rooms replica identity full;
do $$
begin
  alter publication supabase_realtime add table public.rooms;
exception when duplicate_object then null;
end $$;

-- Public storage bucket for the slide images.
insert into storage.buckets (id, name, public)
values ('slides', 'slides', true)
on conflict (id) do nothing;

-- ============================================================================
-- Scheduling (added later; safe to run again)
-- ============================================================================

-- Small key/value settings: service times, the scheduler's secret, the site address.
create table if not exists public.settings (
  key text primary key,
  value text,
  updated_at timestamptz not null default now()
);

-- Optional short link for each room's TV, e.g. oakhouse.link/tv2
alter table public.rooms add column if not exists short_link text;

-- A lesson planned ahead: which deck, which rooms, and the window it's on screen
-- (from live_from until archive_at, usually Thursday evening to Sunday lunchtime).
create table if not exists public.schedule_items (
  id uuid primary key default gen_random_uuid(),
  slides_url text not null,
  presentation_id text not null,
  title text not null,
  live_from timestamptz not null,
  archive_at timestamptz not null,
  room_ids uuid[] not null default '{}',
  lesson_id uuid references public.lessons(id) on delete set null,
  status text not null default 'scheduled' check (status in ('scheduled', 'prepared', 'live', 'archived', 'error')),
  error text,
  prepared_at timestamptz,
  went_live_at timestamptz,
  last_reset_at timestamptz,   -- last time the TVs were sent back to slide 1 before a service
  archived_at timestamptz,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  check (archive_at > live_from)
);
create index if not exists schedule_items_live_from on public.schedule_items (live_from);
create index if not exists schedule_items_archive_at on public.schedule_items (archive_at);

-- Only the app's server can use these two tables.
alter table public.settings enable row level security;
alter table public.schedule_items enable row level security;
grant select, insert, update, delete on public.settings, public.schedule_items to service_role;
revoke all on public.settings, public.schedule_items from anon, authenticated;

-- A random secret the scheduled job sends with every call, so only it can trigger the scheduler.
insert into public.settings (key, value)
values ('cron_secret', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;

-- Service times (wall-clock, in time_zone). The first one listed starts the week.
insert into public.settings (key, value) values
  ('services', '[{"day":4,"time":"18:00"},{"day":0,"time":"08:30"},{"day":0,"time":"10:45"}]'),
  ('time_zone', 'America/Los_Angeles')
on conflict (key) do nothing;

-- Every 5 minutes, call the app's /api/cron. The site address is saved into settings
-- automatically the first time someone opens the creator or schedule page.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule(
  'oakhouse-kids-screens-tick',
  '*/5 * * * *',
  $job$
    select net.http_post(
      url := (select value from public.settings where key = 'site_url') || '/api/cron',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select value from public.settings where key = 'cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 290000
    )
    where exists (select 1 from public.settings where key = 'site_url');
  $job$
);
