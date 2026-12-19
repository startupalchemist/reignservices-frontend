-- Reign-local SACI instrumentation pilot. Context versions are append-only;
-- the mutable head pointer is the only authority for current retrieval.
CREATE TABLE reign_context_versions (
  id bigserial PRIMARY KEY,
  logical_id text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('public','staff')),
  kind text NOT NULL,
  source_table text NOT NULL,
  source_key text NOT NULL,
  source_locator text NOT NULL,
  tags text[] NOT NULL DEFAULT '{}',
  content jsonb NOT NULL,
  content_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('approved','withdrawn')),
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  valid_from timestamptz,
  valid_until timestamptz,
  source_updated_at timestamptz,
  previous_version_id bigint REFERENCES reign_context_versions(id),
  db_actor text NOT NULL DEFAULT session_user,
  actor_id integer,
  actor_role text,
  schema_version text NOT NULL DEFAULT 'reign-context-v1',
  source_operation text NOT NULL CHECK (source_operation IN ('INSERT','UPDATE','DELETE','BACKFILL'))
);
--> statement-breakpoint
CREATE TABLE reign_context_heads (
  logical_id text PRIMARY KEY,
  version_id bigint NOT NULL REFERENCES reign_context_versions(id)
);
--> statement-breakpoint
CREATE INDEX reign_context_versions_logical_id ON reign_context_versions (logical_id,id DESC);
--> statement-breakpoint
CREATE INDEX reign_context_versions_scope_stat ON reign_context_versions (scope,status,kind);
--> statement-breakpoint
CREATE FUNCTION reign_context_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Context versions are append-only; append a new source event rather than editing history';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER reign_context_versions_immutable BEFORE UPDATE OR DELETE ON reign_context_versions
  FOR EACH ROW EXECUTE FUNCTION reign_context_version_immutable();
