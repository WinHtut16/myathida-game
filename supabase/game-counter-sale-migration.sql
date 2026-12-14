-- ============================================================================
-- game-counter-sale-migration.sql
--
-- Run in the FUTSAL Supabase project (mmyjtvlnuizpwktpkuij), AFTER every other
-- game-*.sql file, and BEFORE the app code that uses it goes live.
-- IDEMPOTENT. Safe to re-run.
--
-- Counter sales: snacks and drinks sold to someone who is not playing. Same
-- idea as CueX billiards (billiards-counter-sale-migration.sql): a counter
-- sale is a closed session with no station, no time, no customer and no
-- payment method. It reuses order_lines for the lines, stock_movements for the
-- shelf, total/snacks_total for every revenue figure, and the existing
-- snack-edit and void flows.
--
-- Differences from billiards, on purpose:
--   * An explicit is_counter_sale flag. A null station_id cannot be the
--     marker here, because deleting a station already sets its past sessions'
--     station_id to null (game-station-delete-migration.sql).
--   * Only products WITH a stock count can be sold at the counter, and only up
--     to what is on the shelf. A product whose stock is "—" (null, untracked)
--     is refused.
--
--   1. sessions.is_counter_sale, tier nullable, minutes may be 0 on a counter
--      sale only, and a shape check that keeps a counter sale time-free.
--   2. counter_sale_guard: a readable error if anything tries to add a
--      station, time or customer to a counter sale (correct_session,
--      set_session_customer, a direct update), or turn a session into one.
--   3. game.record_counter_sale(p_items, p_label): one call, closed and paid at
--      once, stock taken off.
--   4. void_session: voiding a counter sale always returns its items to stock.
--   5. The checkout audit row says "counter sale" instead of "0 min on ...".
--
-- Points need no change: a counter sale has no customer, so the points trigger
-- posts nothing.
-- ============================================================================

begin;

do $$
begin
  if to_regclass('game.stock_movements') is null
     or to_regprocedure('game.close_session(uuid,text,integer)') is null then
    raise exception 'Run the earlier game-*.sql migrations first. Nothing was changed.';
  end if;
end $$;

-- ── 1. Columns and shape ───────────────────────────────────────────────────
alter table game.sessions
  add column if not exists is_counter_sale boolean not null default false;

-- A counter sale has no station, so it has no tier either.
alter table game.sessions alter column tier drop not null;

-- minutes > 0 becomes: > 0, or exactly 0 on a counter sale.
do $$
declare
  v_con text;
begin
  for v_con in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'game.sessions'::regclass
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) = 'CHECK ((minutes > 0))'
  loop
    execute format('alter table game.sessions drop constraint %I', v_con);
  end loop;
end $$;

-- The schema's inline check is normally named this; dropped by name too in
-- case its stored text differs from the one matched above.
alter table game.sessions drop constraint if exists sessions_minutes_check;
alter table game.sessions drop constraint if exists sessions_minutes_positive;
alter table game.sessions add constraint sessions_minutes_positive
  check (minutes > 0 or (is_counter_sale and minutes = 0));

alter table game.sessions drop constraint if exists sessions_counter_sale_shape;
alter table game.sessions add constraint sessions_counter_sale_shape
  check (
    (not is_counter_sale and tier is not null)
    or (is_counter_sale
        and station_id is null
        and tier is null
        and status = 'closed'
        and minutes = 0
        and charged_minutes = 0
        and playtime_total = 0
        and customer_id is null)
  );

comment on column game.sessions.is_counter_sale is
  'True for a counter sale: snacks/drinks only, no station, no time, no customer,
   no payment method (see game-counter-sale-migration.sql).';

-- ── 2. Guard ──────────────────────────────────────────────────────────────
create or replace function game.counter_sale_guard()
returns trigger
language plpgsql
set search_path = game, public as $$
begin
  if new.is_counter_sale is distinct from old.is_counter_sale then
    raise exception 'A session cannot be turned into a counter sale or back.'
      using errcode = '23514';
  end if;
  if old.is_counter_sale and (
       new.station_id is not null
       or new.tier is not null
       or coalesce(new.minutes, 0) <> 0
       or coalesce(new.charged_minutes, 0) <> 0
       or coalesce(new.playtime_total, 0) <> 0
     ) then
    raise exception 'This is a counter sale. It has no station time to correct.'
      using errcode = '23514';
  end if;
  if old.is_counter_sale and new.customer_id is not null then
    raise exception 'A counter sale has no customer and earns no points.'
      using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists counter_sale_guard on game.sessions;
