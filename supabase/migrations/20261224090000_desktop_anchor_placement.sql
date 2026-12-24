-- Anchor ads: allow the new "desktop_anchor" placement (a 728x90 banner fixed
-- to the bottom of the screen on computers, with a close button). The existing
-- "mobile_sticky" placement becomes the matching phone anchor. Idempotent.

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
    'desktop_anchor'
  ));

UPDATE public.website_placements SET label = 'Mobile anchor'
WHERE placement_key = 'mobile_sticky' AND label = 'Mobile sticky';
