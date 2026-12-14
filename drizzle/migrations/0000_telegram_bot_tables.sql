CREATE TABLE public.bot_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.bot_settings TO service_role;
ALTER TABLE public.bot_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.bot_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  name_key text NOT NULL UNIQUE,
  file_id text NOT NULL,
  file_unique_id text,
  file_type text NOT NULL DEFAULT 'document',
  file_size bigint,
  mime_type text,
  request_count integer NOT NULL DEFAULT 0,
  last_requested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.bot_files TO service_role;
ALTER TABLE public.bot_files ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.bot_groups (
  chat_id bigint PRIMARY KEY,
  title text,
  chat_type text,
  active boolean NOT NULL DEFAULT true,
  added_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.bot_groups TO service_role;
ALTER TABLE public.bot_groups ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.bot_updates (
  update_id bigint PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.bot_updates TO service_role;
ALTER TABLE public.bot_updates ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.bot_state (
  user_id bigint PRIMARY KEY,
  state text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.bot_state TO service_role;
ALTER TABLE public.bot_state ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.bot_record_request(_file_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.bot_files
  SET request_count = request_count + 1, last_requested_at = now()
  WHERE id = _file_id;
$$;
REVOKE ALL ON FUNCTION public.bot_record_request(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bot_record_request(uuid) TO service_role;

CREATE TABLE public.bot_admins (
  user_id bigint PRIMARY KEY,
  username text,
  first_name text,
  added_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.bot_admins TO service_role;
ALTER TABLE public.bot_admins ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.bot_admin_codes (
  code text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_by bigint,
  used_at timestamptz
);
GRANT ALL ON public.bot_admin_codes TO service_role;
ALTER TABLE public.bot_admin_codes ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.bot_users (
  user_id bigint PRIMARY KEY,
  username text,
  first_name text,
  message_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'new',
  phone text,
  verify_code text,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.bot_users TO service_role;
ALTER TABLE public.bot_users ENABLE ROW LEVEL SECURITY;