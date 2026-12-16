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