create trigger counter_sale_guard
  before update on game.sessions
  for each row execute function game.counter_sale_guard();

-- ── 3. Record a counter sale ──────────────────────────────────────────────
create or replace function game.record_counter_sale(
  p_items jsonb,
  p_label text default null
)
returns game.sessions
language plpgsql security definer
set search_path = game, public as $$
declare
  s         sessions%rowtype;
  v_snacks  numeric := 0;
  v_lines   int := 0;
  v_item    jsonb;
  v_product products%rowtype;
  v_qty     int;
  v_line    numeric;
  v_now     timestamptz := now();
begin
  if not game.is_active_staff() then
    raise exception 'Not authorised to record sales for the game shop.'
      using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Add at least one item.' using errcode = '22023';
  end if;

  insert into sessions (
    station_id, station_name, tier, rate_per_hour, sold_pricing,
    minutes, charged_minutes, playtime_total, snacks_total, total,
    label, created_by, status, ended_at, paid_at, payment_method, is_counter_sale
  ) values (
    null, 'Counter sale', null, 0, null,
    0, 0, 0, 0, 0,
    nullif(btrim(coalesce(p_label, '')), ''), auth.uid(), 'closed', v_now, v_now, null, true
  ) returning * into s;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_qty := coalesce((v_item->>'qty')::int, 0);
    continue when v_qty <= 0;

    -- for update: two staff selling the last can at once must not both win.
    select * into v_product from products
     where id = (v_item->>'productId')::uuid
       for update;
    if not found then
      raise exception 'Unknown product in order.' using errcode = '23503';
    end if;
    if not v_product.active then
      raise exception '% is no longer on sale.', v_product.name_en using errcode = '23514';
    end if;
    if v_product.stock is null then
      raise exception '% has no stock count, so it cannot be sold at the counter.',
        v_product.name_en using errcode = '23514';
    end if;
    if v_product.stock < v_qty then
      raise exception 'Not enough % in stock (% left, % requested).',
        v_product.name_en, v_product.stock, v_qty using errcode = '23514';
    end if;

    v_line   := v_product.price * v_qty;
    v_snacks := v_snacks + v_line;
    v_lines  := v_lines + 1;

    insert into order_lines (session_id, product_id, product_name, qty, unit_price, line_total)
    values (s.id, v_product.id, v_product.name_en, v_qty, v_product.price, v_line);

    update products set stock = stock - v_qty where id = v_product.id;
    insert into stock_movements (product_id, change, reason, session_id, created_by)
      values (v_product.id, -v_qty, 'sale', s.id, auth.uid());
  end loop;

  -- An empty sale is a mistake, not a record. Raising rolls the insert back.
  if v_lines = 0 then
    raise exception 'Add at least one item.' using errcode = '22023';
  end if;

  -- Fires the checkout audit trigger (after update of total) exactly once.
  update sessions set snacks_total = v_snacks, total = v_snacks
   where id = s.id
  returning * into s;

  return s;
end $$;

-- ── 4. Voiding a counter sale always restocks ─────────────────────────────
-- Mechanical copy of game.void_session from game-corrections-migration.sql;
-- the only edit is the marked `or s.is_counter_sale`.
create or replace function game.void_session(
  p_session_id  uuid,
  p_reason      text,
  p_void_snacks boolean default false
)
returns void language plpgsql security definer
set search_path = game, public as $$
declare
  s  game.sessions%rowtype;
  ol record;
  v_snacks numeric;
