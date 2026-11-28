"use client";

import { useEffect, useState, type FormEvent } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faLock, faUser } from "@fortawesome/free-solid-svg-icons";
import { createClient } from "@/lib/supabase-browser";
import { useAppRole } from "@/components/app-role-context";
import { roleLabels } from "@/lib/app-roles";

export default function SettingsClient() {
  const supabase = createClient();
  const role = useAppRole();
  const [email, setEmail] = useState("Loading account…");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [restaurantLatitude, setRestaurantLatitude] = useState("");
  const [restaurantLongitude, setRestaurantLongitude] = useState("");
  const [orderRadius, setOrderRadius] = useState("100");
  const [locationLoading, setLocationLoading] = useState(true);
  const [locationSaving, setLocationSaving] = useState(false);
  const [gettingLocation, setGettingLocation] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  const [locationError, setLocationError] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.auth.getUser().then(({ data, error: userError }) => {
      if (!active) return;
      setEmail(userError ? "Could not load account email" : data.user?.email || "Email unavailable");
    });
    return () => { active = false; };
  }, [supabase]);

  useEffect(() => {
    if (role !== "admin") {
      setLocationLoading(false);
      return;
    }
    let active = true;
    void supabase
      .from("restaurant_settings")
      .select("latitude, longitude, order_radius_m")
      .eq("id", 1)
      .maybeSingle()
      .then(({ data, error: loadError }) => {
        if (!active) return;
        if (loadError) {
          setLocationError(loadError.message);
        } else if (data) {
          setRestaurantLatitude(data.latitude == null ? "" : String(data.latitude));
          setRestaurantLongitude(data.longitude == null ? "" : String(data.longitude));
          setOrderRadius(String(data.order_radius_m ?? 100));
        }
        setLocationLoading(false);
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
    const { error: saveError } = await supabase
      .from("restaurant_settings")
      .update({ latitude, longitude, order_radius_m: radius, updated_at: new Date().toISOString() })
      .eq("id", 1);
    setLocationSaving(false);
    if (saveError) setLocationError(saveError.message);
    else setLocationMessage(latitude === null
      ? "Location restriction removed. Guest QR orders can now be placed without GPS."
      : "Restaurant location saved. Guest QR orders must now be placed within this radius.");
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
        <header className="mb-7">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#68733A]">Restaurant OS</p>
          <h1 className="mt-2 text-2xl font-bold sm:text-3xl">Settings</h1>
          <p className="mt-2 text-sm text-[#514F42]">Manage your sign-in account and password.</p>
        </header>

        <section className="mb-5 rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm sm:p-6">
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

        {role === "admin" && <section className="mb-5 rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm sm:p-6">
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

        <section className="rounded-2xl border border-[#596333]/20 bg-[#FCFAF2] p-5 shadow-sm sm:p-6">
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