--> statement-breakpoint
CREATE FUNCTION reign_context_safe_json(value text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN value::jsonb;
EXCEPTION WHEN invalid_text_representation THEN RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION reign_context_safe_time(value text) RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN value::timestamptz;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION reign_context_record(
  p_id text, p_scope text, p_kind text, p_table text, p_key text, p_locator text,
  p_tags text[], p_content jsonb, p_live boolean, p_operation text,
  p_source_updated timestamptz DEFAULT NULL, p_valid_until timestamptz DEFAULT NULL
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  prior reign_context_versions%ROWTYPE;
  new_id bigint;
  next_status text := CASE WHEN p_live THEN 'approved' ELSE 'withdrawn' END;
  next_content jsonb := CASE WHEN p_live THEN COALESCE(p_content,'{}'::jsonb) ELSE '{}'::jsonb END;
  next_hash text;
BEGIN
  -- Serialize per logical source, including recreation, without locking unrelated sources.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id,0));
  SELECT v.* INTO prior FROM reign_context_heads h JOIN reign_context_versions v ON v.id=h.version_id
    WHERE h.logical_id=p_id;
  IF prior.id IS NULL AND NOT p_live THEN RETURN; END IF;
  next_hash := encode(sha256(convert_to(next_content::text,'UTF8')),'hex');
  IF prior.id IS NOT NULL AND prior.status=next_status AND prior.content_hash=next_hash
    AND prior.source_locator=p_locator AND prior.tags=p_tags
    AND prior.valid_until IS NOT DISTINCT FROM p_valid_until THEN RETURN; END IF;
  INSERT INTO reign_context_versions
    (logical_id,scope,kind,source_table,source_key,source_locator,tags,content,content_hash,status,
     valid_from,valid_until,source_updated_at,previous_version_id,source_operation,actor_id,actor_role)
  VALUES (p_id,p_scope,p_kind,p_table,p_key,p_locator,p_tags,next_content,next_hash,next_status,
    CASE WHEN p_operation='BACKFILL' THEN NULL ELSE clock_timestamp() END,
    p_valid_until,p_source_updated,prior.id,p_operation,
    CASE WHEN current_setting('reign.context_actor_id',true) ~ '^[0-9]+$' THEN current_setting('reign.context_actor_id',true)::integer ELSE NULL END,
    NULLIF(current_setting('reign.context_actor_role',true),''))
  RETURNING id INTO new_id;
  INSERT INTO reign_context_heads(logical_id,version_id) VALUES(p_id,new_id)
    ON CONFLICT(logical_id) DO UPDATE SET version_id=EXCLUDED.version_id;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION reign_context_capture(p_table text,p_row jsonb,p_operation text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  k text := p_row->>'id';
  live boolean := p_operation<>'DELETE';
  public_live boolean;
  doc jsonb;
  parsed jsonb;
  updated timestamptz;
  expires timestamptz;
  settings_kind text;
  settings_scope text;
  parent_live boolean;
BEGIN
  IF p_table='services' THEN
    doc := jsonb_strip_nulls(jsonb_build_object('title',p_row->'title','header',p_row->'header',
      'description',p_row->'description','keyDetails',p_row->'key_details','slug',p_row->'slug',
      'isActive',p_row->'is_active','serviceId',p_row->'id'));
    public_live := live AND COALESCE((p_row->>'is_active')::boolean,false);
    PERFORM reign_context_record('service:'||k||':public','public','service',p_table,k,
      CASE WHEN (p_row->>'slug') ~ '^[a-zA-Z0-9/_-]+$' THEN '/'||ltrim(p_row->>'slug','/') ELSE '/services' END,ARRAY['service','pricing','offerings'],
      doc || CASE WHEN COALESCE((p_row->>'show_price')::boolean,false) THEN jsonb_strip_nulls(jsonb_build_object('price',p_row->'price')) ELSE '{}'::jsonb END,
      public_live,p_operation);
    PERFORM reign_context_record('service:'||k||':staff','staff','service',p_table,k,'services/'||k,
      ARRAY['service','pricing','operations'],doc || jsonb_strip_nulls(jsonb_build_object('price',p_row->'price')),live,p_operation);
  ELSIF p_table='posts' THEN
    public_live := live AND p_row->>'status'='published';
    updated := reign_context_safe_time(p_row->>'updated_at');
    doc := jsonb_strip_nulls(jsonb_build_object('title',p_row->'title','excerpt',p_row->'excerpt',
      'body',p_row->'content','tags',p_row->'tags','publishedAt',p_row->'published_at'));
    -- Drafts/queued posts never enter the library. Unpublish/delete creates a tombstone.
    PERFORM reign_context_record('post:'||k||':public','public','blog',p_table,k,
      '/blog/'||COALESCE(p_row->>'slug',''),ARRAY['blog','article','education'],doc,public_live,p_operation,updated);
  ELSIF p_table='gallery_sections' THEN
    public_live := live AND COALESCE((p_row->>'is_active')::boolean,false);
    doc := jsonb_build_object('title',p_row->'name');
    PERFORM reign_context_record('gallery:'||k||':public','public','gallery',p_table,k,'/gallery',
      ARRAY['gallery','portfolio','projects','photos'],doc,public_live,p_operation);
  ELSIF p_table='gallery_items' THEN
    SELECT is_active INTO parent_live FROM gallery_sections WHERE id=(p_row->>'section_id')::integer;
    public_live := live AND COALESCE(parent_live,false) AND COALESCE((p_row->>'is_active')::boolean,false);
    doc := jsonb_strip_nulls(jsonb_build_object('title',p_row->'alt','badge',p_row->'badge','sectionId',p_row->'section_id'));
    PERFORM reign_context_record('gallery-item:'||k||':public','public','gallery',p_table,k,'/gallery',
      ARRAY['gallery','portfolio','projects','photos'],doc,public_live,p_operation);
  ELSIF p_table='settings' THEN
    k := p_row->>'key';
    IF k NOT IN ('reign_business_profile','reign_consultation_message','reign_rate_card','reign_public_availability') THEN RETURN; END IF;
    updated := reign_context_safe_time(p_row->>'updated_at');
    parsed := reign_context_safe_json(p_row->>'value');
    IF k='reign_business_profile' THEN
      settings_kind := 'business'; settings_scope := 'public';
      doc := jsonb_strip_nulls(jsonb_build_object('name',parsed->'name','region',parsed->'region','website',parsed->'website',
        'hours',parsed->'hours','contact',parsed->'contact','policies',parsed->'policies','description',parsed->'description'));
      -- Only textual business-profile fields can be published; no nested arbitrary settings.
      SELECT COALESCE(jsonb_object_agg(key,value),'{}'::jsonb) INTO doc FROM jsonb_each(doc)
        WHERE jsonb_typeof(value)='string';
      live := live AND jsonb_typeof(parsed)='object' AND doc<>'{}'::jsonb;
    ELSIF k='reign_consultation_message' THEN
      settings_kind := 'consultation'; settings_scope := 'public';
      doc := jsonb_build_object('message',p_row->>'value','url','/contact');
    ELSIF k='reign_rate_card' THEN
      settings_kind := 'rates'; settings_scope := 'staff';
      live := live AND jsonb_typeof(parsed)='array';
      IF live THEN
        SELECT jsonb_build_object('rates',COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'serviceId',entry->'serviceId','unit',entry->'unit','unitPriceCents',entry->'unitPriceCents','minimumCents',entry->'minimumCents'))),'[]'::jsonb))
        INTO doc FROM jsonb_array_elements(parsed) entry;
      END IF;
    ELSIF k='reign_public_availability' THEN
      settings_kind := 'availability'; settings_scope := 'public';
      expires := reign_context_safe_time(parsed->>'validUntil');
      doc := jsonb_strip_nulls(jsonb_build_object('summary',parsed->'summary','validUntil',parsed->'validUntil'));
      live := live AND jsonb_typeof(parsed->'summary')='string' AND length(parsed->>'summary') BETWEEN 1 AND 1000
        AND (parsed->>'validUntil') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' AND expires IS NOT NULL AND expires<=clock_timestamp()+interval '31 days';
    ELSE
      RETURN; -- deny-by-default: never ingest arbitrary settings, secrets, sessions, leads, or CRM.
    END IF;
    PERFORM reign_context_record('setting:'||k||':'||settings_scope,settings_scope,settings_kind,p_table,k,
      CASE WHEN settings_scope='public' THEN '/contact' ELSE 'settings/'||k END,
      ARRAY[settings_kind,'business'],COALESCE(doc,'{}'::jsonb),COALESCE(live,false),p_operation,updated,expires);
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION reign_context_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item jsonb;
BEGIN
  IF TG_OP='DELETE' THEN
    PERFORM reign_context_capture(TG_TABLE_NAME,to_jsonb(OLD),TG_OP);
    RETURN OLD;
  END IF;
  -- A settings key change retires the old logical source.
  IF TG_OP='UPDATE' AND TG_TABLE_NAME='settings' THEN
    IF to_jsonb(OLD)->>'key' IS DISTINCT FROM to_jsonb(NEW)->>'key' THEN
      PERFORM reign_context_capture(TG_TABLE_NAME,to_jsonb(OLD),'DELETE');
    END IF;
  END IF;
  PERFORM reign_context_capture(TG_TABLE_NAME,to_jsonb(NEW),TG_OP);
  IF TG_TABLE_NAME='gallery_sections' THEN
    FOR item IN SELECT to_jsonb(i) FROM gallery_items i WHERE i.section_id=(to_jsonb(NEW)->>'id')::integer LOOP
      PERFORM reign_context_capture('gallery_items',item,TG_OP);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER reign_context_services AFTER INSERT OR UPDATE OR DELETE ON services
  FOR EACH ROW EXECUTE FUNCTION reign_context_trigger();
