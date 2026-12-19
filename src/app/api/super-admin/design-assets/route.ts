import { authorizeSuperAdminApi, designManagementError, isResponse } from "@/lib/super-admin-design-server";

const RESTAURANT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Keep one image request below common serverless request-body limits. The
// image is copied into both storage locations after it reaches this endpoint.
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const mimeExtensions: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const ORIGINAL_BUCKET = "guest-design-originals";
const DISPLAY_BUCKET = "product-images";

function detectImageMime(bytes: Uint8Array): keyof typeof mimeExtensions | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

async function validateRestaurant(auth: Exclude<Awaited<ReturnType<typeof authorizeSuperAdminApi>>, Response>, restaurantId: unknown) {
  if (typeof restaurantId !== "string" || !RESTAURANT_ID_PATTERN.test(restaurantId)) return { error: designManagementError("Choose a valid restaurant.", 400) };
  const { data: restaurant, error } = await auth.service.from("restaurants")
    .select("id").eq("id", restaurantId).eq("is_active", true).maybeSingle();
  if (error) return { error: designManagementError("Could not validate the selected restaurant.", 500) };
  if (!restaurant) return { error: designManagementError("The selected restaurant is unavailable.", 404) };
  return { restaurantId };
}

export async function POST(request: Request) {
  const auth = await authorizeSuperAdminApi(request);
  if (isResponse(auth)) return auth;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_FILE_BYTES + 64 * 1024) return designManagementError("The image upload must be smaller than 4 MB.", 413);

  let uploadedOriginalPath: string | null = null;
  let uploadedDisplayPath: string | null = null;
  try {
    const form = await request.formData();
    const restaurantId = form.get("restaurantId");
    const original = form.get("original");
    const submittedDisplay = form.get("display");
    const display = submittedDisplay instanceof File ? submittedDisplay : original;
    const displayMode = form.get("displayMode");
    const validation = await validateRestaurant(auth, restaurantId);
    if (validation.error) return validation.error;
    if (!(original instanceof File) || !(display instanceof File) || submittedDisplay !== null && !(submittedDisplay instanceof File) || !["photo", "cutout"].includes(String(displayMode))) return designManagementError("Upload the original image and choose its public photo or cutout presentation.", 400);
    if (original.size < 1 || original.size > MAX_FILE_BYTES || display.size < 1 || display.size > MAX_FILE_BYTES) return designManagementError("Each image must be smaller than 8 MB.", 413);
    const originalBytes = await original.arrayBuffer();
    const displayBytes = display === original ? originalBytes : await display.arrayBuffer();
    const originalMime = detectImageMime(new Uint8Array(originalBytes));
    const displayMime = detectImageMime(new Uint8Array(displayBytes));
    if (!originalMime || !displayMime) return designManagementError("This file is not a supported PNG, JPEG, or WebP image. Choose an image saved in one of those formats.", 415);
    if (displayMode === "cutout" && !["image/png", "image/webp"].includes(displayMime)) return designManagementError("Cutouts must be transparent PNG or WebP images.", 415);

    // Independent random names and separate buckets prevent deriving the private
    // original object path from the public cutout URL.
    const originalPath = `${ORIGINAL_BUCKET}/${validation.restaurantId}/${crypto.randomUUID()}.${mimeExtensions[originalMime]}`;
    const displayPath = `${validation.restaurantId}/guest-design/${crypto.randomUUID()}.${mimeExtensions[displayMime]}`;
    const originals = auth.service.storage.from(ORIGINAL_BUCKET);
    const publicImages = auth.service.storage.from(DISPLAY_BUCKET);
    const originalObjectPath = `${validation.restaurantId}/${originalPath.split("/").at(-1)}`;
    const { error: originalError } = await originals.upload(originalObjectPath, originalBytes, {
      contentType: originalMime, cacheControl: "3600", upsert: false,
    });
    if (originalError) return designManagementError("Could not store the private original design image. Confirm the private Guest Menu originals bucket is configured.", 503);
    uploadedOriginalPath = originalObjectPath;
    const { error: displayError } = await publicImages.upload(displayPath, displayBytes, { contentType: displayMime, cacheControl: "31536000", upsert: false });
    if (displayError) {
      await originals.remove([uploadedOriginalPath]);
      uploadedOriginalPath = null;
      return designManagementError("Could not store the public Guest Menu image.", 500);
    }
    uploadedDisplayPath = displayPath;
    const displayUrl = publicImages.getPublicUrl(displayPath).data.publicUrl;
    uploadedOriginalPath = null;
    uploadedDisplayPath = null;
    return Response.json({ originalPath, displayPath, displayUrl }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    const cleanup = [];
    if (uploadedOriginalPath) cleanup.push(auth.service.storage.from(ORIGINAL_BUCKET).remove([uploadedOriginalPath]));
    if (uploadedDisplayPath) cleanup.push(auth.service.storage.from(DISPLAY_BUCKET).remove([uploadedDisplayPath]));
    await Promise.all(cleanup);
    return designManagementError("Could not upload the Guest Menu design images.", 500);
  }
}

