-- =====================================================================
-- H-14 / ADR-037: solo el servidor escribe imágenes en Storage.
--
-- Antes, owner/admin podía subir o borrar directo en Storage con su sesión y
-- saltarse la validación de la app. Ahora la app rehace cada imagen y la sube
-- con la llave secreta (`service_role`, que omite RLS), después de comprobar rol,
-- segundo factor y pertenencia con la sesión del usuario.
--
-- ORDEN: publicar primero la app que sube con la llave secreta y después aplicar
-- esta migración. Al revés, la versión anterior no puede subir ni borrar imágenes.
--
-- No borra ni modifica objetos ni rutas guardadas. Los buckets siguen siendo
-- públicos: la descarga por URL pública no pasa por estas políticas.
--
-- REVERSIÓN (con una migración nueva, antes de volver a la versión anterior de la app):
--   1. drop policy de las tres `imagenes_solo_servidor_*`.
--   2. Volver a crear `product_photos_admin_insert/delete` (20261030110000) y
--      `business_logos_admin_insert/delete` (20261030100000).
--   3. allowed_mime_types = array['image/jpeg','image/png','image/webp'] en ambos buckets.
--   4. Restaurar `set_product_image_path` (20261029130000) y
--      `set_business_card_theme` (20261030100000).
-- =====================================================================

do $$ begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists product_photos_admin_insert on storage.objects';
    execute 'drop policy if exists product_photos_admin_update on storage.objects';
    execute 'drop policy if exists product_photos_admin_delete on storage.objects';
    execute 'drop policy if exists business_logos_admin_insert on storage.objects';
    execute 'drop policy if exists business_logos_admin_update on storage.objects';
    execute 'drop policy if exists business_logos_admin_delete on storage.objects';

    -- Sin política permisiva ya no hay permiso. Estas son RESTRICTIVAS: mantienen el
    -- cierre aunque alguien agregue después una política amplia (p. ej. desde el panel
    -- de Supabase). No afectan a otros buckets ni a la lectura.
    execute $policy$
      create policy imagenes_solo_servidor_insert on storage.objects as restrictive
      for insert to anon, authenticated
      with check (bucket_id not in ('business-logos', 'product-photos'))
    $policy$;
    execute $policy$
      create policy imagenes_solo_servidor_update on storage.objects as restrictive
      for update to anon, authenticated
      using (bucket_id not in ('business-logos', 'product-photos'))
      with check (bucket_id not in ('business-logos', 'product-photos'))
    $policy$;
    execute $policy$
      create policy imagenes_solo_servidor_delete on storage.objects as restrictive
      for delete to anon, authenticated
      using (bucket_id not in ('business-logos', 'product-photos'))
    $policy$;
  end if;

  -- Los tipos permitidos solo se comprueban al subir: los objetos existentes se siguen sirviendo.
  if to_regclass('storage.buckets') is not null then
    execute $storage$ update storage.buckets set allowed_mime_types = array['image/png'] where id = 'business-logos' $storage$;
    execute $storage$ update storage.buckets set allowed_mime_types = array['image/webp'] where id = 'product-photos' $storage$;
  end if;
end $$;

-- Las rutas nuevas deben tener el formato que genera el servidor (UUID v4 y extensión
-- de salida). La ruta que ya estaba guardada se acepta tal cual, aunque sea .jpg o .webp:
-- cambiar solo los colores vuelve a enviar el logotipo vigente.
create or replace function public.set_product_image_path(p_product_id uuid, p_image_path text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_business uuid; v_old text;
begin
  select business_id into v_business from public.products where id = p_product_id;
  if v_business is null or not private.is_admin(v_business) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  -- Bloqueo: dos cambios simultáneos no deben leer la misma ruta anterior.
  select image_path into v_old from public.products where id = p_product_id for update;
  if p_image_path is not null and p_image_path is distinct from v_old and
    p_image_path !~ ('^' || v_business::text || '/' || p_product_id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$') then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;
  update public.products set image_path = p_image_path where id = p_product_id;
  perform private.audit(v_business, 'product.image_set', 'product', p_product_id::text, 'success');
  return jsonb_build_object('ok', true, 'previous_path', v_old);
end $$;
revoke execute on function public.set_product_image_path(uuid,text) from public, anon;
grant execute on function public.set_product_image_path(uuid,text) to authenticated;

create or replace function public.set_business_card_theme(
  p_business_id uuid, p_background text, p_secondary text, p_text text, p_logo_path text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_previous_logo text;
begin
  if not private.is_admin(p_business_id) then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  select card_logo_path into v_previous_logo from public.businesses where id = p_business_id for update;
  if p_background is null or p_secondary is null or p_text is null or
    p_background !~ '^#[0-9A-Fa-f]{6}$' or p_secondary !~ '^#[0-9A-Fa-f]{6}$'
    or p_text !~ '^#[0-9A-Fa-f]{6}$' or (
      p_logo_path is not null and p_logo_path is distinct from v_previous_logo and
      p_logo_path !~ ('^' || p_business_id::text ||
        '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$')) then
    return jsonb_build_object('ok', false, 'code', 'invalid_request');
  end if;
  if (greatest(private.card_color_luminance(p_background), private.card_color_luminance(p_text)) + 0.05) /
     (least(private.card_color_luminance(p_background), private.card_color_luminance(p_text)) + 0.05) < 4.5 then
    return jsonb_build_object('ok', false, 'code', 'poor_contrast');
  end if;
  if (greatest(private.card_color_luminance(p_background), private.card_color_luminance(p_secondary)) + 0.05) /
     (least(private.card_color_luminance(p_background), private.card_color_luminance(p_secondary)) + 0.05) < 3 then
    return jsonb_build_object('ok', false, 'code', 'poor_contrast');
  end if;
  update public.businesses set card_background_color = lower(p_background),
    card_secondary_color = lower(p_secondary), card_text_color = lower(p_text),
    card_logo_path = p_logo_path where id = p_business_id;
  perform private.audit(p_business_id, 'business.card_theme_set', 'business', p_business_id::text, 'success');
  return jsonb_build_object('ok', true, 'previous_logo', v_previous_logo);
end $$;
revoke execute on function public.set_business_card_theme(uuid,text,text,text,text) from public, anon;
grant execute on function public.set_business_card_theme(uuid,text,text,text,text) to authenticated;