--> statement-breakpoint
CREATE TRIGGER reign_context_posts AFTER INSERT OR UPDATE OR DELETE ON posts
  FOR EACH ROW EXECUTE FUNCTION reign_context_trigger();
--> statement-breakpoint
CREATE TRIGGER reign_context_settings AFTER INSERT OR UPDATE OR DELETE ON settings
  FOR EACH ROW EXECUTE FUNCTION reign_context_trigger();
--> statement-breakpoint
CREATE TRIGGER reign_context_gallery AFTER INSERT OR UPDATE OR DELETE ON gallery_sections
  FOR EACH ROW EXECUTE FUNCTION reign_context_trigger();
--> statement-breakpoint
CREATE TRIGGER reign_context_gallery_items AFTER INSERT OR UPDATE OR DELETE ON gallery_items
  FOR EACH ROW EXECUTE FUNCTION reign_context_trigger();
--> statement-breakpoint
DO $$
DECLARE r jsonb;
BEGIN
  FOR r IN SELECT to_jsonb(s) FROM services s LOOP PERFORM reign_context_capture('services',r,'BACKFILL'); END LOOP;
  FOR r IN SELECT to_jsonb(p) FROM posts p WHERE status='published' LOOP PERFORM reign_context_capture('posts',r,'BACKFILL'); END LOOP;
  FOR r IN SELECT to_jsonb(g) FROM gallery_sections g WHERE is_active LOOP PERFORM reign_context_capture('gallery_sections',r,'BACKFILL'); END LOOP;
  FOR r IN SELECT to_jsonb(i) FROM gallery_items i WHERE is_active LOOP PERFORM reign_context_capture('gallery_items',r,'BACKFILL'); END LOOP;
  FOR r IN SELECT to_jsonb(s) FROM settings s WHERE key IN ('reign_business_profile','reign_consultation_message','reign_rate_card','reign_public_availability')
    LOOP PERFORM reign_context_capture('settings',r,'BACKFILL'); END LOOP;
END;
$$;
