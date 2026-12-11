"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faLock, faUser } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "@/lib/supabase-browser";
import { useAppRole } from "@/components/app-role-context";
import PageHeading from "@/components/page-heading";
import { roleLabels } from "@/lib/app-roles";
import { useRestaurantBranding } from "@/components/restaurant-branding-context";
import RestaurantThemeStudio from "@/components/restaurant-theme-studio";

export default function SettingsClient() {
  const supabase = useMemo(() => createClient(), []);
  const role = useAppRole();
  const { refreshBranding } = useRestaurantBranding();
  const [email, setEmail] = useState("Loading account…");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [restaurantLatitude, setRestaurantLatitude] = useState("");
  const [restaurantLongitude, setRestaurantLongitude] = useState("");
  const [orderRadius, setOrderRadius] = useState("100");
  const [locationLoading, setLocationLoading] = useState(role === "admin");
  const [locationSaving, setLocationSaving] = useState(false);
  const [gettingLocation, setGettingLocation] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  const [locationError, setLocationError] = useState("");
  const [restaurantName, setRestaurantName] = useState("Restaurant");
  const [receiptLogoUrl, setReceiptLogoUrl] = useState("");
  const [receiptAddress, setReceiptAddress] = useState("");
  const [receiptPhone, setReceiptPhone] = useState("");
  const [receiptFooter, setReceiptFooter] = useState("Thank you for your visit!");
  const [receiptLoading, setReceiptLoading] = useState(role === "admin");
  const [receiptSaving, setReceiptSaving] = useState(false);
  const [receiptLogoUploading, setReceiptLogoUploading] = useState(false);
  const [receiptMessage, setReceiptMessage] = useState("");
  const [receiptError, setReceiptError] = useState("");
  const [headingImageUrl, setHeadingImageUrl] = useState("");
  const [headingImageOpacity, setHeadingImageOpacity] = useState("18");
  const [brandingSaving, setBrandingSaving] = useState(false);
  const [headingImageUploading, setHeadingImageUploading] = useState(false);
  const [brandingMessage, setBrandingMessage] = useState("");
  const [brandingError, setBrandingError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.auth.getUser().then(({ data, error: userError }) => {
      if (!active) return;
      setEmail(userError ? "Could not load account email" : data.user?.email || "Email unavailable");
    });
    return () => { active = false; };
  }, [supabase]);

  useEffect(() => {
    if (role !== "admin") return;
    let active = true;
    void supabase
      .from("restaurant_settings")
      .select("latitude, longitude, order_radius_m, restaurant_name, receipt_logo_url, receipt_address, receipt_phone, receipt_footer, heading_background_image_url, heading_background_opacity")
      .maybeSingle()
      .then(({ data, error: loadError }) => {
        if (!active) return;
        if (loadError) {
          setLocationError(loadError.message);
          setReceiptError(loadError.message);
        } else if (data) {
          setRestaurantLatitude(data.latitude == null ? "" : String(data.latitude));
          setRestaurantLongitude(data.longitude == null ? "" : String(data.longitude));
          setOrderRadius(String(data.order_radius_m ?? 100));
          setRestaurantName(data.restaurant_name || "Restaurant");
          setHeadingImageUrl(data.heading_background_image_url || "");
          setHeadingImageOpacity(String(data.heading_background_opacity ?? 18));
          setReceiptLogoUrl(data.receipt_logo_url || "");
          setReceiptAddress(data.receipt_address || "");
          setReceiptPhone(data.receipt_phone || "");
          setReceiptFooter(data.receipt_footer || "Thank you for your visit!");
        }
        setLocationLoading(false);
        setReceiptLoading(false);
      });
    return () => { active = false; };
  }, [role, supabase]);

  function useCurrentRestaurantLocation() {
    setLocationError("");
    setLocationMessage("");
    if (!navigator.geolocation) {
      setLocationError("This browser cannot access GPS location. Enter the coordinates manually.");
      return;
    }
    setGettingLocation(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setRestaurantLatitude(coords.latitude.toFixed(6));
        setRestaurantLongitude(coords.longitude.toFixed(6));
        setGettingLocation(false);
        setLocationMessage("Restaurant coordinates captured. Save them below.");
      },
      (geoError) => {
        setGettingLocation(false);
        setLocationError(geoError.code === geoError.PERMISSION_DENIED
          ? "Location permission was denied. Allow location access in your browser, or enter coordinates manually."
          : "Could not get your location. Try again near the restaurant or enter coordinates manually.");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }

  async function saveRestaurantLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocationError("");
    setLocationMessage("");
    const hasLatitude = restaurantLatitude.trim() !== "";
    const hasLongitude = restaurantLongitude.trim() !== "";
    const latitude = hasLatitude ? Number(restaurantLatitude) : null;
    const longitude = hasLongitude ? Number(restaurantLongitude) : null;
    const radius = Number(orderRadius);
    if (hasLatitude !== hasLongitude || (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) || (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180))) {
      setLocationError("Enter a valid latitude and longitude, or use the current-location button at the restaurant.");
      return;
    }
    if (!Number.isInteger(radius) || radius < 20 || radius > 1000) {
      setLocationError("The order radius must be between 20 and 1,000 metres.");
      return;
    }
    setLocationSaving(true);
    const { data: restaurantId, error: restaurantError } = await supabase.rpc("current_restaurant_id");
    if (restaurantError || !restaurantId) {
      setLocationSaving(false);
      setLocationError("Could not verify this restaurant before saving its location. Refresh and try again.");
      return;
    }
    const { data: savedSettings, error: saveError } = await supabase
      .from("restaurant_settings")
      .update({ latitude, longitude, order_radius_m: radius, updated_at: new Date().toISOString() })
      .eq("restaurant_id", restaurantId)
      .select("restaurant_id")
      .maybeSingle();
    setLocationSaving(false);
    if (saveError) setLocationError(saveError.message);
    else if (!savedSettings) setLocationError("No settings record was found for this restaurant.");
    else setLocationMessage(latitude === null
      ? "Location restriction removed. Guest QR orders can now be placed without GPS."
      : "Restaurant location saved. Guest QR orders must now be placed within this radius.");
  }

  async function uploadRestaurantLogo(file?: File) {
    if (!file) return;
    setBrandingError("");
    setBrandingMessage("");
    if (!file.type.startsWith("image/")) {
      setBrandingError("Choose an image file for the restaurant logo.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setBrandingError("The logo image must be 5 MB or smaller.");
      return;
    }
    setReceiptLogoUploading(true);
    const { data: restaurantId, error: restaurantError } = await supabase.rpc("current_restaurant_id");
    if (restaurantError || !restaurantId) {
      setReceiptLogoUploading(false);
      setBrandingError("Could not verify this restaurant before uploading its logo. Refresh and try again.");
      return;
    }
    const extension = file.name.split(".").pop()?.replace(/[^a-zA-Z0-9]/g, "") || "png";
    const path = `${restaurantId}/receipt-logos/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
    const { data, error: uploadError } = await supabase.storage.from("product-images").upload(path, file, {
      cacheControl: "3600",
      upsert: false,
      contentType: file.type,
    });
    setReceiptLogoUploading(false);
    if (uploadError) {
      setBrandingError(uploadError.message);
      return;
    }
    const publicUrl = supabase.storage.from("product-images").getPublicUrl(data.path).data.publicUrl;
    setReceiptLogoUrl(publicUrl);
    // Apply the logo immediately so the sidebar updates as soon as the upload completes.
    const { data: savedSettings, error: saveError } = await supabase
      .from("restaurant_settings")
      .update({ receipt_logo_url: publicUrl, updated_at: new Date().toISOString() })
      .eq("restaurant_id", restaurantId)
      .select("restaurant_id")
      .maybeSingle();
    if (saveError) {
      setBrandingError(`Logo uploaded, but it could not be saved to restaurant settings: ${saveError.message}`);
      return;
    }
    if (!savedSettings) {
      setBrandingError("Logo uploaded, but no settings record was found for this restaurant.");
      return;
    }
    await refreshBranding();
    setBrandingMessage("Restaurant logo saved and applied to the sidebar.");
  }

  async function uploadHeadingImage(file?: File) {
    if (!file) return;
    setBrandingError("");
    setBrandingMessage("");
    if (!file.type.startsWith("image/")) {
      setBrandingError("Choose an image file for the page heading.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setBrandingError("The heading image must be 5 MB or smaller.");
      return;
    }
    setHeadingImageUploading(true);
    const { data: restaurantId, error: restaurantError } = await supabase.rpc("current_restaurant_id");
    if (restaurantError || !restaurantId) {
      setHeadingImageUploading(false);
      setBrandingError("Could not verify this restaurant before uploading its heading image. Refresh and try again.");
      return;
    }
    const extension = file.name.split(".").pop()?.replace(/[^a-zA-Z0-9]/g, "") || "jpg";
    const path = `${restaurantId}/heading-backgrounds/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
    const { data, error: uploadError } = await supabase.storage.from("product-images").upload(path, file, {
      cacheControl: "3600",
      upsert: false,
      contentType: file.type,
    });
    setHeadingImageUploading(false);
    if (uploadError) {
      setBrandingError(uploadError.message);
      return;
    }
    setHeadingImageUrl(supabase.storage.from("product-images").getPublicUrl(data.path).data.publicUrl);
    setBrandingMessage("Heading image uploaded. Save website branding to apply it.");
  }

  async function saveWebsiteBranding(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBrandingError("");
    setBrandingMessage("");
    const trimmedName = restaurantName.trim();
    const opacity = Number(headingImageOpacity);
    if (!trimmedName) {
      setBrandingError("Enter your restaurant name.");
      return;
    }
    if (!Number.isInteger(opacity) || opacity < 0 || opacity > 50) {
      setBrandingError("Image opacity must be between 0% and 50%.");
      return;
    }
    setBrandingSaving(true);
    const { data: restaurantId, error: restaurantError } = await supabase.rpc("current_restaurant_id");
    if (restaurantError || !restaurantId) {
      setBrandingSaving(false);
      setBrandingError("Could not verify this restaurant before saving branding. Refresh and try again.");
      return;
    }
    const { data: savedSettings, error: saveError } = await supabase
      .from("restaurant_settings")
      .update({
        restaurant_name: trimmedName,
        receipt_logo_url: receiptLogoUrl.trim() || null,
        heading_background_image_url: headingImageUrl.trim() || null,
        heading_background_opacity: opacity,
        updated_at: new Date().toISOString(),
      })
      .eq("restaurant_id", restaurantId)
      .select("restaurant_id")
      .maybeSingle();
    setBrandingSaving(false);
    if (saveError) {
      setBrandingError(saveError.message);
      return;
    }
    if (!savedSettings) {
      setBrandingError("No settings record was found for this restaurant.");
      return;
    }
    await refreshBranding();
    setBrandingMessage("Restaurant name, logo, and heading appearance saved across the app.");
  }

  async function saveReceiptSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setReceiptError("");
    setReceiptMessage("");
    setReceiptSaving(true);
    const { data: restaurantId, error: restaurantError } = await supabase.rpc("current_restaurant_id");
    if (restaurantError || !restaurantId) {
      setReceiptSaving(false);
      setReceiptError("Could not verify this restaurant before saving receipt settings. Refresh and try again.");
      return;
    }
    const { data: savedSettings, error: saveError } = await supabase
      .from("restaurant_settings")
      .update({
        receipt_logo_url: receiptLogoUrl.trim() || null,
        receipt_address: receiptAddress.trim() || null,
        receipt_phone: receiptPhone.trim() || null,
        receipt_footer: receiptFooter.trim() || "Thank you for your visit!",
        updated_at: new Date().toISOString(),
      })
      .eq("restaurant_id", restaurantId)
      .select("restaurant_id")
      .maybeSingle();
    setReceiptSaving(false);
    if (saveError) setReceiptError(saveError.message);
    else if (!savedSettings) setReceiptError("No settings record was found for this restaurant.");
    else setReceiptMessage("Receipt settings saved. They will appear on the next printed receipt.");
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (password.length < 8) {
      setError("Choose a password with at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setSaving(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    setPassword("");
    setConfirmPassword("");
    setMessage("Your password has been changed.");
  }

  return (
    <main className="min-h-screen px-4 py-6 text-[#28291F] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-4xl">
        <PageHeading title="Settings" subtitle="Manage restaurant branding, order location, receipts, and your sign-in password." />

        {role === "admin" && <RestaurantThemeStudio />}

        <section className="mb-5 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-panel-surface)] p-5 shadow-sm sm:p-6">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#68733A]/15 text-[#414923]"><FontAwesomeIcon icon={faUser} /></span>
            <div>
              <h2 className="font-semibold">Account</h2>
              <p className="text-sm text-[#514F42]">Your current sign-in details</p>
            </div>
          </div>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl bg-[#F7F3E8] p-4">
              <dt className="text-xs font-medium uppercase tracking-wide text-[#6A695A]">Email</dt>
              <dd className="mt-1 break-all text-sm font-semibold">{email}</dd>
            </div>
            <div className="rounded-xl bg-[#F7F3E8] p-4">
              <dt className="text-xs font-medium uppercase tracking-wide text-[#6A695A]">Access role</dt>
              <dd className="mt-1 text-sm font-semibold">{role === "admin" ? "Restaurant Owner · Administrator" : role ? roleLabels[role] : "Loading…"}</dd>
            </div>
          </dl>
        </section>

        {role === "admin" && <section className="mb-5 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-panel-surface)] p-5 shadow-sm sm:p-6">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#68733A]/15 text-[#414923]"><FontAwesomeIcon icon={faUser} /></span>
            <div><h2 className="font-semibold">Website branding</h2><p className="text-sm text-[#514F42]">Set the restaurant name shown across the website and style the page headings.</p></div>
          </div>
          {brandingError && <p role="alert" className="mt-5 rounded-xl border border-red-700/20 bg-red-100 p-3 text-sm text-red-900">{brandingError}</p>}
          {brandingMessage && <p role="status" className="mt-5 rounded-xl border border-green-700/20 bg-green-100 p-3 text-sm text-green-900">{brandingMessage}</p>}
          {receiptLoading ? <p className="mt-5 text-sm text-[#514F42]">Loading website branding…</p> : <form onSubmit={saveWebsiteBranding} className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-[#514F42] sm:col-span-2">Restaurant name
              <input required maxLength={100} value={restaurantName} onChange={(event) => setRestaurantName(event.target.value)} placeholder="Your restaurant name" className="mt-2 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
            </label>
            <div className="sm:col-span-2">
              <p className="text-sm font-medium text-[#514F42]">Restaurant logo</p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {receiptLogoUrl && <img src={receiptLogoUrl} alt="Restaurant logo preview" className="h-16 w-16 rounded-xl border border-[#596333]/20 bg-white object-contain p-1" />}
                <label className="cursor-pointer rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-sm font-semibold text-[#414923] transition hover:bg-[#F7F3E8]">
                  {receiptLogoUploading ? "Uploading logo…" : "Upload restaurant logo"}
                  <input type="file" accept="image/*" disabled={receiptLogoUploading} onChange={(event) => { void uploadRestaurantLogo(event.target.files?.[0]); event.currentTarget.value = ""; }} className="sr-only" />
                </label>
                {receiptLogoUrl && <button type="button" onClick={() => setReceiptLogoUrl("")} className="text-sm font-semibold text-red-800">Remove logo</button>}
              </div>
              <input value={receiptLogoUrl} onChange={(event) => setReceiptLogoUrl(event.target.value)} placeholder="Or paste a public logo image URL" className="mt-3 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-sm text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
              <p className="mt-1 text-xs text-[#6A695A]">Uploaded logos are saved and applied to the sidebar immediately. If you paste a URL or remove the logo, select Save website branding. Upload up to 5 MB or use a public image URL.</p>
            </div>
            <div className="sm:col-span-2">
              <p className="text-sm font-medium text-[#514F42]">Page heading background image</p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {headingImageUrl && <img src={headingImageUrl} alt="Page heading background preview" className="h-16 w-28 rounded-xl border border-[#596333]/20 object-cover" />}
                <label className="cursor-pointer rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-sm font-semibold text-[#414923] transition hover:bg-[#F7F3E8]">
                  {headingImageUploading ? "Uploading image…" : "Choose heading image"}
                  <input type="file" accept="image/*" disabled={headingImageUploading} onChange={(event) => { void uploadHeadingImage(event.target.files?.[0]); event.currentTarget.value = ""; }} className="sr-only" />
                </label>
                {headingImageUrl && <button type="button" onClick={() => setHeadingImageUrl("")} className="text-sm font-semibold text-red-800">Remove image</button>}
              </div>
              <input value={headingImageUrl} onChange={(event) => setHeadingImageUrl(event.target.value)} placeholder="Or paste a public image URL" className="mt-3 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-sm text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
              <p className="mt-1 text-xs text-[#6A695A]">This image appears only behind page headings, with a soft pink tint. Upload up to 5 MB or paste a public image URL.</p>
            </div>
            <label className="text-sm font-medium text-[#514F42] sm:col-span-2" htmlFor="heading-image-opacity">Image opacity · {headingImageOpacity}%
              <input id="heading-image-opacity" type="range" min="0" max="50" step="1" value={headingImageOpacity} onChange={(event) => setHeadingImageOpacity(event.target.value)} className="mt-3 block w-full accent-[#9f1d48] sm:max-w-md" />
              <span className="mt-1 block text-xs font-normal text-[#6A695A]">Adjust how visible the image is under the pink tint.</span>
            </label>
            <div className="sm:col-span-2"><button disabled={brandingSaving || headingImageUploading || receiptLogoUploading} className="rounded-xl bg-[#596333] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#414923] disabled:cursor-wait disabled:opacity-60">{brandingSaving ? "Saving website branding…" : "Save website branding"}</button></div>
          </form>}
        </section>}

        {role === "admin" && <section className="mb-5 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-panel-surface)] p-5 shadow-sm sm:p-6">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#68733A]/15 text-[#414923]"><FontAwesomeIcon icon={faUser} /></span>
            <div>
              <h2 className="font-semibold">Guest QR order location</h2>
              <p className="text-sm text-[#514F42]">Set the restaurant’s GPS point and the area where guest orders are accepted.</p>
            </div>
          </div>
          {locationError && <p role="alert" className="mt-5 rounded-xl border border-red-700/20 bg-red-100 p-3 text-sm text-red-900">{locationError}</p>}
          {locationMessage && <p role="status" className="mt-5 rounded-xl border border-green-700/20 bg-green-100 p-3 text-sm text-green-900">{locationMessage}</p>}
          {locationLoading ? <p className="mt-5 text-sm text-[#514F42]">Loading restaurant location…</p> : <form onSubmit={saveRestaurantLocation} className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2 rounded-xl bg-[#F7F3E8] p-4 text-sm text-[#514F42]">
              At the restaurant, press <strong>Use this device’s location</strong> and allow the browser’s location prompt. Or enter latitude and longitude from a map. Guest phones only share their location when they press Place Order.
            </div>
            <div className="sm:col-span-2">
              <button type="button" disabled={gettingLocation} onClick={useCurrentRestaurantLocation} className="rounded-xl border border-[#596333]/30 bg-white px-4 py-2.5 text-sm font-semibold text-[#414923] transition hover:bg-[#F7F3E8] disabled:opacity-60">
                {gettingLocation ? "Getting location…" : "Use this device’s location"}
              </button>
            </div>
            <label className="text-sm font-medium text-[#514F42]">Latitude
              <input type="number" min="-90" max="90" step="any" value={restaurantLatitude} onChange={(event) => setRestaurantLatitude(event.target.value)} placeholder="e.g. 24.8607 · leave both blank to remove" className="mt-2 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
            </label>
            <label className="text-sm font-medium text-[#514F42]">Longitude
              <input type="number" min="-180" max="180" step="any" value={restaurantLongitude} onChange={(event) => setRestaurantLongitude(event.target.value)} placeholder="e.g. 67.0011 · leave both blank to remove" className="mt-2 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
            </label>
            <label className="text-sm font-medium text-[#514F42] sm:col-span-2">Allowed distance from the restaurant (metres)
              <input required type="number" min="20" max="1000" step="1" value={orderRadius} onChange={(event) => setOrderRadius(event.target.value)} className="mt-2 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15 sm:max-w-xs" />
              <span className="mt-1 block text-xs font-normal text-[#6A695A]">Start with 100 m; GPS can be less precise indoors. Choose 20–1,000 m.</span>
            </label>
            <div className="sm:col-span-2">
              <button disabled={locationSaving} className="rounded-xl bg-[#596333] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#414923] disabled:cursor-wait disabled:opacity-60">
                {locationSaving ? "Saving location…" : restaurantLatitude.trim() === "" && restaurantLongitude.trim() === "" ? "Save & allow orders without GPS" : "Save restaurant location"}
              </button>
            </div>
          </form>}
        </section>}

        {role === "admin" && <section className="mb-5 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-panel-surface)] p-5 shadow-sm sm:p-6">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#68733A]/15 text-[#414923]"><FontAwesomeIcon icon={faUser} /></span>
            <div><h2 className="font-semibold">Receipt appearance</h2><p className="text-sm text-[#514F42]">Customize the logo, contact details, and message on printed receipts.</p></div>
          </div>
          {receiptError && <p role="alert" className="mt-5 rounded-xl border border-red-700/20 bg-red-100 p-3 text-sm text-red-900">{receiptError}</p>}
          {receiptMessage && <p role="status" className="mt-5 rounded-xl border border-green-700/20 bg-green-100 p-3 text-sm text-green-900">{receiptMessage}</p>}
          {receiptLoading ? <p className="mt-5 text-sm text-[#514F42]">Loading receipt settings…</p> : <form onSubmit={saveReceiptSettings} className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-[#514F42]">Receipt phone
              <input maxLength={40} value={receiptPhone} onChange={(event) => setReceiptPhone(event.target.value)} placeholder="Restaurant phone number" className="mt-2 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
            </label>
            <label className="text-sm font-medium text-[#514F42] sm:col-span-2">Receipt address
              <input maxLength={200} value={receiptAddress} onChange={(event) => setReceiptAddress(event.target.value)} placeholder="Restaurant address" className="mt-2 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
            </label>
            <label className="text-sm font-medium text-[#514F42] sm:col-span-2">Footer message
              <textarea maxLength={240} rows={2} value={receiptFooter} onChange={(event) => setReceiptFooter(event.target.value)} placeholder="Thank you for your visit!" className="mt-2 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
            </label>
            <div className="sm:col-span-2">
              <h3 className="text-sm font-semibold text-[#28291F]">Receipt preview</h3>
              <p className="mt-1 text-xs text-[#6A695A]">This sample updates as you edit the receipt details.</p>
              <div className="mt-3 rounded-xl border border-dashed border-[#596333]/30 bg-[#EEE9DA] p-4 sm:p-6">
                <article className="mx-auto max-w-sm bg-white p-5 font-mono text-xs text-neutral-900 shadow-md">
                  <header className="text-center">
                    {receiptLogoUrl && <img src={receiptLogoUrl} alt="Receipt logo preview" className="mx-auto mb-2 h-16 max-w-24 object-contain" />}
                    <h4 className="text-lg font-extrabold">{restaurantName || "Restaurant"}</h4>
                    {receiptAddress && <p className="mt-1 text-neutral-600">{receiptAddress}</p>}
                    {receiptPhone && <p className="text-neutral-600">{receiptPhone}</p>}
                  </header>
                  <hr className="my-3 border-dashed border-neutral-400" />
                  <div className="flex justify-between"><span>Order</span><strong>POS-00001</strong></div>
                  <div className="mt-1 flex justify-between"><span>Date</span><span>Sample receipt</span></div>
                  <hr className="my-3 border-dashed border-neutral-400" />
                  <div className="flex justify-between gap-3 py-1"><span>2 × Sample menu item</span><strong>Rs 800.00</strong></div>
                  <div className="mt-2 flex justify-between border-t border-neutral-300 pt-2"><strong>Total</strong><strong>Rs 800.00</strong></div>
                  <p className="mt-4 whitespace-pre-wrap text-center text-neutral-600">{receiptFooter || "Thank you for your visit!"}</p>
                </article>
              </div>
            </div>
            <div className="sm:col-span-2"><button disabled={receiptSaving || receiptLogoUploading} className="rounded-xl bg-[#596333] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#414923] disabled:cursor-wait disabled:opacity-60">{receiptSaving ? "Saving receipt settings…" : "Save receipt settings"}</button></div>
          </form>}
        </section>}

        <section className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-panel-surface)] p-5 shadow-sm sm:p-6">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#68733A]/15 text-[#414923]"><FontAwesomeIcon icon={faLock} /></span>
            <div>
              <h2 className="font-semibold">Change password</h2>
              <p className="text-sm text-[#514F42]">Use at least 8 characters. You’ll stay signed in after saving.</p>
            </div>
          </div>

          {error && <p role="alert" className="mt-5 rounded-xl border border-red-700/20 bg-red-100 p-3 text-sm text-red-900">{error}</p>}
          {message && <p role="status" className="mt-5 rounded-xl border border-green-700/20 bg-green-100 p-3 text-sm text-green-900">{message}</p>}

          <form onSubmit={changePassword} className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-[#514F42]">
              New password
              <input required minLength={8} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
            </label>
            <label className="text-sm font-medium text-[#514F42]">
              Confirm new password
              <input required minLength={8} type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-[#596333]/30 bg-white px-4 py-3 text-[#28291F] outline-none focus:border-[#68733A] focus:ring-2 focus:ring-[#68733A]/15" />
            </label>
            <div className="sm:col-span-2">
              <button disabled={saving} className="rounded-xl bg-[#596333] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#414923] disabled:cursor-wait disabled:opacity-60">
                {saving ? "Saving password…" : "Save new password"}
              </button>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
