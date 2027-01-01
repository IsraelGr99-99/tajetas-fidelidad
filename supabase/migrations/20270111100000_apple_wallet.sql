-- =====================================================================
-- Apple Wallet (ADR-053).
-- - El pase de Apple usa `wallet_passes` con platform = 'apple'; `object_id` es su número de serie, al azar.
-- - Cada cambio visible le da un número creciente (`update_seq`): es la etiqueta que guarda el iPhone para preguntar
--   «¿qué cambió desde…?». Se calcula al consultar, así que un aviso perdido nunca esconde un cambio.
-- - Aparatos y registros viven en `private`. Del identificador del aparato solo se guarda su huella.
-- Aditiva: Google Wallet no cambia y la app anterior sigue funcionando.
-- Todo es solo para service_role: ni clientes ni personal ven ni ejecutan nada de esto.
-- Reversión (migración nueva, con la app anterior puesta): borrar las funciones wallet_apple_*, las dos tablas, la
-- secuencia, las filas 'apple' de wallet_passes y las cuatro columnas.
-- =====================================================================
set lock_timeout = '5s';

create sequence private.wallet_apple_seq as bigint;
revoke all on sequence private.wallet_apple_seq from public, anon, authenticated;

alter table public.wallet_passes
  add column update_seq bigint,
  add column served_seq bigint,
  add column served_at timestamptz,
  add column synced_design text;
comment on column public.wallet_passes.update_seq is 'Solo Apple: número del último cambio visible. Crece con cada cambio de la tarjeta o del negocio.';
comment on column public.wallet_passes.served_seq is 'Solo Apple: cambio que llevaba la última descarga terminada.';
comment on column public.wallet_passes.synced_design is 'Solo Apple: huella del negocio (marca, regla y estado) a la que corresponde update_seq.';

create table private.wallet_apple_devices (
  device_hash text primary key check (device_hash ~ '^[0-9a-f]{64}$'),
  push_token text not null check (push_token ~ '^[0-9a-f]+$' and length(push_token) between 32 and 400),
  token_at timestamptz not null default now()
);
alter table private.wallet_apple_devices enable row level security;
revoke all on private.wallet_apple_devices from public, anon, authenticated;
comment on table private.wallet_apple_devices is 'iPhone, iPad o reloj con algún pase. Se borra con su último registro o cuando Apple dice que su token ya no vale.';

create table private.wallet_apple_registrations (
  device_hash text not null references private.wallet_apple_devices (device_hash) on delete cascade,
  card_id uuid not null references public.loyalty_cards (id) on delete cascade,
  created_at timestamptz not null default now(),
  /** Último cambio del que este aparato ya preguntó. */
  listed_seq bigint,
  /** Último cambio que Apple aceptó avisar a este aparato. */
  pushed_seq bigint,
  /** Veces que se repitió el aviso de `pushed_seq` sin que el aparato viniera. */
  repeats integer not null default 0,
  attempts integer not null default 0,
  retry_at timestamptz,
  last_error text check (length(last_error) <= 100),
  primary key (device_hash, card_id)
);
create index wallet_apple_registrations_card_idx on private.wallet_apple_registrations (card_id);
alter table private.wallet_apple_registrations enable row level security;
revoke all on private.wallet_apple_registrations from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Contenido del pase
-- ---------------------------------------------------------------------------
/** Lo del negocio que se ve en el pase: lo mismo que en Google, más los colores y el dibujo del sello. */
create function private.wallet_apple_business_json(p_business_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.wallet_business_json(b.id) || jsonb_build_object(
    'secondary_color', b.card_secondary_color, 'text_color', b.card_text_color, 'stamp_icon', b.card_stamp_icon)
  from public.businesses b where b.id = p_business_id
$$;

create function private.wallet_apple_design(p_business_id uuid, p_render text)
returns text language sql stable security definer set search_path = '' as $$
  select md5(p_render || private.wallet_apple_business_json(p_business_id)::text)
$$;

/**
 * Da número nuevo al pase si algo visible cambió, y lo devuelve con candado. El número se toma ya con el candado:
 * por eso nunca queda por debajo de una etiqueta que un aparato ya recibió. Si la tarjeta cambia justo después de leerla,
 * el pase queda anotado con la versión vieja y se vuelve a avisar: el error posible es un aviso de más, no uno de menos.
 */
create function private.wallet_apple_touch(p_card_id uuid, p_render text)
returns public.wallet_passes language plpgsql volatile security definer set search_path = '' as $$
declare
  v_pass public.wallet_passes;
  v_version bigint;
  v_design text;
begin
  select * into v_pass from public.wallet_passes where card_id = p_card_id and platform = 'apple' for update;
  if not found then return null; end if;
  select c.version into v_version from public.loyalty_cards c where c.id = p_card_id;
  v_design := private.wallet_apple_design(v_pass.business_id, p_render);
  if v_pass.update_seq is null or v_pass.synced_version is distinct from v_version or v_pass.synced_design is distinct from v_design then
    update public.wallet_passes set update_seq = nextval('private.wallet_apple_seq'), synced_version = v_version, synced_design = v_design
      where card_id = p_card_id and platform = 'apple' returning * into v_pass;
  end if;
  return v_pass;
end $$;

create function private.wallet_apple_content(p_pass public.wallet_passes)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', true, 'serial', p_pass.object_id, 'seq', p_pass.update_seq,
    'card', public.wallet_card_snapshot(p_pass.card_id) - 'google_object_id' - 'google_synced_version',
    'business', private.wallet_apple_business_json(p_pass.business_id))
