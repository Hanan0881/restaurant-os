"use client";

import { useEffect } from "react";

type PopupAnchor = { x: number; y: number };
type PopupMetrics = { width: number; anchor: PopupAnchor };

export default function PopupAnchorTracker() {
  useEffect(() => {
    let latestAnchor: PopupAnchor = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const metrics = new WeakMap<HTMLElement, PopupMetrics>();
    const activeDialogs = new Set<HTMLElement>();

    function placeDialog(dialog: HTMLElement, anchor: PopupAnchor, firstPlacement = false) {
      const rect = dialog.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight = window.visualViewport?.height || window.innerHeight;
      const maxWidth = Math.max(1, viewportWidth - 24);
      const width = firstPlacement ? Math.min(rect.width, maxWidth) : Math.min(metrics.get(dialog)?.width ?? rect.width, maxWidth);
      const height = Math.min(rect.height, Math.max(1, viewportHeight - 24));
      const minX = Math.min(viewportWidth / 2, width / 2 + 12);
      const maxX = Math.max(minX, viewportWidth - width / 2 - 12);
      const minY = Math.min(viewportHeight / 2, height / 2 + 12);
      const maxY = Math.max(minY, viewportHeight - height / 2 - 12);
      const x = Math.min(maxX, Math.max(minX, anchor.x));
      const y = Math.min(maxY, Math.max(minY, anchor.y));

      if (firstPlacement) metrics.set(dialog, { width: rect.width, anchor });
      dialog.style.position = "fixed";
      dialog.style.left = `${x}px`;
      dialog.style.top = `${y}px`;
      dialog.style.width = `${width}px`;
      dialog.style.maxWidth = "calc(100vw - 24px)";
      dialog.style.maxHeight = "calc(100dvh - 24px)";
      dialog.style.overflowY = "auto";
      dialog.style.overscrollBehavior = "contain";
      dialog.style.transform = "translate(-50%, -50%)";
      dialog.style.boxSizing = "border-box";
      dialog.dataset.popupAnchorPositioned = "true";
      activeDialogs.add(dialog);
    }

    function capturePointer(event: PointerEvent) {
      latestAnchor = { x: event.clientX, y: event.clientY };
    }

    function captureKeyboard(event: KeyboardEvent) {
      if (event.key !== "Enter" && event.key !== " ") return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const rect = target.getBoundingClientRect();
      latestAnchor = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }

    function placeNewDialogs(root: ParentNode) {
      if (root instanceof HTMLElement && root.matches('[role="dialog"]')) {
        if (!root.dataset.popupAnchorPositioned) placeDialog(root, latestAnchor, true);
      }
      root.querySelectorAll<HTMLElement>('[role="dialog"]:not([data-popup-anchor-positioned="true"])').forEach((dialog) => {
        placeDialog(dialog, latestAnchor, true);
      });
    }

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement) placeNewDialogs(node);
        });
        const dialog = mutation.target instanceof HTMLElement
          ? mutation.target.closest<HTMLElement>('[role="dialog"][data-popup-anchor-positioned="true"]')
          : null;
        if (dialog) placeDialog(dialog, metrics.get(dialog)?.anchor ?? latestAnchor);
      }
    });

    document.addEventListener("pointerdown", capturePointer, true);
    document.addEventListener("keydown", captureKeyboard, true);
    observer.observe(document.body, { childList: true, subtree: true });
    placeNewDialogs(document.body);

    function repositionDialogs() {
      for (const dialog of activeDialogs) {
        if (!dialog.isConnected) {
          activeDialogs.delete(dialog);
          continue;
        }
        placeDialog(dialog, metrics.get(dialog)?.anchor ?? latestAnchor);
      }
    }
    window.addEventListener("resize", repositionDialogs);
    window.visualViewport?.addEventListener("resize", repositionDialogs);

    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", capturePointer, true);
      document.removeEventListener("keydown", captureKeyboard, true);
      window.removeEventListener("resize", repositionDialogs);
      window.visualViewport?.removeEventListener("resize", repositionDialogs);
    };
  }, []);

  return null;
}
