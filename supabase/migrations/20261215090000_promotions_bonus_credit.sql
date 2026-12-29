-- Promotions: bonus ad credit (Phase 1)
--
-- * First top-up match: an automatic offer for new advertisers. Launch terms:
--   30% of the first top-up, top-up of KES 1,000+, bonus capped at KES 1,500,
--   bonus expires after 30 days, KES 50,000 total budget.
-- * Manual grants: platform admins can add bonus credit to an advertiser
--   (win-backs, apologies, closing a deal) and revoke it.
--
-- Money rules
-- * Bonus credit lives in its own bucket (wallets.promo_balance_amount, backed
--   by expiring lots in promo_credits). It is never cash: it can't be refunded
--   or withdrawn, and it is not counted in lifetime_deposited.
-- * Bonus is spent before cash (it expires). Publishers are paid their normal
--   share either way; campaign_spend.promo_amount records the bonus part of
--   every charge, which is the real cost of the promotion to TradeMall.
-- * Bonus is only awarded inside complete_payment, i.e. after the payment
--   provider has confirmed the money, in the same transaction as the deposit.
--   A failure in the bonus step never blocks the deposit itself.
-- * One first-top-up bonus per organisation AND per M-Pesa number (enforced by
--   unique indexes, so concurrent payments can't both win).
-- * Bonus credit never pays for ads on inventory owned by the advertiser's own
--   organisation or by an organisation sharing a member with it (otherwise
--   bonus could be clicked through into withdrawable publisher earnings).
--
-- Idempotent where practical; see rollback notes at the end.

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------
ALTER TABLE public.wallets
  ADD COLUMN IF NOT EXISTS promo_balance_amount numeric(14,2) NOT NULL DEFAULT 0;
DO $$ BEGIN
  ALTER TABLE public.wallets
    ADD CONSTRAINT wallets_promo_balance_nonnegative CHECK (promo_balance_amount >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE public.campaign_spend
  ADD COLUMN IF NOT EXISTS promo_amount numeric(14,6) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  kind text NOT NULL DEFAULT 'first_topup_match' CHECK (kind IN ('first_topup_match')),
  percent numeric(5,2) NOT NULL CHECK (percent > 0 AND percent <= 100),
  min_topup numeric(14,2) NOT NULL DEFAULT 0 CHECK (min_topup >= 0),
  max_bonus numeric(14,2) CHECK (max_bonus IS NULL OR max_bonus > 0),
  expiry_days integer NOT NULL CHECK (expiry_days BETWEEN 1 AND 365),
  new_customers_only boolean NOT NULL DEFAULT true,
  budget_amount numeric(14,2) CHECK (budget_amount IS NULL OR budget_amount > 0),
  issued_amount numeric(14,2) NOT NULL DEFAULT 0,
  redemptions integer NOT NULL DEFAULT 0,
  starts_at timestamptz,
  ends_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);

-- Only one automatic first-top-up offer can be live at a time.
CREATE UNIQUE INDEX IF NOT EXISTS promotions_one_active_first_topup
  ON public.promotions (kind) WHERE status = 'active' AND kind = 'first_topup_match';

CREATE TABLE IF NOT EXISTS public.promo_credits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  wallet_id uuid NOT NULL REFERENCES public.wallets(id) ON DELETE CASCADE,
  promotion_id uuid REFERENCES public.promotions(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('first_topup_match', 'manual')),
  payment_id uuid UNIQUE REFERENCES public.payments(id) ON DELETE SET NULL,
  phone_number text,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  remaining numeric(14,6) NOT NULL CHECK (remaining >= 0),
  expired_amount numeric(14,6) NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'depleted', 'expired', 'revoked')),
  note text,
  granted_by uuid,
  revoked_by uuid,
  revoked_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (remaining <= amount)
);

CREATE UNIQUE INDEX IF NOT EXISTS promo_credits_one_first_topup_per_org
  ON public.promo_credits (organization_id) WHERE kind = 'first_topup_match';
CREATE UNIQUE INDEX IF NOT EXISTS promo_credits_one_first_topup_per_phone
  ON public.promo_credits (phone_number) WHERE kind = 'first_topup_match' AND phone_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS promo_credits_spendable
  ON public.promo_credits (organization_id, expires_at) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS promo_credits_expiry_due
  ON public.promo_credits (expires_at) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.promo_credit_usages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promo_credit_id uuid NOT NULL REFERENCES public.promo_credits(id) ON DELETE CASCADE,
  campaign_spend_id uuid NOT NULL REFERENCES public.campaign_spend(id) ON DELETE CASCADE,
  amount numeric(14,6) NOT NULL CHECK (amount > 0),
  reversed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (promo_credit_id, campaign_spend_id)
);
CREATE INDEX IF NOT EXISTS promo_credit_usages_spend ON public.promo_credit_usages (campaign_spend_id);