$$;

/** Pase que pide el cliente con su sesión. Mismas reglas que Google: tarjeta activa y programa abierto. */
create function public.wallet_apple_issue(p_card_id uuid, p_render text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_card public.loyalty_cards;
  v_pass public.wallet_passes;
begin
  select * into v_card from public.loyalty_cards where id = p_card_id;
  if not found or not exists (select 1 from public.customers where id = v_card.customer_id and status = 'active') then
    return jsonb_build_object('ok', false, 'code', 'card_not_found');
  end if;
  if private.program_state(v_card.business_id) <> 'open' then return jsonb_build_object('ok', false, 'code', 'program_closed'); end if;
  insert into public.wallet_passes (card_id, platform, business_id, object_id)
  values (v_card.id, 'apple', v_card.business_id, replace(gen_random_uuid()::text, '-', ''))
  on conflict (card_id, platform) do nothing;
  -- En dos pasos: el contenido se lee después de anotar la versión. Juntos, podría leerse uno más viejo que lo anotado.
  v_pass := private.wallet_apple_touch(p_card_id, p_render);
  return private.wallet_apple_content(v_pass);
end $$;

/** Pase que pide el aparato. Quien llama ya comprobó el token del pase. */
create function public.wallet_apple_pass(p_serial text, p_render text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_card uuid;
  v_pass public.wallet_passes;
begin
  select card_id into v_card from public.wallet_passes where platform = 'apple' and object_id = p_serial;
  if not found then return jsonb_build_object('ok', false, 'code', 'no_pass'); end if;
  -- En dos pasos, como arriba.
  v_pass := private.wallet_apple_touch(v_card, p_render);
  return private.wallet_apple_content(v_pass);
end $$;

/**
 * El pase con ese número ya se firmó y se entregó. Cuenta la última entrega que terminó, no el número mayor: dos descargas
 * cruzadas pueden llegar al revés y dejar en el teléfono el saldo viejo. Si terminó una atrasada, `stale` pide avisar otra vez.
 */
create function public.wallet_apple_served(p_serial text, p_seq bigint)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_pass public.wallet_passes;
begin
  update public.wallet_passes set served_seq = p_seq, served_at = clock_timestamp(), last_synced_at = clock_timestamp()
    where platform = 'apple' and object_id = p_serial and p_seq <= update_seq returning * into v_pass;
  if not found then return jsonb_build_object('ok', false); end if;
  if p_seq < v_pass.update_seq then
    update private.wallet_apple_registrations set retry_at = now() where card_id = v_pass.card_id and pushed_seq = v_pass.update_seq;
  end if;
  return jsonb_build_object('ok', true, 'stale', p_seq < v_pass.update_seq, 'card_id', v_pass.card_id);
end $$;

-- ---------------------------------------------------------------------------
-- Aparatos
-- ---------------------------------------------------------------------------
/** Aparatos por pase. Al llegar al tope sale el registro más viejo: nadie puede usar un pase para multiplicar avisos. */
create function public.wallet_apple_register(p_device text, p_serial text, p_push_token text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  c_max constant integer := 10;
  v_card uuid;
  v_new boolean;
begin
  if p_device is null or p_device !~ '^[0-9a-f]{64}$' or p_push_token is null
    or p_push_token !~ '^[0-9a-f]+$' or length(p_push_token) not between 32 and 400 then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;
  select card_id into v_card from public.wallet_passes where platform = 'apple' and object_id = p_serial for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'no_pass'); end if;
  if not private.rate_limit_allow('wallet_apple_register:' || v_card, 60, 3600) then return jsonb_build_object('ok', false, 'code', 'rate_limited'); end if;
  insert into private.wallet_apple_devices as d (device_hash, push_token) values (p_device, p_push_token)
    on conflict (device_hash) do update set push_token = excluded.push_token, token_at = clock_timestamp();
  insert into private.wallet_apple_registrations (device_hash, card_id) values (p_device, v_card) on conflict do nothing;
  v_new := found;
  delete from private.wallet_apple_registrations r where r.card_id = v_card and r.device_hash in (
    select x.device_hash from private.wallet_apple_registrations x where x.card_id = v_card and x.device_hash <> p_device
    order by x.created_at desc offset c_max - 1);
  return jsonb_build_object('ok', true, 'code', case when v_new then 'created' else 'exists' end, 'card_id', v_card);
end $$;

create function public.wallet_apple_unregister(p_device text, p_serial text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  perform 1 from private.wallet_apple_devices where device_hash = p_device for update;
  delete from private.wallet_apple_registrations r using public.wallet_passes wp
    where wp.platform = 'apple' and wp.object_id = p_serial and r.card_id = wp.card_id and r.device_hash = p_device;
  delete from private.wallet_apple_devices d where d.device_hash = p_device
    and not exists (select 1 from private.wallet_apple_registrations r where r.device_hash = d.device_hash);
  return jsonb_build_object('ok', true);
end $$;

/**
 * Pases de un aparato que cambiaron desde su etiqueta. También incluye los que nadie ha descargado en su último cambio:
 * si la descarga anterior falló, se le vuelven a ofrecer aunque su etiqueta ya haya avanzado.
 */
create function public.wallet_apple_updates(p_device text, p_since bigint, p_render text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_card uuid;
  v_pass public.wallet_passes;
  v_serials text[] := '{}'::text[];
  v_last bigint := 0;
begin
  -- Siempre en el mismo orden, para que dos consultas no se esperen una a la otra.
  for v_card in select r.card_id from private.wallet_apple_registrations r where r.device_hash = p_device order by r.card_id loop
    v_pass := private.wallet_apple_touch(v_card, p_render);
    continue when v_pass.card_id is null;
    v_last := greatest(v_last, v_pass.update_seq);
    if p_since is null or v_pass.update_seq > p_since or v_pass.served_seq is distinct from v_pass.update_seq then
      v_serials := v_serials || v_pass.object_id;
    end if;
    update private.wallet_apple_registrations set listed_seq = v_pass.update_seq where device_hash = p_device and card_id = v_card;
  end loop;
  return jsonb_build_object('ok', true, 'serials', to_jsonb(v_serials), 'last', v_last::text);
end $$;

-- ---------------------------------------------------------------------------
-- Avisos pendientes
-- ---------------------------------------------------------------------------
/** ¿Falta que este aparato venga por el último cambio? Hace falta que haya preguntado y que alguien lo haya descargado. */
create function private.wallet_apple_waiting(p_reg private.wallet_apple_registrations, p_seq bigint, p_served bigint)
returns boolean language sql immutable set search_path = '' as $$
  select p_reg.listed_seq is distinct from p_seq or p_served is distinct from p_seq
$$;

/**
 * A quién avisar. Un cambio nuevo sale de inmediato, salvo que el envío anterior haya fallado; con `p_card_id` (un sello, una
 * baja) sale siempre. Un aviso aceptado por
 * Apple que no trajo al aparato se repite hasta 5 veces, cada vez más espaciado; después queda guardado del lado de Apple.
 */
create function public.wallet_apple_push_due(p_render text, p_card_id uuid default null, p_business_id uuid default null, p_limit integer default 200)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  c_repeats constant integer := 5;
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_card uuid;
  v_targets jsonb := '[]'::jsonb;
  v_total bigint;
begin
  for v_card in
    with designs as materialized (
      select b.id, private.wallet_apple_design(b.id, p_render) as design from public.businesses b
      where (p_business_id is null or b.id = p_business_id)
        and (p_card_id is null or b.id = (select business_id from public.loyalty_cards where id = p_card_id))
        and exists (select 1 from public.wallet_passes wp where wp.business_id = b.id and wp.platform = 'apple'))
    select wp.card_id from public.wallet_passes wp join designs d on d.id = wp.business_id
      join public.loyalty_cards c on c.id = wp.card_id join public.customers cu on cu.id = c.customer_id
    where wp.platform = 'apple' and (p_card_id is null or wp.card_id = p_card_id)
      and (wp.synced_version is distinct from c.version or wp.synced_design is distinct from d.design)
      and exists (select 1 from private.wallet_apple_registrations r where r.card_id = wp.card_id)
    order by (cu.status <> 'active') desc, wp.card_id limit v_limit
  loop
    perform private.wallet_apple_touch(v_card, p_render);
  end loop;

  with due as (
    select r.device_hash, r.card_id, d.push_token, wp.update_seq, cu.status <> 'active' as gone, r.retry_at
    from private.wallet_apple_registrations r join private.wallet_apple_devices d using (device_hash)
      join public.wallet_passes wp on wp.card_id = r.card_id and wp.platform = 'apple'
      join public.loyalty_cards c on c.id = r.card_id join public.customers cu on cu.id = c.customer_id
    where (p_card_id is null or r.card_id = p_card_id) and (p_business_id is null or wp.business_id = p_business_id)
      and wp.update_seq is not null and private.wallet_apple_waiting(r, wp.update_seq, wp.served_seq)
      and case when r.pushed_seq is distinct from wp.update_seq then p_card_id is not null or r.attempts = 0 or r.retry_at <= now()
        else r.repeats < c_repeats and r.retry_at <= now() end
  ), picked as (
    -- Primero las bajas: quitar un nombre no debe esperar a que se actualicen los saldos.
    select * from due order by gone desc, retry_at nulls first, update_seq limit v_limit
  )
  select (select coalesce(jsonb_agg(jsonb_build_object('device', device_hash, 'card', card_id, 'token', push_token, 'seq', update_seq)), '[]') from picked),
    (select count(*) from due) into v_targets, v_total;
  return jsonb_build_object('ok', true, 'targets', v_targets, 'total', v_total);
end $$;

/**
 * Resultado de cada aviso: [{device, card, token, seq, outcome: sent|failed|gone, error, gone_at}].
 * `gone` borra el aparato solo si su token sigue siendo el mismo y no lo renovó después de la fecha que da Apple.
 */
create function public.wallet_apple_push_done(p_results jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select * from jsonb_to_recordset(p_results) as x (device text, card uuid, token text, seq bigint, outcome text, error text, gone_at timestamptz)
    order by x.device, x.card loop
    if r.outcome = 'gone' then
      delete from private.wallet_apple_devices where device_hash = r.device and push_token = r.token and (r.gone_at is null or token_at <= r.gone_at);
    elsif r.outcome = 'sent' then
      update private.wallet_apple_registrations set repeats = case when pushed_seq = r.seq then repeats + 1 else 0 end, pushed_seq = r.seq,
        retry_at = clock_timestamp() + interval '15 minutes' * power(2, case when pushed_seq = r.seq then least(repeats + 1, 6) else 0 end),
        attempts = 0, last_error = null
        where device_hash = r.device and card_id = r.card and (pushed_seq is null or pushed_seq <= r.seq);
    else
      -- Apple pide esperar 15 minutos antes de repetir un aviso que falló de su lado.
      update private.wallet_apple_registrations set attempts = attempts + 1, last_error = left(r.error, 100),
        retry_at = clock_timestamp() + least(interval '15 minutes' * power(2, least(attempts, 7)), interval '1 day')
        where device_hash = r.device and card_id = r.card;
    end if;
  end loop;
  return jsonb_build_object('ok', true);
end $$;

/** Olvida los aparatos de quien eliminó sus datos: un día después de entregar el pase sin nombre, o a los 90 días. */
create function public.wallet_apple_forget()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_count integer;
begin
  delete from private.wallet_apple_registrations r using public.wallet_passes wp, public.loyalty_cards c, public.customers cu
    where wp.card_id = r.card_id and wp.platform = 'apple' and c.id = r.card_id and cu.id = c.customer_id and cu.status = 'deleted'
      and (not private.wallet_apple_waiting(r, wp.update_seq, wp.served_seq) and wp.synced_version = c.version and wp.served_at < now() - interval '1 day'
        or cu.deleted_at < now() - interval '90 days');
  get diagnostics v_count = row_count;
  delete from private.wallet_apple_devices d where not exists (select 1 from private.wallet_apple_registrations r where r.device_hash = d.device_hash)
    and d.token_at < now() - interval '1 hour';
  return jsonb_build_object('ok', true, 'forgotten', v_count);
end $$;

/** Para la pantalla del cliente. «Guardado» es que algún aparato lo tiene registrado: descargarlo no basta. */
create function public.wallet_apple_status(p_card_id uuid, p_render text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', true,
    'saved', exists (select 1 from private.wallet_apple_registrations r where r.card_id = c.id),
    'due', exists (select 1 from private.wallet_apple_registrations r join public.wallet_passes wp on wp.card_id = r.card_id and wp.platform = 'apple'
      where r.card_id = c.id and (wp.synced_version is distinct from c.version or wp.synced_design is distinct from private.wallet_apple_design(c.business_id, p_render)
        or private.wallet_apple_waiting(r, wp.update_seq, wp.served_seq) and (r.retry_at is null or r.retry_at <= now()) and r.repeats < 5)),
    'open', private.program_state(c.business_id) = 'open')
  from public.loyalty_cards c where c.id = p_card_id
$$;

revoke execute on function
  private.wallet_apple_business_json(uuid), private.wallet_apple_design(uuid, text), private.wallet_apple_touch(uuid, text),
  private.wallet_apple_content(public.wallet_passes), private.wallet_apple_waiting(private.wallet_apple_registrations, bigint, bigint),
  public.wallet_apple_issue(uuid, text), public.wallet_apple_pass(text, text), public.wallet_apple_served(text, bigint),
  public.wallet_apple_register(text, text, text), public.wallet_apple_unregister(text, text), public.wallet_apple_updates(text, bigint, text),
  public.wallet_apple_push_due(text, uuid, uuid, integer), public.wallet_apple_push_done(jsonb), public.wallet_apple_forget(),
  public.wallet_apple_status(uuid, text)
from public, anon, authenticated;
grant execute on function
  public.wallet_apple_issue(uuid, text), public.wallet_apple_pass(text, text), public.wallet_apple_served(text, bigint),
  public.wallet_apple_register(text, text, text), public.wallet_apple_unregister(text, text), public.wallet_apple_updates(text, bigint, text),
  public.wallet_apple_push_due(text, uuid, uuid, integer), public.wallet_apple_push_done(jsonb), public.wallet_apple_forget(),
  public.wallet_apple_status(uuid, text)
to service_role;
