-- Store unpublished Guest Menu layout drafts separately from live assignments.
-- Access is restricted to the verified Super Admin server API using service_role.
BEGIN;

CREATE TABLE IF NOT EXISTS public.restaurant_guest_design_drafts (
  restaurant_id uuid PRIMARY KEY
    REFERENCES public.restaurants(id) ON DELETE CASCADE,
  layout_id text NOT NULL
    CHECK (layout_id ~ '^[a-z][a-z0-9-]{1,49}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.restaurant_guest_design_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.restaurant_guest_design_drafts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.restaurant_guest_design_drafts TO service_role;

COMMIT;
