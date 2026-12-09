-- Security fix (pen-test finding: High).
--
-- 20260825200002_payment_reliability.sql created
--   payments_select_public ... FOR SELECT TO anon, authenticated USING (true)
-- RLS policies cannot restrict "by reference only"; USING (true) exposes every
-- row of public.payments (amounts, wallet/org ids, provider references) to
-- anyone holding the publishable key that is committed in .env.
--
-- All application reads of public.payments go through the service-role client
-- (supabaseAdmin), which bypasses RLS, so removing the public policy does not
-- affect checkout, callbacks or the v1 API. Status lookups by reference are
-- served by publicFetchPaymentStatus (server function).

DROP POLICY IF EXISTS payments_select_public ON public.payments;

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

-- Defence in depth: active members of the owning organisation may read their
-- own organisation's payments through a user-scoped client. Nobody else can.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'payments'
      AND policyname = 'payments_select_org_members'
  ) THEN
    CREATE POLICY payments_select_org_members
      ON public.payments
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.organization_members m
          WHERE m.organization_id = payments.organization_id
            AND m.user_id = auth.uid()
            AND m.status = 'active'
        )
      );
  END IF;
END $$;

-- Remove any broad table grants left to anonymous callers.
REVOKE ALL ON public.payments FROM anon;

-- Verification (run manually; expect zero rows for anon-readable policies):
--   SELECT policyname, roles, cmd, qual FROM pg_policies WHERE tablename = 'payments';
