"use client";

import { useEffect } from "react";

type PopupAnchor = { x: number; y: number };
type PopupMetrics = { baseWidth: number; anchor: PopupAnchor };

export default function PopupAnchorTracker() {
  useEffect(() => {
    let latestAnchor: PopupAnchor = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const metrics = new WeakMap<HTMLElement, PopupMetrics>();
    const resizeObservers = new WeakMap<HTMLElement, ResizeObserver>();
    const activeDialogs = new Set<HTMLElement>();

    function positionWithinViewport(dialog: HTMLElement, anchor: PopupAnchor) {
      const rect = dialog.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight = window.visualViewport?.height || window.innerHeight;
      const minX = Math.min(viewportWidth / 2, rect.width / 2 + 12);
      const maxX = Math.max(minX, viewportWidth - rect.width / 2 - 12);
      const minY = Math.min(viewportHeight / 2, rect.height / 2 + 12);
      const maxY = Math.max(minY, viewportHeight - rect.height / 2 - 12);
      const x = Math.min(maxX, Math.max(minX, anchor.x));
      const y = Math.min(maxY, Math.max(minY, anchor.y));
      dialog.style.left = `${x}px`;
      dialog.style.top = `${y}px`;
    }

    function placeDialog(dialog: HTMLElement, anchor: PopupAnchor, firstPlacement = false) {
      const rect = dialog.getBoundingClientRect();
      const savedMetrics = metrics.get(dialog);
      const baseWidth = firstPlacement ? rect.width : savedMetrics?.baseWidth ?? rect.width;
      const savedAnchor = firstPlacement ? anchor : savedMetrics?.anchor ?? anchor;
      if (firstPlacement) metrics.set(dialog, { baseWidth, anchor: savedAnchor });
      dialog.style.position = "fixed";
      dialog.style.left = `${window.innerWidth / 2}px`;
      dialog.style.top = `${(window.visualViewport?.height || window.innerHeight) / 2}px`;
      dialog.style.width = `${Math.min(baseWidth, Math.max(1, window.innerWidth - 24))}px`;
      dialog.style.maxWidth = "calc(100vw - 24px)";
      dialog.style.maxHeight = "calc(100dvh - 24px)";
      dialog.style.overflowY = "auto";
      dialog.style.overscrollBehavior = "contain";
      dialog.style.transform = "translate(-50%, -50%)";
      dialog.style.boxSizing = "border-box";
      dialog.dataset.popupAnchorPositioned = "true";
      activeDialogs.add(dialog);

      // Let width/max-height constraints settle before measuring. Text may wrap
      // on phones, which changes the dialog height after the first layout pass.
      window.requestAnimationFrame(() => {
        if (dialog.isConnected) positionWithinViewport(dialog, savedAnchor);
      });

      if (!resizeObservers.has(dialog)) {
        const resizeObserver = new ResizeObserver(() => {
          window.requestAnimationFrame(() => {
            const current = metrics.get(dialog);
            if (dialog.isConnected && current) positionWithinViewport(dialog, current.anchor);
          });
        });
        resizeObserver.observe(dialog);
        resizeObservers.set(dialog, resizeObserver);
      }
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

    function cleanRemovedDialogs(root: Node) {
      const dialogs: HTMLElement[] = [];
      if (root instanceof HTMLElement && root.matches('[role="dialog"]')) dialogs.push(root);
      if (root instanceof Element || root instanceof DocumentFragment) {
        dialogs.push(...root.querySelectorAll<HTMLElement>('[role="dialog"]'));
      }
      for (const dialog of dialogs) {
        resizeObservers.get(dialog)?.disconnect();
        resizeObservers.delete(dialog);
        metrics.delete(dialog);
        activeDialogs.delete(dialog);
      }
    }

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement) placeNewDialogs(node);
        });
        mutation.removedNodes.forEach(cleanRemovedDialogs);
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
