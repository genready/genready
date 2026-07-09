-- White-label PDF branding for Agency plans.
-- brand_name overrides the account name on white-label PDF exports;
-- brand_logo is the URL of an uploaded logo image shown on the cover page.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "brand_name" varchar(120);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "brand_logo" text;