begin
  -- Superadmin only. Zeroing takings is exactly the operation someone would
  -- reach for to hide a till discrepancy, so it stays with the owner.
  if not game.is_superadmin() then
    raise exception 'Only a superadmin can correct a recorded session.'
      using errcode = '42501';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'A reason is required.' using errcode = '22023';
  end if;

  -- for update: two people correcting the same session at once would otherwise
  -- return stock twice.
  select * into s from game.sessions
   where id = p_session_id and void_reason is null
   for update;
  if not found then
    raise exception 'Session not found, or it has already been corrected.'
      using errcode = '23503';
  end if;

  v_snacks := s.snacks_total;

  -- Snacks are optional to reverse, and default to NOT reversing: the usual
  -- correction is a mistyped duration, where the customer really did drink the
  -- Coke. Returning it to stock by default would quietly inflate the shelf
  -- count every time someone fixed a typo.
  -- A counter sale is nothing but snacks: voiding it always puts them back.
  if p_void_snacks or s.is_counter_sale then
    for ol in select product_id, qty from game.order_lines where session_id = s.id
    loop
      if ol.product_id is not null then
        update game.products
           set stock = stock + ol.qty
         where id = ol.product_id and stock is not null;

        insert into game.stock_movements
          (product_id, change, reason, session_id, created_by, note)
        values
          (ol.product_id, ol.qty, 'void_return', s.id, auth.uid(), p_reason);
      end if;
    end loop;
    v_snacks := 0;
  end if;

  update game.sessions
     set playtime_total = 0,
         snacks_total   = v_snacks,
         total          = v_snacks,
         void_reason    = btrim(p_reason),
         voided_by      = auth.uid(),
         voided_at      = now()
   where id = s.id;
end $$;

-- ── 5. Checkout audit row ─────────────────────────────────────────────────
-- Mechanical copy of the version in game-live-sessions-migration.sql, with
-- the counter sale branch added at the top.
create or replace function public.audit_game_session_recorded()
returns trigger language plpgsql security definer
set search_path = game, public as $$
begin
  -- A counter sale has no station, time or payment to describe.
  if new.is_counter_sale then
    begin
      perform public.audit(
        'game', 'session.counter_sale',
        format('Recorded a counter sale for %s.', coalesce(new.total, 0)),
        'session', new.id::text, 'Counter sale',
        jsonb_build_object('total', new.total, 'label', new.label),
        new.created_by
      );
    exception when others then
      raise warning 'audit_game_session_recorded failed for session %: %', new.id, sqlerrm;
    end;
    return new;
  end if;

  begin
    perform public.audit(
      'game',
      case when new.started_at is null then 'session.recorded' else 'session.closed' end,
      format('%s %s min on %s for %s.%s%s',
             case when new.started_at is null then 'Recorded' else 'Closed' end,
             new.charged_minutes,
             coalesce(new.station_name, 'a station'),
             coalesce(new.total, 0),
             case when coalesce(new.snacks_total, 0) > 0
                  then format(' Includes %s of snacks.', new.snacks_total) else '' end,
             case when coalesce(new.waived_minutes, 0) > 0
                  then format(' Waived %s min.', new.waived_minutes) else '' end),
      'session', new.id::text, new.station_name,
      jsonb_build_object(
        'station',         new.station_name,
        'tier',            new.tier,
        'minutes',         new.minutes,
        'charged_minutes', new.charged_minutes,
        'waived_minutes',  coalesce(new.waived_minutes, 0),
        'playtime_total',  new.playtime_total,
        'snacks_total',    new.snacks_total,
        'total',           new.total,
        'payment_method',  new.payment_method,
        'label',           new.label
      ),
      new.created_by
    );
  exception when others then
    -- The till must not stop because the log did. See audit-operations-migration.sql.
    raise warning 'audit_game_session_recorded failed for session %: %', new.id, sqlerrm;
  end;
  return new;
end $$;

-- ── 6. Grants ─────────────────────────────────────────────────────────────
revoke all on function game.record_counter_sale(jsonb, text) from public, anon;
grant execute on function game.record_counter_sale(jsonb, text) to authenticated;
revoke all on function game.counter_sale_guard() from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';

-- VERIFY
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--    where conrelid = 'game.sessions'::regclass and conname like 'sessions_%';
--   select is_counter_sale, count(*), sum(total) from game.sessions
--    where status = 'closed' group by 1;
