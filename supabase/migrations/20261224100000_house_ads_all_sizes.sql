-- House ads for the two remaining ad sizes, so TradeMall's own adverts fill
-- every zone format: 300x250, 336x280, 728x90, 320x50 (already seeded),
-- plus 320x100 (large mobile banner) and 970x250 (billboard) here.
-- Responsive zones already use 300x250. Idempotent; never billed.

INSERT INTO public.house_ads (name, creative_url, click_url, width, height, alt_text, weight, active)
SELECT v.name, v.creative_url, v.click_url, v.width, v.height, v.alt_text, 1, true
FROM (VALUES
  ('TradeMall: Advertise your business (320x100)', 'https://trademall.co.ke/house-ads/trademall-advertise-320x100.png',
   'https://trademall.co.ke/advertisers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=advertise&utm_content=320x100', 320, 100,
   'Advertise your business with TradeMall. Reach readers on websites across Kenya.'),
  ('TradeMall: Advertise your business (970x250)', 'https://trademall.co.ke/house-ads/trademall-advertise-970x250.png',
   'https://trademall.co.ke/advertisers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=advertise&utm_content=970x250', 970, 250,
   'Advertise your business here with TradeMall. Reach readers on websites across Kenya.'),
  ('TradeMall: Earn from your website (320x100)', 'https://trademall.co.ke/house-ads/trademall-publish-320x100.png',
   'https://trademall.co.ke/publishers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=publish&utm_content=320x100', 320, 100,
   'Earn money from your website with TradeMall. Free to join.'),
  ('TradeMall: Earn from your website (970x250)', 'https://trademall.co.ke/house-ads/trademall-publish-970x250.png',
   'https://trademall.co.ke/publishers?utm_source=trademall_network&utm_medium=house_ad&utm_campaign=publish&utm_content=970x250', 970, 250,
   'Earn money from your website with TradeMall. Free to join.')
) AS v(name, creative_url, click_url, width, height, alt_text)
WHERE NOT EXISTS (SELECT 1 FROM public.house_ads h WHERE h.creative_url = v.creative_url);

