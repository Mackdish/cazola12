-- Skyscraper ad style: two new ad sizes, a sidebar placement, and TradeMall
-- house ads in both sizes. Idempotent.
--
-- * 160x600 (wide skyscraper) and 300x600 (half-page) become ad formats, for
--   advertisers' creatives and publishers' zones.
-- * New placement "sidebar_skyscraper": a tall ad at the end of the page's
--   sidebar that stays in view while scrolling (desktop, 1024px and wider).
-- * House ads ("Advertise your business" / "Earn from your website") in both
--   sizes, so skyscraper zones are never empty.
--
-- The new enum values are only added here, not used, so this runs safely in a
-- single transaction.

ALTER TYPE public.ad_format ADD VALUE IF NOT EXISTS '160x600';
ALTER TYPE public.ad_format ADD VALUE IF NOT EXISTS '300x600';

ALTER TABLE public.website_placements
  DROP CONSTRAINT IF EXISTS website_placements_placement_key_check;

ALTER TABLE public.website_placements
  ADD CONSTRAINT website_placements_placement_key_check
  CHECK (placement_key IN (
    'top_page',
    'article_top',
    'between_paragraphs',
    'sidebar',
    'bottom_article',
    'mobile_sticky',
    'desktop_anchor',
    'sidebar_skyscraper'
  ));

INSERT INTO public.house_ads (name, creative_url, click_url, width, height, alt_text, weight, active)
SELECT v.name, v.creative_url, v.click_url, v.width, v.height, v.alt_text, 1, true
FROM (VALUES
  ('TradeMall: Advertise your business (160x600)', 'https://trademall.co.ke/house-ads/trademall-advertise-160x600.png',
   'https://trademall.co.ke/advertisers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=advertise&utm_content=160x600', 160, 600,
   'Advertise your business here with TradeMall. Reach readers across Kenya.'),
  ('TradeMall: Advertise your business (300x600)', 'https://trademall.co.ke/house-ads/trademall-advertise-300x600.png',
   'https://trademall.co.ke/advertisers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=advertise&utm_content=300x600', 300, 600,
   'Advertise your business here with TradeMall. Reach readers on websites across Kenya.'),
  ('TradeMall: Earn from your website (160x600)', 'https://trademall.co.ke/house-ads/trademall-publish-160x600.png',
   'https://trademall.co.ke/publishers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=publish&utm_content=160x600', 160, 600,
   'Earn money from your website with TradeMall.'),
  ('TradeMall: Earn from your website (300x600)', 'https://trademall.co.ke/house-ads/trademall-publish-300x600.png',
   'https://trademall.co.ke/publishers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=publish&utm_content=300x600', 300, 600,
   'Earn money from your website with TradeMall. Free to join.')
) AS v(name, creative_url, click_url, width, height, alt_text)
WHERE NOT EXISTS (SELECT 1 FROM public.house_ads h WHERE h.creative_url = v.creative_url);
