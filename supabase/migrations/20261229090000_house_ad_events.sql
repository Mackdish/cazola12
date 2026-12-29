-- House-ad impressions and clicks, for publishers' dashboards.
--
-- House ads are TradeMall's own adverts that fill a zone when no paid ad is
-- eligible. They are never billed and publishers earn nothing on them, so they
-- are kept apart from impressions/clicks (which feed billing, campaign spend
-- and publisher earnings). The app writes here with the service role; a
-- publisher can read only rows for their own publisher profiles.
-- Idempotent.

CREATE TABLE IF NOT EXISTS public.house_ad_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type    text NOT NULL CHECK (event_type IN ('impression', 'click')),
  request_id    text NOT NULL,
  house_ad_id   uuid REFERENCES public.house_ads(id) ON DELETE SET NULL,
  ad_zone_id    uuid NOT NULL REFERENCES public.ad_zones(id) ON DELETE CASCADE,
  website_id    uuid NOT NULL REFERENCES public.websites(id) ON DELETE CASCADE,
  publisher_id  uuid NOT NULL REFERENCES public.publishers(id) ON DELETE CASCADE,
  device_type   text,
  country       text,
  is_likely_bot boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT house_ad_events_once UNIQUE (request_id, event_type)
);

CREATE INDEX IF NOT EXISTS house_ad_events_publisher_time
  ON public.house_ad_events (publisher_id, created_at);
CREATE INDEX IF NOT EXISTS house_ad_events_website_time
  ON public.house_ad_events (website_id, created_at);

ALTER TABLE public.house_ad_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS house_ad_events_select_own ON public.house_ad_events;
CREATE POLICY house_ad_events_select_own ON public.house_ad_events
  FOR SELECT TO authenticated
  USING (
    public.is_platform_staff(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.publishers p
      WHERE p.id = house_ad_events.publisher_id
        AND public.is_org_member(p.organization_id, auth.uid())
    )
  );

-- No insert/update/delete policies: only the service role writes.
REVOKE INSERT, UPDATE, DELETE ON public.house_ad_events FROM anon, authenticated;
REVOKE ALL ON public.house_ad_events FROM anon;
GRANT SELECT ON public.house_ad_events TO authenticated;

-- Daily totals for the dashboard (UTC days, like publisher_daily_stats).
-- SECURITY INVOKER: the policy above limits it to the caller's own rows.
CREATE OR REPLACE FUNCTION public.publisher_house_ad_stats(
  _publisher_ids uuid[],
  _from date,
  _to date,
  _website_id uuid DEFAULT NULL
)
RETURNS TABLE (day date, impressions bigint, clicks bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT (e.created_at AT TIME ZONE 'UTC')::date AS day,
         count(*) FILTER (WHERE e.event_type = 'impression') AS impressions,
         count(*) FILTER (WHERE e.event_type = 'click') AS clicks
  FROM public.house_ad_events e
  WHERE e.publisher_id = ANY (_publisher_ids)
    AND (_website_id IS NULL OR e.website_id = _website_id)
    AND NOT e.is_likely_bot
    AND e.created_at >= (_from::timestamp AT TIME ZONE 'UTC')
    AND e.created_at < ((_to + 1)::timestamp AT TIME ZONE 'UTC')
  GROUP BY 1
  ORDER BY 1;
$$;

REVOKE ALL ON FUNCTION public.publisher_house_ad_stats(uuid[], date, date, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.publisher_house_ad_stats(uuid[], date, date, uuid) TO authenticated;
