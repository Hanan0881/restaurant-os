export const ORDER_NOTIFICATION_SOUND_KEY = "restaurant-order-notification-sound";
export const KITCHEN_VOICE_ANNOUNCEMENTS_KEY = "restaurant-kitchen-voice-announcements";
export const TABLES_REQUEST_SOUND_KEY = "restaurant-tables-request-sound";
export const NOTIFICATION_SOUND_CHANGE_EVENT = "restaurant:notification-sound-changed";

export function notifyNotificationSoundChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(NOTIFICATION_SOUND_CHANGE_EVENT));
}

declare global {
  interface Window {
    __restaurantNotificationPreferencesInitialized?: boolean;
  }
}

/** Keep preferences during client-side navigation, but require a fresh opt-in after reload. */
export function initializeNotificationPreferencesForDocument() {
  if (typeof window === "undefined" || window.__restaurantNotificationPreferencesInitialized) return;
  window.__restaurantNotificationPreferencesInitialized = true;
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (navigation?.type !== "reload") return;

  try {
    window.sessionStorage.removeItem(ORDER_NOTIFICATION_SOUND_KEY);
    window.sessionStorage.removeItem(KITCHEN_VOICE_ANNOUNCEMENTS_KEY);
    window.localStorage.removeItem(TABLES_REQUEST_SOUND_KEY);
  } catch {
    // Storage may be disabled; the controls still initialize off by default.
  }
}