-- Server-only tables: RLS on, no policies. Reads go through the
-- permission-checking functions below.
ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promo_credits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promo_credit_usages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.promotions, public.promo_credits, public.promo_credit_usages FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalize_ke_msisdn(_raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN d IS NULL OR d = '' THEN NULL
    WHEN d ~ '^254[17][0-9]{8}$' THEN d
    WHEN d ~ '^0[17][0-9]{8}$' THEN '254' || substr(d, 2)
    WHEN d ~ '^[17][0-9]{8}$' THEN '254' || d
    ELSE d
  END
  FROM (SELECT regexp_replace(coalesce(_raw, ''), '\D', '', 'g') AS d) x;
$$;

-- The live first-top-up offer, or NULL.
CREATE OR REPLACE FUNCTION public.current_first_topup_promotion()
RETURNS public.promotions
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT p.* FROM public.promotions p
  WHERE p.kind = 'first_topup_match' AND p.status = 'active'
    AND (p.starts_at IS NULL OR p.starts_at <= now())
    AND (p.ends_at IS NULL OR p.ends_at > now())
  ORDER BY p.created_at DESC
  LIMIT 1;
$$;

-- ---------------------------------------------------------------------------
-- Award: called from complete_payment after the deposit is credited.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.award_topup_bonus(_payment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _payment record;
  _promo public.promotions;
  _phone text;
  _bonus numeric(14,2);
  _credit_id uuid;
BEGIN
  SELECT id, organization_id, wallet_id, amount, currency, phone_number, status
    INTO _payment FROM public.payments WHERE id = _payment_id;
  IF NOT FOUND OR _payment.status <> 'completed' OR _payment.currency <> 'KES' THEN
    RETURN jsonb_build_object('awarded', false, 'reason', 'not_eligible_payment');
  END IF;

  SELECT * INTO _promo FROM public.current_first_topup_promotion();
  IF _promo.id IS NULL THEN
    RETURN jsonb_build_object('awarded', false, 'reason', 'no_active_offer');
  END IF;
  -- Serialise awards for this offer so the budget can't be overspent.
  PERFORM 1 FROM public.promotions WHERE id = _promo.id FOR UPDATE;
  SELECT * INTO _promo FROM public.promotions WHERE id = _promo.id;

  IF _payment.amount < _promo.min_topup THEN
    RETURN jsonb_build_object('awarded', false, 'reason', 'below_minimum');
  END IF;

  IF _promo.new_customers_only AND EXISTS (
    SELECT 1 FROM public.payments
    WHERE organization_id = _payment.organization_id AND status = 'completed' AND id <> _payment.id
  ) THEN
    RETURN jsonb_build_object('awarded', false, 'reason', 'not_first_topup');
  END IF;

  _phone := public.normalize_ke_msisdn(_payment.phone_number);

  IF EXISTS (SELECT 1 FROM public.promo_credits
             WHERE kind = 'first_topup_match'
               AND (organization_id = _payment.organization_id
                    OR (_phone IS NOT NULL AND phone_number = _phone))) THEN
    RETURN jsonb_build_object('awarded', false, 'reason', 'already_claimed');
  END IF;

  _bonus := round(_payment.amount * _promo.percent / 100.0, 2);
  IF _promo.max_bonus IS NOT NULL THEN _bonus := least(_bonus, _promo.max_bonus); END IF;
  IF _promo.budget_amount IS NOT NULL THEN
    _bonus := least(_bonus, greatest(_promo.budget_amount - _promo.issued_amount, 0));
  END IF;
  IF _bonus <= 0 THEN
    RETURN jsonb_build_object('awarded', false, 'reason', 'budget_exhausted');
  END IF;

  -- Lock order everywhere: wallet, then credit lots.
  PERFORM 1 FROM public.wallets WHERE id = _payment.wallet_id FOR UPDATE;

  BEGIN
    INSERT INTO public.promo_credits (
      organization_id, wallet_id, promotion_id, kind, payment_id, phone_number,
      amount, remaining, expires_at, note
    ) VALUES (
      _payment.organization_id, _payment.wallet_id, _promo.id, 'first_topup_match', _payment.id, _phone,
      _bonus, _bonus, now() + make_interval(days => _promo.expiry_days), _promo.name
    ) RETURNING id INTO _credit_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('awarded', false, 'reason', 'already_claimed');
  END;

  UPDATE public.wallets
     SET promo_balance_amount = promo_balance_amount + _bonus, updated_at = now()
   WHERE id = _payment.wallet_id;

  UPDATE public.promotions
     SET issued_amount = issued_amount + _bonus,
         redemptions = redemptions + 1,
         updated_at = now()
   WHERE id = _promo.id;

  RETURN jsonb_build_object('awarded', true, 'credit_id', _credit_id, 'amount', _bonus,
    'expires_at', now() + make_interval(days => _promo.expiry_days));
END;
$$;

REVOKE ALL ON FUNCTION public.award_topup_bonus(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_topup_bonus(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- complete_payment: unchanged behaviour + bonus award (+ search_path).
-- Body copied from the live definition (2026-12-15).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_payment(
  _payment_id uuid,
  _provider text DEFAULT 'payzaapi'::text,
  _provider_reference text DEFAULT NULL::text,
  _provider_transaction_id text DEFAULT NULL::text,
  _provider_receipt text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  _payment record;
  _wallet record;
  _existing_txn record;
  _balance_after numeric;
  _wallet_balance numeric;
  _newly_deposited boolean := false;
  _bonus jsonb := NULL;
BEGIN
  SELECT id, status, amount, currency, wallet_id, organization_id, provider, reference
    INTO _payment
    FROM public.payments
   WHERE id = _payment_id
     AND provider = _provider
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found for id=% provider=%', _payment_id, _provider;
  END IF;

  IF _payment.status = 'completed' THEN
    SELECT balance_amount INTO _wallet_balance FROM public.wallets WHERE id = _payment.wallet_id;
    RETURN jsonb_build_object(
      'payment_id', _payment.id,
      'status', 'completed',
      'wallet_balance', COALESCE(_wallet_balance, 0),
      'already_completed', true
    );
  END IF;

  IF _payment.status NOT IN ('pending', 'processing') THEN
    RAISE EXCEPTION 'Payment id=% is in status=% and cannot be completed', _payment_id, _payment.status;
  END IF;

  SELECT id, balance_amount, currency, organization_id
    INTO _wallet
    FROM public.wallets
   WHERE id = _payment.wallet_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Wallet not found for id=%', _payment.wallet_id;
  END IF;

  IF _wallet.currency IS DISTINCT FROM _payment.currency THEN
    RAISE EXCEPTION 'Wallet currency % does not match payment currency %', _wallet.currency, _payment.currency;
  END IF;

  SELECT 1 INTO _existing_txn
    FROM public.wallet_transactions
   WHERE reference_id = _payment.id::text
     AND reference_type = 'payment'
   LIMIT 1;

  IF NOT FOUND THEN
    _newly_deposited := true;
    _balance_after := COALESCE(_wallet.balance_amount, 0) + _payment.amount;

    UPDATE public.wallets
       SET balance_amount = _balance_after,
           lifetime_deposited = COALESCE(lifetime_deposited, 0) + _payment.amount,
           updated_at = now()
     WHERE id = _wallet.id;

    INSERT INTO public.wallet_transactions (
      id, wallet_id, organization_id, type, amount, balance_after,
      currency, description, idempotency_key, reference_type, reference_id, created_by
    ) VALUES (
      gen_random_uuid(), _wallet.id, _wallet.organization_id, 'deposit', _payment.amount, _balance_after,
      _wallet.currency, 'Payment deposit: ' || _payment.reference, 'payment_' || _payment.id::text,
      'payment', _payment.id::text, NULL
    );
  END IF;

  UPDATE public.payments
     SET status = 'completed',
         completed_at = now(),
         updated_at = now(),
         provider_reference = COALESCE(_provider_reference, provider_reference),
         provider_transaction_id = COALESCE(_provider_transaction_id, provider_transaction_id),
         provider_receipt = COALESCE(_provider_receipt, provider_receipt),
         callback_received_at = COALESCE(callback_received_at, now()),
         verified_at = COALESCE(verified_at, now())
   WHERE id = _payment.id;

  -- Promotions must never block a deposit: any error here is contained.
  IF _newly_deposited THEN
    BEGIN
      _bonus := public.award_topup_bonus(_payment.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'award_topup_bonus failed for payment %: %', _payment.id, SQLERRM;
      _bonus := jsonb_build_object('awarded', false, 'reason', 'error');
    END;
  END IF;

  SELECT balance_amount INTO _wallet_balance FROM public.wallets WHERE id = _wallet.id;

  RETURN jsonb_build_object(
    'payment_id', _payment.id,
    'status', 'completed',
    'wallet_balance', COALESCE(_wallet_balance, 0),
    'already_completed', false,
    'bonus', _bonus
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- charge_campaign_event: bonus credit first, then cash.
-- Based on 20261212090000; only the funding section changes.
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
  _lot record;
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
  _self_dealing boolean;
  _promo_available numeric := 0;
  _promo_used numeric(14,6) := 0;
  _cash_used numeric(14,6);
  _left numeric(14,6);
  _take numeric(14,6);
BEGIN
  IF _event_type NOT IN ('impression', 'click') OR _request_id IS NULL OR _request_id = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_request',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;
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

  -- Funding. The wallet row lock serialises every charge, grant, refund and
  -- expiry for this advertiser, so the bonus total read below is stable.
  SELECT * INTO _wallet
  FROM public.wallets
  WHERE organization_id = _campaign.organization_id AND currency = 'KES'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_wallet',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  _self_dealing := _publisher_org = _campaign.organization_id OR EXISTS (
    SELECT 1
    FROM public.organization_members a
    JOIN public.organization_members b ON b.user_id = a.user_id
    WHERE a.organization_id = _campaign.organization_id
      AND b.organization_id = _publisher_org
  );

  IF NOT _self_dealing THEN
    SELECT COALESCE(sum(remaining), 0) INTO _promo_available
    FROM public.promo_credits
    WHERE organization_id = _campaign.organization_id
      AND status = 'active' AND remaining > 0 AND expires_at > _now;
  END IF;

  IF COALESCE(_wallet.balance_amount, 0) + _promo_available < _event_cost THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'insufficient_funds',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END IF;

  _promo_used := least(_promo_available, _event_cost);
  _cash_used := _event_cost - _promo_used;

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
      organization_id, promo_amount, created_at, updated_at
    ) VALUES (
      _request_id, _campaign_id, _ad_id, _ad_zone_id, _publisher_id, _website_id,
      _event, _event_cost, _publisher_share, _platform_share, _revenue_share,
      _campaign.organization_id, _promo_used, _now, _now
    ) RETURNING id INTO _spend_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'duplicate',
      'amount', 0, 'publisher_amount', 0, 'platform_amount', 0);
  END;

  -- Consume bonus lots, soonest-expiring first.
  _left := _promo_used;
  IF _left > 0 THEN
    FOR _lot IN
      SELECT id, remaining FROM public.promo_credits
      WHERE organization_id = _campaign.organization_id
        AND status = 'active' AND remaining > 0 AND expires_at > _now
      ORDER BY expires_at, created_at
      FOR UPDATE
    LOOP
      EXIT WHEN _left <= 0;
      _take := least(_lot.remaining, _left);
      UPDATE public.promo_credits
         SET remaining = remaining - _take,
             status = CASE WHEN remaining - _take <= 0 THEN 'depleted' ELSE 'active' END,
             updated_at = _now
       WHERE id = _lot.id;
      INSERT INTO public.promo_credit_usages (promo_credit_id, campaign_spend_id, amount)
      VALUES (_lot.id, _spend_id, _take);
      _left := _left - _take;
    END LOOP;
  END IF;

  UPDATE public.campaigns
  SET spent_amount = COALESCE(spent_amount, 0) + _event_cost,
      impressions_count = impressions_count + (CASE WHEN _event_type = 'impression' THEN 1 ELSE 0 END),
      clicks_count = clicks_count + (CASE WHEN _event_type = 'click' THEN 1 ELSE 0 END),
      updated_at = _now
  WHERE id = _campaign_id;

  UPDATE public.wallets
  SET balance_amount = balance_amount - _cash_used,
      promo_balance_amount = greatest(promo_balance_amount - _promo_used, 0),
      lifetime_spent = lifetime_spent + _event_cost,
      updated_at = _now
  WHERE id = _wallet.id
  RETURNING * INTO _wallet;

  -- wallet_transactions is the cash ledger: only the cash part is recorded.
  IF _cash_used > 0 THEN
    INSERT INTO public.wallet_transactions (
      organization_id, wallet_id, type, amount, balance_after, currency,
      description, idempotency_key, reference_type, reference_id, created_at
    ) VALUES (
      _campaign.organization_id, _wallet.id, 'spend', _cash_used, _wallet.balance_amount,
      COALESCE(_wallet.currency, 'KES'),
      'Ad ' || _event_type || CASE WHEN _promo_used > 0
        THEN ' (KES ' || trim(to_char(_promo_used, 'FM999999990.00')) || ' from bonus credit)' ELSE '' END,
      'spend-' || _request_id || '-' || _event_type, 'campaign', _campaign_id::text, _now
    );
  END IF;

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
    'amount', _event_cost, 'publisher_amount', _publisher_share, 'platform_amount', _platform_share,
    'promo_amount', _promo_used);
END;
$$;

REVOKE ALL ON FUNCTION public.charge_campaign_event(uuid, uuid, uuid, text, uuid, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charge_campaign_event(uuid, uuid, uuid, text, uuid, text, uuid)
  TO service_role;

-- ---------------------------------------------------------------------------
-- refund_campaign_spend: return the cash part as cash and the bonus part to
-- its original (still unexpired) credit lot. Lock order now matches billing
-- (campaign -> wallet -> lots).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refund_campaign_spend(_campaign_spend_id uuid, _reason text DEFAULT NULL::text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _spend public.campaign_spend;
  _wallet public.wallets;
  _key text;
  _cash numeric;
  _promo_back numeric := 0;
  _u record;
BEGIN
  SELECT * INTO _spend FROM public.campaign_spend WHERE id = _campaign_spend_id FOR UPDATE;
  IF _spend.id IS NULL THEN RAISE EXCEPTION 'spend_not_found'; END IF;
  _key := 'refund-' || _spend.id::text;
  IF EXISTS (
    SELECT 1 FROM public.wallet_transactions
    WHERE organization_id = _spend.organization_id AND idempotency_key = _key
  ) OR EXISTS (
    SELECT 1 FROM public.promo_credit_usages WHERE campaign_spend_id = _spend.id AND reversed_at IS NOT NULL
  ) THEN
    RETURN json_build_object('ok', true, 'duplicate', true, 'amount', _spend.amount);
  END IF;

  PERFORM 1 FROM public.campaigns WHERE id = _spend.campaign_id FOR UPDATE;

  SELECT * INTO _wallet FROM public.wallets
    WHERE organization_id = _spend.organization_id
    ORDER BY (currency = 'KES') DESC, created_at LIMIT 1 FOR UPDATE;
  IF _wallet.id IS NULL THEN RAISE EXCEPTION 'wallet_not_found'; END IF;

  -- Bonus part: back into the lot it came from, if that lot can still be spent.
  FOR _u IN
    SELECT u.id, u.amount, c.id AS credit_id, c.status, c.expires_at
    FROM public.promo_credit_usages u
    JOIN public.promo_credits c ON c.id = u.promo_credit_id
    WHERE u.campaign_spend_id = _spend.id AND u.reversed_at IS NULL
    ORDER BY c.expires_at
    FOR UPDATE OF u, c
  LOOP
    UPDATE public.promo_credit_usages SET reversed_at = now() WHERE id = _u.id;
    IF _u.status IN ('active', 'depleted') AND _u.expires_at > now() THEN
      UPDATE public.promo_credits
         SET remaining = remaining + _u.amount, status = 'active', updated_at = now()
       WHERE id = _u.credit_id;
      _promo_back := _promo_back + _u.amount;
    END IF;
  END LOOP;

  _cash := greatest(_spend.amount - COALESCE(_spend.promo_amount, 0), 0);

  UPDATE public.wallets SET
    balance_amount = balance_amount + _cash,
    promo_balance_amount = promo_balance_amount + _promo_back,
    lifetime_spent = greatest(lifetime_spent - _spend.amount, 0),
    updated_at = now()
  WHERE id = _wallet.id RETURNING * INTO _wallet;

  IF _cash > 0 THEN
    INSERT INTO public.wallet_transactions
      (organization_id, wallet_id, type, amount, balance_after, currency, description, idempotency_key, reference_type, reference_id)
    VALUES
      (_spend.organization_id, _wallet.id, 'refund', _cash, _wallet.balance_amount, _wallet.currency,
       COALESCE(_reason, 'Refund'), _key, 'campaign_spend', _spend.id::text);
  END IF;

  UPDATE public.campaigns SET
    spent_amount = greatest(spent_amount - _spend.amount, 0), updated_at = now()
  WHERE id = _spend.campaign_id;
  UPDATE public.publisher_earnings SET status = 'reversed', updated_at = now()
  WHERE campaign_spend_id = _spend.id AND status IN ('pending','available');
  RETURN json_build_object('ok', true, 'duplicate', false, 'amount', _spend.amount,
    'cash_refunded', _cash, 'bonus_restored', _promo_back);
END
$$;

REVOKE ALL ON FUNCTION public.refund_campaign_spend(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_campaign_spend(uuid, text) TO service_role;

-- ---------------------------------------------------------------------------
-- Expiry: run by the scheduled worker. Safe to repeat.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.expire_promo_credits()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _w record;
  _sum numeric;
  _lots integer := 0;
  _total numeric := 0;
BEGIN
  FOR _w IN
    SELECT DISTINCT wallet_id FROM public.promo_credits
    WHERE status = 'active' AND expires_at <= now()
  LOOP
    PERFORM 1 FROM public.wallets WHERE id = _w.wallet_id FOR UPDATE;
    WITH expired AS (
      UPDATE public.promo_credits
         SET expired_amount = remaining, remaining = 0, status = 'expired', updated_at = now()
       WHERE wallet_id = _w.wallet_id AND status = 'active' AND expires_at <= now()
      RETURNING expired_amount
    )
    SELECT COALESCE(sum(expired_amount), 0), count(*) INTO _sum, _lots FROM expired;
    UPDATE public.wallets
       SET promo_balance_amount = greatest(promo_balance_amount - _sum, 0), updated_at = now()
     WHERE id = _w.wallet_id;
    _total := _total + _sum;
  END LOOP;
  RETURN jsonb_build_object('expired_amount', _total);
END;
$$;

REVOKE ALL ON FUNCTION public.expire_promo_credits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_promo_credits() TO service_role;

-- ---------------------------------------------------------------------------
-- Advertiser view: bonus balance, credit history and the current offer.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_promo_overview(_organization_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _promo public.promotions;
  _eligible boolean := false;
  _offer jsonb := NULL;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND NOT public.is_org_member(_organization_id, auth.uid())
     AND NOT public.is_platform_staff(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _promo FROM public.current_first_topup_promotion();
  IF _promo.id IS NOT NULL
     AND (_promo.budget_amount IS NULL OR _promo.issued_amount < _promo.budget_amount) THEN
    _eligible := NOT EXISTS (SELECT 1 FROM public.promo_credits
                             WHERE organization_id = _organization_id AND kind = 'first_topup_match')
      AND (NOT _promo.new_customers_only OR NOT EXISTS (
        SELECT 1 FROM public.payments WHERE organization_id = _organization_id AND status = 'completed'));
    IF _eligible THEN
      _offer := jsonb_build_object(
        'name', _promo.name, 'percent', _promo.percent, 'min_topup', _promo.min_topup,
        'max_bonus', _promo.max_bonus, 'expiry_days', _promo.expiry_days, 'ends_at', _promo.ends_at);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'bonus_balance', COALESCE((
      SELECT sum(remaining) FROM public.promo_credits
      WHERE organization_id = _organization_id AND status = 'active' AND expires_at > now()), 0),
    'next_expiry', (
      SELECT min(expires_at) FROM public.promo_credits
      WHERE organization_id = _organization_id AND status = 'active' AND remaining > 0 AND expires_at > now()),
    'offer', _offer,
    'credits', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'kind', c.kind, 'amount', c.amount, 'remaining', c.remaining,
        'status', CASE WHEN c.status = 'active' AND c.expires_at <= now() THEN 'expired' ELSE c.status END,
        'expires_at', c.expires_at, 'created_at', c.created_at, 'note', c.note) ORDER BY c.created_at DESC)
      FROM (SELECT * FROM public.promo_credits WHERE organization_id = _organization_id
            ORDER BY created_at DESC LIMIT 50) c), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_promo_overview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_promo_overview(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Admin functions (platform admins only; checked inside each function).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.require_platform_admin()
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_platform_admin(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.current_actor_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  -- audit_logs.actor_email is NOT NULL.
  SELECT COALESCE((SELECT email FROM auth.users WHERE id = auth.uid()), 'system');
$$;
REVOKE ALL ON FUNCTION public.current_actor_email() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_promotions_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  RETURN jsonb_build_object(
    'promotions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'kind', p.kind, 'percent', p.percent, 'min_topup', p.min_topup,
        'max_bonus', p.max_bonus, 'expiry_days', p.expiry_days, 'new_customers_only', p.new_customers_only,
        'budget_amount', p.budget_amount, 'issued_amount', p.issued_amount, 'redemptions', p.redemptions,
        'starts_at', p.starts_at, 'ends_at', p.ends_at, 'status', p.status, 'created_at', p.created_at,
        'spent_amount', COALESCE((SELECT sum(u.amount) FROM public.promo_credit_usages u
            JOIN public.promo_credits c ON c.id = u.promo_credit_id
            WHERE c.promotion_id = p.id AND u.reversed_at IS NULL), 0),
        'expired_amount', COALESCE((SELECT sum(c.expired_amount) FROM public.promo_credits c
            WHERE c.promotion_id = p.id), 0),
        'cash_after', COALESCE((SELECT sum(pay.amount) FROM public.payments pay
            WHERE pay.status = 'completed'
              AND pay.organization_id IN (SELECT organization_id FROM public.promo_credits WHERE promotion_id = p.id)
              AND pay.id NOT IN (SELECT payment_id FROM public.promo_credits WHERE promotion_id = p.id AND payment_id IS NOT NULL)), 0)
      ) ORDER BY p.created_at DESC)
      FROM public.promotions p), '[]'::jsonb),
    'totals', jsonb_build_object(
      'outstanding', COALESCE((SELECT sum(remaining) FROM public.promo_credits WHERE status = 'active' AND expires_at > now()), 0),
      'spent', COALESCE((SELECT sum(amount) FROM public.promo_credit_usages WHERE reversed_at IS NULL), 0),
      'issued', COALESCE((SELECT sum(amount) FROM public.promo_credits), 0),
      'expired', COALESCE((SELECT sum(expired_amount) FROM public.promo_credits), 0)
    ),
    'credits', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'organization_id', c.organization_id, 'organization_name', o.name, 'kind', c.kind,
        'amount', c.amount, 'remaining', c.remaining, 'status', c.status, 'expires_at', c.expires_at,
        'note', c.note, 'created_at', c.created_at) ORDER BY c.created_at DESC)
      FROM (SELECT * FROM public.promo_credits ORDER BY created_at DESC LIMIT 200) c
      JOIN public.organizations o ON o.id = c.organization_id), '[]'::jsonb),
    'advertisers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name,
        'cash', COALESCE(w.balance_amount, 0), 'bonus', COALESCE(w.promo_balance_amount, 0)) ORDER BY o.name)
      FROM public.organizations o
      JOIN public.advertisers a ON a.organization_id = o.id
      LEFT JOIN public.wallets w ON w.organization_id = o.id AND w.currency = 'KES'), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_promotion(
  _id uuid,
  _name text,
  _percent numeric,
  _min_topup numeric,
  _max_bonus numeric,
  _expiry_days integer,
  _budget_amount numeric,
  _new_customers_only boolean,
  _starts_at timestamptz,
  _ends_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _out uuid;
BEGIN
  PERFORM public.require_platform_admin();
  IF _id IS NULL THEN
    INSERT INTO public.promotions (name, kind, percent, min_topup, max_bonus, expiry_days, budget_amount,
      new_customers_only, starts_at, ends_at, status, created_by)
    VALUES (trim(_name), 'first_topup_match', _percent, COALESCE(_min_topup, 0), _max_bonus, _expiry_days,
      _budget_amount, COALESCE(_new_customers_only, true), _starts_at, _ends_at, 'paused', auth.uid())
    RETURNING id INTO _out;
  ELSE
    UPDATE public.promotions SET
      name = trim(_name), percent = _percent, min_topup = COALESCE(_min_topup, 0), max_bonus = _max_bonus,
      expiry_days = _expiry_days, budget_amount = _budget_amount,
      new_customers_only = COALESCE(_new_customers_only, true),
      starts_at = _starts_at, ends_at = _ends_at, updated_at = now()
    WHERE id = _id
    RETURNING id INTO _out;
    IF _out IS NULL THEN RAISE EXCEPTION 'promotion_not_found'; END IF;
  END IF;
  PERFORM public.log_audit_event(auth.uid(), public.current_actor_email(), 'promotion.save', 'promotion', _out::text, _name,
    jsonb_build_object('percent', _percent, 'min_topup', _min_topup, 'max_bonus', _max_bonus,
      'expiry_days', _expiry_days, 'budget_amount', _budget_amount), NULL, NULL);
  RETURN _out;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_promotion_status(_id uuid, _status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  IF _status NOT IN ('active', 'paused', 'ended') THEN RAISE EXCEPTION 'invalid_status'; END IF;
  IF _status = 'active' THEN
    -- Turning one first-top-up offer on turns any other one off.
    UPDATE public.promotions SET status = 'paused', updated_at = now()
     WHERE kind = 'first_topup_match' AND status = 'active' AND id <> _id;
  END IF;
  UPDATE public.promotions SET status = _status, updated_at = now() WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'promotion_not_found'; END IF;
  PERFORM public.log_audit_event(auth.uid(), public.current_actor_email(), 'promotion.status', 'promotion', _id::text, _status,
    '{}'::jsonb, NULL, NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_grant_promo_credit(
  _organization_id uuid,
  _amount numeric,
  _expiry_days integer,
  _note text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _wallet record;
  _id uuid;
BEGIN
  PERFORM public.require_platform_admin();
  IF _amount IS NULL OR _amount <= 0 OR _amount > 100000 THEN RAISE EXCEPTION 'invalid_amount'; END IF;
  IF _expiry_days IS NULL OR _expiry_days < 1 OR _expiry_days > 365 THEN RAISE EXCEPTION 'invalid_expiry'; END IF;
  IF COALESCE(trim(_note), '') = '' THEN RAISE EXCEPTION 'note_required'; END IF;

  SELECT * INTO _wallet FROM public.wallets
   WHERE organization_id = _organization_id AND currency = 'KES' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no_wallet'; END IF;

  INSERT INTO public.promo_credits (organization_id, wallet_id, kind, amount, remaining, expires_at, note, granted_by)
  VALUES (_organization_id, _wallet.id, 'manual', round(_amount, 2), round(_amount, 2),
          now() + make_interval(days => _expiry_days), trim(_note), auth.uid())
  RETURNING id INTO _id;

  UPDATE public.wallets SET promo_balance_amount = promo_balance_amount + round(_amount, 2), updated_at = now()
   WHERE id = _wallet.id;

  PERFORM public.log_audit_event(auth.uid(), public.current_actor_email(), 'promo_credit.grant', 'organization', _organization_id::text,
    trim(_note), jsonb_build_object('amount', _amount, 'expiry_days', _expiry_days, 'credit_id', _id), NULL, NULL);
  RETURN _id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_revoke_promo_credit(_credit_id uuid, _reason text)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _c record;
  _taken numeric;
BEGIN
  PERFORM public.require_platform_admin();
  SELECT wallet_id INTO _c FROM public.promo_credits WHERE id = _credit_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'credit_not_found'; END IF;
  PERFORM 1 FROM public.wallets WHERE id = _c.wallet_id FOR UPDATE;
  SELECT * INTO _c FROM public.promo_credits WHERE id = _credit_id FOR UPDATE;
  IF _c.status NOT IN ('active', 'depleted') THEN RETURN 0; END IF;
  _taken := _c.remaining;
  UPDATE public.promo_credits
     SET remaining = 0, status = 'revoked', revoked_by = auth.uid(), revoked_reason = _reason, updated_at = now()
   WHERE id = _credit_id;
  UPDATE public.wallets SET promo_balance_amount = greatest(promo_balance_amount - _taken, 0), updated_at = now()
   WHERE id = _c.wallet_id;
  PERFORM public.log_audit_event(auth.uid(), public.current_actor_email(), 'promo_credit.revoke', 'organization', _c.organization_id::text,
    COALESCE(_reason, ''), jsonb_build_object('credit_id', _credit_id, 'amount', _taken), NULL, NULL);
  RETURN _taken;
END;
$$;

REVOKE ALL ON FUNCTION public.require_platform_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_promotions_overview() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_save_promotion(uuid, text, numeric, numeric, numeric, integer, numeric, boolean, timestamptz, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_promotion_status(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_grant_promo_credit(uuid, numeric, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_revoke_promo_credit(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.require_platform_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_promotions_overview() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_save_promotion(uuid, text, numeric, numeric, numeric, integer, numeric, boolean, timestamptz, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_promotion_status(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_grant_promo_credit(uuid, numeric, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_revoke_promo_credit(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.normalize_ke_msisdn(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_first_topup_promotion() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_first_topup_promotion() TO service_role;

-- ---------------------------------------------------------------------------
-- Existing pieces that must count bonus credit as "funded"
-- ---------------------------------------------------------------------------
-- Campaigns paused for insufficient funds resume when bonus credit arrives too.
CREATE OR REPLACE FUNCTION public.resume_campaigns_after_wallet_credit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.currency = 'KES'
     AND (COALESCE(NEW.balance_amount, 0) > 0 OR COALESCE(NEW.promo_balance_amount, 0) > 0) THEN
    -- SKIP LOCKED avoids a lock-order deadlock with the billing RPC (campaign -> wallet).
    UPDATE public.campaigns
    SET status = 'active', pause_reason = NULL, updated_at = now()
    WHERE id IN (
      SELECT c.id FROM public.campaigns c
      WHERE c.organization_id = NEW.organization_id
        AND c.status = 'paused'
        AND c.pause_reason = 'insufficient_funds'
        AND c.approval_status = 'approved'
        AND COALESCE(c.spent_amount, 0) < COALESCE(c.total_budget, 0)
      FOR UPDATE SKIP LOCKED
    );
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.resume_campaigns_after_wallet_credit() FROM PUBLIC, anon, authenticated;

-- Reconciliation: the cash ledger now only carries the cash part of a charge.
CREATE OR REPLACE FUNCTION public.billing_reconciliation(_days integer DEFAULT 7)
RETURNS TABLE(day date, impressions bigint, clicks bigint, spend_rows bigint, spend_total numeric,
  wallet_debit_total numeric, publisher_gross_total numeric, wallet_diff numeric, publisher_diff numeric,
  unbilled_events bigint)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH days AS (
    SELECT d::date AS day
    FROM generate_series((CURRENT_DATE - (GREATEST(_days, 1) - 1)), CURRENT_DATE, interval '1 day') d
  ),
  imp AS (
    SELECT created_at::date AS day, count(*) AS n FROM public.impressions
    WHERE created_at >= CURRENT_DATE - (GREATEST(_days, 1) - 1) GROUP BY 1
  ),
  clk AS (
    SELECT created_at::date AS day, count(*) AS n FROM public.clicks
    WHERE created_at >= CURRENT_DATE - (GREATEST(_days, 1) - 1) GROUP BY 1
  ),
  spend AS (
    SELECT created_at::date AS day, count(*) AS n, COALESCE(sum(amount), 0) AS total,
           COALESCE(sum(amount - COALESCE(promo_amount, 0)), 0) AS cash_total
    FROM public.campaign_spend
    WHERE created_at >= CURRENT_DATE - (GREATEST(_days, 1) - 1) GROUP BY 1
  ),
  wallet AS (
    SELECT created_at::date AS day, COALESCE(sum(amount), 0) AS total
    FROM public.wallet_transactions
    WHERE type = 'spend' AND reference_type = 'campaign'
      AND created_at >= CURRENT_DATE - (GREATEST(_days, 1) - 1) GROUP BY 1
  ),
  earn AS (
    SELECT created_at::date AS day, COALESCE(sum(gross_amount), 0) AS total
    FROM public.publisher_earnings
    WHERE created_at >= CURRENT_DATE - (GREATEST(_days, 1) - 1) GROUP BY 1
  ),
  unbilled AS (
    SELECT created_at::date AS day, count(*) AS n FROM (
      SELECT i.created_at FROM public.impressions i
      JOIN public.campaigns c ON c.id = i.campaign_id
      WHERE c.bid_type = 'cpm' AND COALESCE(i.is_likely_bot, false) = false
        AND i.created_at >= CURRENT_DATE - (GREATEST(_days, 1) - 1)
        AND i.created_at < now() - interval '10 minutes'
        AND NOT EXISTS (SELECT 1 FROM public.campaign_spend s
                        WHERE s.request_id::text = i.request_id::text AND s.event_type::text = 'impression')
      UNION ALL
      SELECT k.created_at FROM public.clicks k
      JOIN public.campaigns c ON c.id = k.campaign_id
      WHERE c.bid_type = 'cpc' AND COALESCE(k.is_likely_bot, false) = false
        AND k.created_at >= CURRENT_DATE - (GREATEST(_days, 1) - 1)
        AND k.created_at < now() - interval '10 minutes'
        AND NOT EXISTS (SELECT 1 FROM public.campaign_spend s
                        WHERE s.request_id::text = k.request_id::text AND s.event_type::text = 'click')
    ) u GROUP BY 1
  )
  SELECT d.day,
         COALESCE(imp.n, 0), COALESCE(clk.n, 0),
         COALESCE(spend.n, 0), COALESCE(spend.total, 0),
         COALESCE(wallet.total, 0), COALESCE(earn.total, 0),
         COALESCE(spend.cash_total, 0) - COALESCE(wallet.total, 0),
         COALESCE(spend.total, 0) - COALESCE(earn.total, 0),
         COALESCE(unbilled.n, 0)
  FROM days d
  LEFT JOIN imp ON imp.day = d.day
  LEFT JOIN clk ON clk.day = d.day
  LEFT JOIN spend ON spend.day = d.day
  LEFT JOIN wallet ON wallet.day = d.day
  LEFT JOIN earn ON earn.day = d.day
  LEFT JOIN unbilled ON unbilled.day = d.day
  ORDER BY d.day DESC;
$$;

-- ---------------------------------------------------------------------------
-- Launch offer
-- ---------------------------------------------------------------------------
INSERT INTO public.promotions (name, kind, percent, min_topup, max_bonus, expiry_days, new_customers_only,
  budget_amount, status)
SELECT 'Launch offer: 30% bonus on your first top-up', 'first_topup_match', 30, 1000, 1500, 30, true, 50000, 'active'
WHERE NOT EXISTS (SELECT 1 FROM public.promotions WHERE kind = 'first_topup_match');

-- ---------------------------------------------------------------------------
-- Rollback (manual):
--   Re-apply 20261212090000 (charge_campaign_event) and the previous
--   complete_payment / refund_campaign_spend / billing_reconciliation /
--   resume_campaigns_after_wallet_credit definitions, then:
--   DROP FUNCTION public.admin_revoke_promo_credit(uuid, text), public.admin_grant_promo_credit(uuid, numeric, integer, text),
--     public.admin_set_promotion_status(uuid, text), public.admin_save_promotion(uuid, text, numeric, numeric, numeric, integer, numeric, boolean, timestamptz, timestamptz),
--     public.admin_promotions_overview(), public.require_platform_admin(), public.get_promo_overview(uuid),
--     public.expire_promo_credits(), public.award_topup_bonus(uuid), public.current_first_topup_promotion(),
--     public.normalize_ke_msisdn(text);
--   DROP TABLE public.promo_credit_usages, public.promo_credits, public.promotions;
--   ALTER TABLE public.campaign_spend DROP COLUMN promo_amount;
--   ALTER TABLE public.wallets DROP COLUMN promo_balance_amount;
