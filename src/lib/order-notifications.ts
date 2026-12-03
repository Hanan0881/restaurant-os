export function showDesktopOrderNotification(title: string, body: string) {
  if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") return;

  try {
    const notification = new Notification(title, { body, tag: "restaurant-os-new-order" });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch {
    // The in-app toast remains available if the browser blocks system notifications.
  }
}

