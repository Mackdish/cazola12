-- Security + billing hardening for the ad-serving marketplace.
--
-- Findings (audit 2026-12-12, verified against the live project):
--
-- 1. RLS lets advertiser owners/admins UPDATE their own `campaigns` and `ads`
--    rows with no column restriction. With the publishable key and their own
--    session they could call PostgREST directly and set approval_status =
--    'approved', reset spent_amount, or swap destination_url after review. The
--    ad server trusts those columns, so admin review was bypassable.
-- 2. Publishers could do the same on `websites` (self-verify, self-approve,
--    change the domain a zone is bound to) and point an `ad_zones` row at a
--    website belonging to another organization.
-- 3. charge_campaign_event was still executable by `authenticated` (the
--    20261026210100 restriction was never applied live) and the live body was
--    missing the daily-budget advisory lock.
--
-- Approach: BEFORE INSERT/UPDATE guard triggers that only constrain direct
-- writes from end-user roles (`authenticated`, `anon`). The application server
-- writes these tables with the service-role client and platform staff use the
-- admin console, so both are exempt and app behaviour does not change. The
-- publisher dashboard's own user-scoped writes (website name/category, new
-- website, new zone, zone status) touch none of the guarded columns.
--
-- Idempotent: safe to run more than once.

-- ---------------------------------------------------------------------------
-- Helper: is the current statement coming from a trusted writer?
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_trusted_writer()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  -- service_role (app server), postgres / supabase_admin (migrations, SQL
  -- editor, SECURITY DEFINER functions) are trusted.
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN true;
  END IF;
  -- Platform staff acting through a user-scoped client.
  RETURN auth.uid() IS NOT NULL AND public.is_platform_staff(auth.uid());
END;
$$;

REVOKE ALL ON FUNCTION public.is_trusted_writer() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_trusted_writer() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- campaigns: approval, spend and counters are server-owned
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_campaign_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF public.is_trusted_writer() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.approval_status   := 'pending';
    NEW.spent_amount      := 0;
    NEW.impressions_count := 0;
    NEW.clicks_count      := 0;
    NEW.reviewed_at       := NULL;
    NEW.rejection_reason  := NULL;
    NEW.pause_reason      := NULL;
    RETURN NEW;
  END IF;

  IF NEW.approval_status   IS DISTINCT FROM OLD.approval_status
  OR NEW.spent_amount      IS DISTINCT FROM OLD.spent_amount
  OR NEW.impressions_count IS DISTINCT FROM OLD.impressions_count
  OR NEW.clicks_count      IS DISTINCT FROM OLD.clicks_count
  OR NEW.organization_id   IS DISTINCT FROM OLD.organization_id
  OR NEW.advertiser_id     IS DISTINCT FROM OLD.advertiser_id
  OR NEW.reviewed_at       IS DISTINCT FROM OLD.reviewed_at
  OR NEW.rejection_reason  IS DISTINCT FROM OLD.rejection_reason
  OR NEW.pause_reason      IS DISTINCT FROM OLD.pause_reason
  THEN
    RAISE EXCEPTION 'campaign approval, spend and billing fields can only be changed by the platform'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_campaign_write ON public.campaigns;
CREATE TRIGGER trg_guard_campaign_write
  BEFORE INSERT OR UPDATE ON public.campaigns
  FOR EACH ROW EXECUTE FUNCTION public.guard_campaign_write();

-- ---------------------------------------------------------------------------
-- ads: approval is server-owned; creative/destination edits force re-review
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_ad_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF public.is_trusted_writer() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.approval_status  := 'pending';
    NEW.rejection_reason := NULL;
    RETURN NEW;
  END IF;

  IF NEW.approval_status  IS DISTINCT FROM OLD.approval_status
  OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
  OR NEW.organization_id  IS DISTINCT FROM OLD.organization_id
  OR NEW.campaign_id      IS DISTINCT FROM OLD.campaign_id
  THEN
    RAISE EXCEPTION 'ad approval and ownership fields can only be changed by the platform'
      USING ERRCODE = '42501';
  END IF;

  -- Anything a visitor sees or is sent to must be reviewed again.
  IF NEW.destination_url     IS DISTINCT FROM OLD.destination_url
  OR NEW.tracking_url        IS DISTINCT FROM OLD.tracking_url
  OR NEW.media_asset_id      IS DISTINCT FROM OLD.media_asset_id
  OR NEW.logo_media_asset_id IS DISTINCT FROM OLD.logo_media_asset_id
  OR NEW.format              IS DISTINCT FROM OLD.format
  OR NEW.name                IS DISTINCT FROM OLD.name
  OR NEW.brand_name          IS DISTINCT FROM OLD.brand_name
  OR NEW.headlines           IS DISTINCT FROM OLD.headlines
  OR NEW.long_headline       IS DISTINCT FROM OLD.long_headline
  OR NEW.descriptions        IS DISTINCT FROM OLD.descriptions
  OR NEW.cta                 IS DISTINCT FROM OLD.cta
  THEN
    NEW.approval_status := 'pending';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_ad_write ON public.ads;
