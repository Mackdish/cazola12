-- House ads: TradeMall's own adverts, used to fill publisher zones that have no
-- eligible paid advert (and as the fallback when ad serving errors).
--
-- * Adds a name, an exact size, alt text and a rotation weight, so each zone
--   gets a correctly sized creative instead of a single 300x250 placeholder.
-- * Seeds two TradeMall campaigns ("Advertise your business here" for
--   advertisers, "Earn money from your website" for publishers) in the four
--   sizes live zones use. Images are served from the app: /house-ads/*.png.
-- * Deactivates the old placehold.co placeholder.
--
-- House ads are never billed: no advertiser is charged and no publisher
-- earnings are recorded for them. Idempotent.

ALTER TABLE public.house_ads ADD COLUMN IF NOT EXISTS name text;
ALTER TABLE public.house_ads ADD COLUMN IF NOT EXISTS width integer;
ALTER TABLE public.house_ads ADD COLUMN IF NOT EXISTS height integer;
ALTER TABLE public.house_ads ADD COLUMN IF NOT EXISTS alt_text text;
ALTER TABLE public.house_ads ADD COLUMN IF NOT EXISTS weight integer NOT NULL DEFAULT 1;

DO $$ BEGIN
  ALTER TABLE public.house_ads ADD CONSTRAINT house_ads_size_valid
    CHECK ((width IS NULL AND height IS NULL) OR (width BETWEEN 50 AND 2000 AND height BETWEEN 30 AND 2000));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.house_ads ADD CONSTRAINT house_ads_weight_valid CHECK (weight BETWEEN 0 AND 100);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.house_ads ADD CONSTRAINT house_ads_urls_https
    CHECK (creative_url ~ '^https://' AND click_url ~ '^https://');
EXCEPTION WHEN duplicate_object OR check_violation THEN NULL; END $$;

-- Retire the placeholder.
UPDATE public.house_ads SET active = false, updated_at = now()
WHERE creative_url LIKE 'https://placehold.co/%';

-- TradeMall promotion, four sizes x two messages.
INSERT INTO public.house_ads (name, creative_url, click_url, width, height, alt_text, weight, active)
SELECT v.name, v.creative_url, v.click_url, v.width, v.height, v.alt_text, 1, true
FROM (VALUES
  ('TradeMall: Advertise your business (300x250)', 'https://trademall.co.ke/house-ads/trademall-advertise-300x250.png',
   'https://trademall.co.ke/advertisers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=advertise&utm_content=300x250', 300, 250,
   'Advertise your business here with TradeMall. Reach readers on websites across Kenya.'),
  ('TradeMall: Advertise your business (336x280)', 'https://trademall.co.ke/house-ads/trademall-advertise-336x280.png',
   'https://trademall.co.ke/advertisers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=advertise&utm_content=336x280', 336, 280,
   'Advertise your business here with TradeMall. Reach readers on websites across Kenya.'),
  ('TradeMall: Advertise your business (728x90)', 'https://trademall.co.ke/house-ads/trademall-advertise-728x90.png',
   'https://trademall.co.ke/advertisers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=advertise&utm_content=728x90', 728, 90,
   'Advertise your business here with TradeMall. Reach readers on websites across Kenya.'),
  ('TradeMall: Advertise your business (320x50)', 'https://trademall.co.ke/house-ads/trademall-advertise-320x50.png',
   'https://trademall.co.ke/advertisers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=advertise&utm_content=320x50', 320, 50,
   'Advertise your business with TradeMall.'),
  ('TradeMall: Earn from your website (300x250)', 'https://trademall.co.ke/house-ads/trademall-publish-300x250.png',
   'https://trademall.co.ke/publishers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=publish&utm_content=300x250', 300, 250,
   'Earn money from your website with TradeMall. Free to join.'),
  ('TradeMall: Earn from your website (336x280)', 'https://trademall.co.ke/house-ads/trademall-publish-336x280.png',
   'https://trademall.co.ke/publishers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=publish&utm_content=336x280', 336, 280,
   'Earn money from your website with TradeMall. Free to join.'),
  ('TradeMall: Earn from your website (728x90)', 'https://trademall.co.ke/house-ads/trademall-publish-728x90.png',
   'https://trademall.co.ke/publishers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=publish&utm_content=728x90', 728, 90,
   'Earn money from your website with TradeMall. Free to join.'),
  ('TradeMall: Earn from your website (320x50)', 'https://trademall.co.ke/house-ads/trademall-publish-320x50.png',
   'https://trademall.co.ke/publishers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=publish&utm_content=320x50', 320, 50,
   'Earn money from your website with TradeMall.')
) AS v(name, creative_url, click_url, width, height, alt_text)
WHERE NOT EXISTS (SELECT 1 FROM public.house_ads h WHERE h.creative_url = v.creative_url);
