-- Let signed-in restaurant users upload images to the existing public menu bucket.
-- This policy only grants INSERT for this bucket; public image reads stay unchanged.

DROP POLICY IF EXISTS "Authenticated users can upload menu item photos"
  ON storage.objects;

CREATE POLICY "Authenticated users can upload menu item photos"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'product-images');