CREATE TRIGGER trg_guard_ad_write
  BEFORE INSERT OR UPDATE ON public.ads
  FOR EACH ROW EXECUTE FUNCTION public.guard_ad_write();

-- ---------------------------------------------------------------------------
-- websites: approval, verification and domain are server-owned
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_website_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF public.is_trusted_writer() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.approval_status     := 'pending';
    NEW.verification_status := 'unverified';
    NEW.verified_at         := NULL;
    NEW.verification_token  := NULL;
    NEW.rejection_reason    := NULL;
    RETURN NEW;
  END IF;

  IF NEW.approval_status     IS DISTINCT FROM OLD.approval_status
  OR NEW.verification_status IS DISTINCT FROM OLD.verification_status
  OR NEW.verified_at         IS DISTINCT FROM OLD.verified_at
  OR NEW.verification_token  IS DISTINCT FROM OLD.verification_token
  OR NEW.rejection_reason    IS DISTINCT FROM OLD.rejection_reason
  OR NEW.domain              IS DISTINCT FROM OLD.domain
  OR NEW.organization_id     IS DISTINCT FROM OLD.organization_id
  OR NEW.publisher_id        IS DISTINCT FROM OLD.publisher_id
  THEN
    RAISE EXCEPTION 'website approval, verification and domain can only be changed by the platform'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_website_write ON public.websites;
CREATE TRIGGER trg_guard_website_write
  BEFORE INSERT OR UPDATE ON public.websites
  FOR EACH ROW EXECUTE FUNCTION public.guard_website_write();

-- ---------------------------------------------------------------------------
-- ad_zones: a zone must belong to the same publisher/org as its website
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_ad_zone_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  _site record;
BEGIN
  IF public.is_trusted_writer() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.zone_key IS DISTINCT FROM OLD.zone_key THEN
    RAISE EXCEPTION 'zone keys cannot be changed' USING ERRCODE = '42501';
  END IF;

  SELECT organization_id, publisher_id INTO _site
  FROM public.websites WHERE id = NEW.website_id;

  IF NOT FOUND
  OR _site.organization_id IS DISTINCT FROM NEW.organization_id
  OR _site.publisher_id    IS DISTINCT FROM NEW.publisher_id
  THEN
    RAISE EXCEPTION 'ad zone must belong to the same publisher as its website'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_ad_zone_write ON public.ad_zones;
CREATE TRIGGER trg_guard_ad_zone_write
  BEFORE INSERT OR UPDATE ON public.ad_zones
  FOR EACH ROW EXECUTE FUNCTION public.guard_ad_zone_write();