export async function GET(request: Request) {
  const auth = await authorizeSuperAdminApi(request);
  if (isResponse(auth)) return auth;
  const url = new URL(request.url);
  const validation = await validateRestaurant(auth, url.searchParams.get("restaurantId"));
  if (validation.error) return validation.error;
  const objectPath = url.searchParams.get("path") || "";
  const prefix = `${ORIGINAL_BUCKET}/${validation.restaurantId}/`;
  const filename = objectPath.slice(prefix.length);
  if (!objectPath.startsWith(prefix) || !UUID_PATTERN.test(filename.replace(/\.(png|jpg|webp)$/i, "")) || !/\.(png|jpg|webp)$/i.test(filename)) {
    return designManagementError("The original image does not belong to the selected restaurant.", 404);
  }
  const { data, error } = await auth.service.storage.from(ORIGINAL_BUCKET).createSignedUrl(`${validation.restaurantId}/${filename}`, 300);
  if (error || !data?.signedUrl) return designManagementError("Could not read the selected restaurant’s private original image.", 404);
  return Response.json({ url: data.signedUrl }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}

export async function DELETE(request: Request) {
  const auth = await authorizeSuperAdminApi(request);
  if (isResponse(auth)) return auth;
  let body: unknown;
  try { body = await request.json(); } catch { return designManagementError("Invalid asset deletion request.", 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return designManagementError("Invalid asset deletion request.", 400);
  const { restaurantId, originalPath, displayPath, cutoutPath } = body as Record<string, unknown>;
  const validation = await validateRestaurant(auth, restaurantId);
  if (validation.error) return validation.error;
  const id = validation.restaurantId;
  const originalPrefix = `${ORIGINAL_BUCKET}/${id}/`;
  const originalName = typeof originalPath === "string" && originalPath.startsWith(originalPrefix) ? originalPath.slice(originalPrefix.length) : "";
  const validOriginal = UUID_PATTERN.test(originalName.replace(/\.(png|jpg|webp)$/i, "")) && /\.(png|jpg|webp)$/i.test(originalName);
  const requestedDisplayPath = typeof displayPath === "string" ? displayPath : cutoutPath;
  const displayPrefix = `${id}/guest-design/`;
  const displayName = typeof requestedDisplayPath === "string" && requestedDisplayPath.startsWith(displayPrefix) ? requestedDisplayPath.slice(displayPrefix.length) : "";
  const validDisplay = UUID_PATTERN.test(displayName.replace(/\.(png|jpg|webp)$/i, "")) && /\.(png|jpg|webp)$/i.test(displayName);
  if (!validOriginal && !validDisplay) return designManagementError("The asset does not belong to the selected restaurant.", 404);

  const [{ data: published, error: publishedError }, { data: draft, error: draftError }] = await Promise.all([
    auth.service.from("restaurant_guest_themes").select("design_config").eq("restaurant_id", id).maybeSingle(),
    auth.service.from("restaurant_guest_design_drafts").select("design_config").eq("restaurant_id", id).maybeSingle(),
  ]);
  if (publishedError || draftError) return designManagementError("Could not verify whether the selected restaurant still uses this asset.", 503);
  const displayUrl = validDisplay ? auth.service.storage.from(DISPLAY_BUCKET).getPublicUrl(requestedDisplayPath as string).data.publicUrl : null;
  const isReferenced = [published?.design_config, draft?.design_config].some((config) => {
    if (!config || typeof config !== "object") return false;
    const design = config as {
      brand?: { originalPath?: unknown; displayPath?: unknown; logoUrl?: unknown; headerBackground?: { originalPath?: unknown; displayPath?: unknown; imageUrl?: unknown } };
      floatingFoods?: Array<{ originalPath?: unknown; displayPath?: unknown; cutoutPath?: unknown; url?: unknown }>;
      productOverrides?: Record<string, { originalPath?: unknown; displayPath?: unknown; imageUrl?: unknown }>;
      banners?: Array<{ originalPath?: unknown; displayPath?: unknown; imageUrl?: unknown }>;
      categories?: { all?: { originalPath?: unknown; displayPath?: unknown; imageUrl?: unknown }; mappings?: Array<{ originalPath?: unknown; displayPath?: unknown; imageUrl?: unknown }> };
      layoutOverrides?: Record<string, { categories?: { all?: { originalPath?: unknown; displayPath?: unknown; imageUrl?: unknown }; mappings?: Array<{ originalPath?: unknown; displayPath?: unknown; imageUrl?: unknown }> }; brand?: { headerBackground?: { originalPath?: unknown; displayPath?: unknown; imageUrl?: unknown } }; floatingFoods?: Array<{ originalPath?: unknown; displayPath?: unknown; cutoutPath?: unknown; url?: unknown }>; productOverrides?: Record<string, { originalPath?: unknown; displayPath?: unknown; imageUrl?: unknown }> }>;
    };
    const foods = [
      ...(Array.isArray(design.floatingFoods) ? design.floatingFoods : []),
      ...Object.values(design.layoutOverrides || {}).flatMap((override) => Array.isArray(override?.floatingFoods) ? override.floatingFoods : []),
    ];
    const productImages = [
      ...(design.brand ? [{ ...design.brand, imageUrl: undefined }] : []),
      ...(design.brand?.headerBackground ? [design.brand.headerBackground] : []),
      ...(Array.isArray(design.banners) ? design.banners : []),
      ...(Array.isArray(design.categories?.mappings) ? design.categories.mappings : []),
      ...(design.categories?.all ? [design.categories.all] : []),
      ...Object.values(design.layoutOverrides || {}).flatMap((override) => [
        ...(override?.categories?.all ? [override.categories.all] : []),
        ...(override?.categories?.mappings || []),
      ]),
      ...Object.values(design.productOverrides || {}),
      ...Object.values(design.layoutOverrides || {}).flatMap((override) => override?.brand?.headerBackground ? [override.brand.headerBackground] : []),
      ...Object.values(design.layoutOverrides || {}).flatMap((override) => Object.values(override?.productOverrides || {})),
    ];
    return foods.some((food) =>
      validOriginal && food.originalPath === originalPath || Boolean(validDisplay && (food.displayPath === requestedDisplayPath || food.cutoutPath === requestedDisplayPath || displayUrl && food.url === displayUrl)))
      || productImages.some((image) => validOriginal && image.originalPath === originalPath || Boolean(validDisplay && (image.displayPath === requestedDisplayPath || displayUrl && image.imageUrl === displayUrl)));
  });
  if (isReferenced) return designManagementError("Remove this asset from the saved draft and published design before deleting it.", 409);

  const removals = [];
  if (validOriginal) removals.push(auth.service.storage.from(ORIGINAL_BUCKET).remove([`${id}/${originalName}`]));
  if (validDisplay) removals.push(auth.service.storage.from(DISPLAY_BUCKET).remove([requestedDisplayPath as string]));
  const results = await Promise.all(removals);
  if (results.some((result) => result.error)) return designManagementError("Could not delete one or more design assets.", 500);
  return Response.json({ deleted: true }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}
