-- Conversion tracking (Google Ads style).
--
-- An advertiser defines conversion actions ("Purchase", "Sign-up"…) and puts
-- the TradeMall tag (/ct.js) on their site. Ad clicks carry a signed click id
-- (tmclid) to the landing page; the tag stores it and reports conversions to
-- /api/public/convert, which records them here through record_conversion().
--
-- Writes happen only through the server (service role). Advertisers can read
-- their own organization's rows. Idempotent.

CREATE TABLE IF NOT EXISTS public.conversion_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- Public id used in the tag, e.g. ca_3f9k2m7q1x8d. Not a secret.
  key text NOT NULL UNIQUE CHECK (key ~ '^ca_[a-z0-9]{12}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  category text NOT NULL DEFAULT 'other'
    CHECK (category IN ('purchase', 'sign_up', 'lead', 'contact', 'other')),
  default_value numeric(12, 2) CHECK (default_value IS NULL OR default_value >= 0),
  -- 'one': at most one conversion per ad click (leads, sign-ups);
  -- 'every': every conversion after a click counts (purchases).
  counting text NOT NULL DEFAULT 'one' CHECK (counting IN ('one', 'every')),
  -- How long after an ad click a conversion still counts.
  window_days integer NOT NULL DEFAULT 30 CHECK (window_days BETWEEN 1 AND 90),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  -- Last time the tag reported anything for this action (tag health).
  last_seen_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS conversion_actions_org_idx
  ON public.conversion_actions (organization_id);

CREATE TABLE IF NOT EXISTS public.conversions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  conversion_action_id uuid NOT NULL REFERENCES public.conversion_actions(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  ad_id uuid REFERENCES public.ads(id) ON DELETE SET NULL,
  -- The ad click (clicks.request_id) this conversion is credited to.
  click_request_id text NOT NULL,
  clicked_at timestamptz NOT NULL,
  value numeric(12, 2) CHECK (value IS NULL OR value >= 0),
  currency text NOT NULL DEFAULT 'KES',
  order_id text CHECK (order_id IS NULL OR char_length(order_id) <= 100),
  -- Prevents double counting: action+click for 'one', action+order for an order id.
  dedupe_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS conversions_campaign_idx
  ON public.conversions (campaign_id, created_at DESC);
CREATE INDEX IF NOT EXISTS conversions_org_idx
  ON public.conversions (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS conversions_click_idx
  ON public.conversions (conversion_action_id, click_request_id);

ALTER TABLE public.conversion_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "conversion_actions_select_own_org" ON public.conversion_actions;
CREATE POLICY "conversion_actions_select_own_org" ON public.conversion_actions
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.organization_members m
    WHERE m.organization_id = conversion_actions.organization_id
      AND m.user_id = auth.uid() AND m.status = 'active'
  ));

DROP POLICY IF EXISTS "conversions_select_own_org" ON public.conversions;
CREATE POLICY "conversions_select_own_org" ON public.conversions
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.organization_members m
    WHERE m.organization_id = conversions.organization_id
      AND m.user_id = auth.uid() AND m.status = 'active'
  ));

-- Record one conversion and count it in the campaign's daily stats, atomically.
-- Returns 'recorded', or 'duplicate' when the dedupe key was already used.
CREATE OR REPLACE FUNCTION public.record_conversion(
  _organization_id uuid,
  _conversion_action_id uuid,
  _campaign_id uuid,
  _ad_id uuid,
  _click_request_id text,
  _clicked_at timestamptz,
  _value numeric,
  _order_id text,
  _dedupe_key text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _today date := (now() AT TIME ZONE 'UTC')::date;
  _inserted uuid;
BEGIN
  INSERT INTO public.conversions (
    organization_id, conversion_action_id, campaign_id, ad_id, click_request_id,
    clicked_at, value, order_id, dedupe_key
  ) VALUES (
    _organization_id, _conversion_action_id, _campaign_id, _ad_id, _click_request_id,
    _clicked_at, _value, _order_id, _dedupe_key
  )
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING id INTO _inserted;

  IF _inserted IS NULL THEN
    RETURN 'duplicate';
  END IF;

  INSERT INTO public.campaign_daily_stats (
    campaign_id, organization_id, date, impressions, clicks, spend, conversions, created_at, updated_at
  ) VALUES (
    _campaign_id, _organization_id, _today, 0, 0, 0, 1, now(), now()
  )
  ON CONFLICT (campaign_id, date) DO UPDATE SET
    conversions = COALESCE(campaign_daily_stats.conversions, 0) + 1,
    updated_at = now();

  RETURN 'recorded';
END;
$$;

REVOKE ALL ON FUNCTION public.record_conversion(uuid, uuid, uuid, uuid, text, timestamptz, numeric, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_conversion(uuid, uuid, uuid, uuid, text, timestamptz, numeric, text, text)
  TO service_role;