-- ---------------------------------------------------------------------------
-- charge_campaign_event: hardened replacement
--
-- Changes from 20260924133000:
--   * SET search_path = public (Supabase advisor 0011)
--   * daily-budget advisory lock is always taken, and the cap is enforced on
--     the first event of the day too (previously skipped when no stats row)
--   * the ad must belong to the campaign
--   * publisher and website must still be active + approved at charge time
--     (serving tokens live 6h; a suspended publisher stops earning at once)
--   * a concurrent duplicate that slips past the EXISTS pre-check is caught by
--     the unique index and reported as 'duplicate' instead of an error
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.charge_campaign_event(
  _campaign_id uuid,
  _ad_id uuid,
  _ad_zone_id uuid,
  _event_type text,
  _publisher_id uuid,
  _request_id text,
  _website_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  _campaign record;
  _wallet record;
  _settings record;
  _event_cost numeric(14,4);
  _publisher_share numeric(14,4);
  _platform_share numeric(14,4);
  _revenue_share numeric;
  _today_spend numeric := 0;
  _today date := (now() AT TIME ZONE 'UTC')::date;
  _now timestamptz := now();
  _spend_id uuid;
  _publisher_org uuid;
  _event public.billing_event_type;
BEGIN
  IF _event_type NOT IN ('impression', 'click') OR _request_id IS NULL OR _request_id = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_request',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;
  -- campaign_spend.event_type / publisher_earnings.event_type are the
  -- billing_event_type enum; comparing or inserting the text argument without
  -- a cast fails (the 20260924133000 version had this bug).
  _event := _event_type::public.billing_event_type;

  IF EXISTS (
    SELECT 1 FROM public.campaign_spend
    WHERE request_id = _request_id AND event_type = _event
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'duplicate',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  SELECT * INTO _settings FROM public.platform_settings LIMIT 1;

  SELECT * INTO _campaign FROM public.campaigns WHERE id = _campaign_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'unknown_campaign',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  IF _campaign.status NOT IN ('active', 'approved') OR _campaign.approval_status <> 'approved' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'campaign_inactive',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.ads WHERE id = _ad_id AND campaign_id = _campaign_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_request',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  SELECT p.organization_id INTO _publisher_org
  FROM public.publishers p
  JOIN public.websites w ON w.publisher_id = p.id AND w.id = _website_id
  WHERE p.id = _publisher_id
    AND p.status = 'active' AND p.approval_status = 'approved'
    AND w.status = 'active' AND w.approval_status = 'approved'
    AND w.verification_status = 'verified';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'inventory_inactive',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  IF COALESCE(_campaign.spent_amount, 0) >= COALESCE(_campaign.total_budget, 0) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'budget_exhausted',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  IF _event_type = 'click' AND _campaign.bid_type = 'cpc' THEN
    _event_cost := _campaign.bid_amount;
  ELSIF _event_type = 'impression' AND _campaign.bid_type = 'cpm' THEN
    _event_cost := _campaign.bid_amount / 1000.0;
  ELSE
    RETURN jsonb_build_object('ok', false, 'reason', 'not_billable',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  _event_cost := round(_event_cost, 6);
  IF _event_cost <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_billable',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  IF COALESCE(_campaign.spent_amount, 0) + _event_cost > COALESCE(_campaign.total_budget, 0) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'budget_exhausted',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  IF _campaign.daily_budget IS NOT NULL AND _campaign.daily_budget > 0 THEN
    PERFORM pg_advisory_xact_lock(hashtext(_campaign_id::text || _today::text));
    SELECT COALESCE(spend, 0) INTO _today_spend
    FROM public.campaign_daily_stats
    WHERE campaign_id = _campaign_id AND date = _today;
    IF COALESCE(_today_spend, 0) + _event_cost > _campaign.daily_budget THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'daily_budget_exhausted',
        'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
    END IF;
  END IF;

  SELECT * INTO _wallet
  FROM public.wallets
  WHERE organization_id = _campaign.organization_id AND currency = 'KES'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_wallet',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  IF COALESCE(_wallet.balance_amount, 0) < _event_cost THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'insufficient_funds',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  _revenue_share := COALESCE(_settings.publisher_revenue_share, 0.7);
  IF _revenue_share > 1 THEN
    _revenue_share := _revenue_share / 100.0;
  END IF;
  _publisher_share := round(_event_cost * _revenue_share, 6);
  _platform_share  := round(_event_cost - _publisher_share, 6);

  BEGIN
    INSERT INTO public.campaign_spend (
      request_id, campaign_id, ad_id, ad_zone_id, publisher_id, website_id,
      event_type, amount, publisher_amount, platform_amount, revenue_share,
      organization_id, created_at, updated_at
    ) VALUES (
      _request_id, _campaign_id, _ad_id, _ad_zone_id, _publisher_id, _website_id,
      _event, _event_cost, _publisher_share, _platform_share, _revenue_share,
      _campaign.organization_id, _now, _now
    ) RETURNING id INTO _spend_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'duplicate',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END;

  UPDATE public.campaigns
  SET spent_amount = COALESCE(spent_amount, 0) + _event_cost,
      impressions_count = impressions_count + (CASE WHEN _event_type = 'impression' THEN 1 ELSE 0 END),
      clicks_count = clicks_count + (CASE WHEN _event_type = 'click' THEN 1 ELSE 0 END),
      updated_at = _now
  WHERE id = _campaign_id;

  UPDATE public.wallets
  SET balance_amount = balance_amount - _event_cost,
      lifetime_spent = lifetime_spent + _event_cost,
      updated_at = _now
  WHERE id = _wallet.id
  RETURNING * INTO _wallet;

  INSERT INTO public.wallet_transactions (
    organization_id, wallet_id, type, amount, balance_after, currency,
    description, idempotency_key, reference_type, reference_id, created_at
  ) VALUES (
    _campaign.organization_id, _wallet.id, 'spend', _event_cost, _wallet.balance_amount,
    COALESCE(_wallet.currency, 'KES'), 'Ad ' || _event_type,
    'spend-' || _request_id || '-' || _event_type, 'campaign', _campaign_id::text, _now
  );

  INSERT INTO public.publisher_earnings (
    organization_id, publisher_id, website_id, ad_zone_id, campaign_id,
    campaign_spend_id, event_type, gross_amount, publisher_amount,
    platform_amount, revenue_share, status, available_at
  ) VALUES (
    _publisher_org, _publisher_id, _website_id, _ad_zone_id, _campaign_id,
    _spend_id, _event, _event_cost, _publisher_share,
    _platform_share, _revenue_share, 'pending',
    _now + make_interval(days => COALESCE(_settings.earnings_hold_days, 0))
  );

  INSERT INTO public.campaign_daily_stats (
    campaign_id, organization_id, date, impressions, clicks, spend, created_at, updated_at
  ) VALUES (
    _campaign_id, _campaign.organization_id, _today,
    CASE WHEN _event_type = 'impression' THEN 1 ELSE 0 END,
    CASE WHEN _event_type = 'click' THEN 1 ELSE 0 END,
    _event_cost, _now, _now
  )
  ON CONFLICT (campaign_id, date) DO UPDATE SET
    impressions = campaign_daily_stats.impressions + CASE WHEN _event_type = 'impression' THEN 1 ELSE 0 END,
    clicks = campaign_daily_stats.clicks + CASE WHEN _event_type = 'click' THEN 1 ELSE 0 END,
    spend = campaign_daily_stats.spend + _event_cost,
    updated_at = _now;

  RETURN jsonb_build_object('ok', true, 'reason', 'charged',
    'amount', _event_cost, 'publisher_amount', _publisher_share, 'platform_amount', _platform_share);
END;
$$;

-- Only the app server may move money.
REVOKE ALL ON FUNCTION public.charge_campaign_event(uuid, uuid, uuid, text, uuid, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charge_campaign_event(uuid, uuid, uuid, text, uuid, text, uuid)
  TO service_role;

-- ---------------------------------------------------------------------------
-- Make the effective revenue share explicit (no behaviour change: the RPC
-- already defaulted NULL to 0.70). Earnings hold is a business decision and is
-- left as-is; see the note at the bottom.
-- ---------------------------------------------------------------------------
UPDATE public.platform_settings
SET publisher_revenue_share = 0.70
WHERE publisher_revenue_share IS NULL;

-- Recommended, not applied automatically (gives time to claw back fraud
-- before publishers can withdraw):
--   UPDATE public.platform_settings SET earnings_hold_days = 7;

-- ---------------------------------------------------------------------------
-- Rollback:
--   DROP TRIGGER IF EXISTS trg_guard_campaign_write ON public.campaigns;
--   DROP TRIGGER IF EXISTS trg_guard_ad_write ON public.ads;
--   DROP TRIGGER IF EXISTS trg_guard_website_write ON public.websites;
--   DROP TRIGGER IF EXISTS trg_guard_ad_zone_write ON public.ad_zones;
--   DROP FUNCTION IF EXISTS public.guard_campaign_write(), public.guard_ad_write(),
--     public.guard_website_write(), public.guard_ad_zone_write(), public.is_trusted_writer();
--   Re-apply 20260924133000_repair_charge_campaign_event_rpc.sql for the old RPC.
