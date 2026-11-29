-- Apify as a sourcing pipeline.
-- user_profile_settings.apify_sources: list of actor configs edited on the
-- dashboard's Profile page, e.g.
--   [{"name": "Indeed (Canada)", "actor": "valig~indeed-jobs-scraper",
--     "label": "indeed", "enabled": true, "max_items": 50, "max_charge_usd": 0.10,
--     "input": {"title": "{keywords}", "location": "{location}", "country": "ca",
--               "datePosted": "3", "limit": 50}}]
-- {keywords} / {location} are filled from each search_queries entry.
ALTER TABLE user_profile_settings
  ADD COLUMN IF NOT EXISTS apify_sources jsonb NOT NULL DEFAULT '[]'::jsonb;

-- jobs.source gains 'apify' for actors that are not Indeed/LinkedIn/Glassdoor
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_source_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_source_check CHECK (source IN
  ('jobspy','ats_api','crawl4ai','jobbank','manual',
   'indeed','linkedin','glassdoor','greenhouse','lever','ashby','apify'));
