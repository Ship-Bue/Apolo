-- Rode uma vez no Supabase: SQL Editor > New query > Run.
create table public.items (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('tasks', 'expenses', 'workouts', 'sessions', 'settings')),
  id text not null check (length(id) between 1 and 200),
  data jsonb not null default '{}' check (length(data::text) < 200000),
  deleted boolean not null default false,
  rev bigint not null default 0,
  primary key (user_id, kind, id)
);
create index items_user_rev on public.items (user_id, rev);
create sequence public.items_rev;
revoke all on sequence public.items_rev from anon, authenticated;

-- Numera cada alteração; a trava por usuário garante que a ordem dos números seja a ordem de gravação.
create function public.items_set_rev() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text, 0));
  new.rev := pg_catalog.nextval('public.items_rev');
  return new;
end $$;
revoke all on function public.items_set_rev() from public, anon, authenticated;
create trigger items_set_rev before insert or update on public.items
  for each row execute function public.items_set_rev();

-- Cada conta só enxerga e altera os próprios dados.
alter table public.items enable row level security;
revoke all on public.items from anon, authenticated;
grant select, insert, update on public.items to authenticated;
create policy "ler os proprios" on public.items for select to authenticated using ((select auth.uid()) = user_id);
create policy "criar os proprios" on public.items for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "alterar os proprios" on public.items for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
