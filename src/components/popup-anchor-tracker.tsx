"use client";

import { useEffect } from "react";

type PopupMetrics = { baseWidth: number };

export default function DialogViewportPositioner() {
  useEffect(() => {
    const metrics = new WeakMap<HTMLElement, PopupMetrics>();
    const resizeObservers = new WeakMap<HTMLElement, ResizeObserver>();
    const activeDialogs = new Set<HTMLElement>();

    function positionWithinViewport(dialog: HTMLElement) {
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight = window.visualViewport?.height || window.innerHeight;
      dialog.style.left = `${viewportWidth / 2}px`;
      dialog.style.top = `${viewportHeight / 2}px`;
    }

    function placeDialog(dialog: HTMLElement, firstPlacement = false) {
      const rect = dialog.getBoundingClientRect();
      const savedMetrics = metrics.get(dialog);
      const baseWidth = firstPlacement ? rect.width : savedMetrics?.baseWidth ?? rect.width;
      if (firstPlacement) metrics.set(dialog, { baseWidth });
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
      dialog.dataset.viewportCentered = "true";
      activeDialogs.add(dialog);

      // Let width/max-height constraints settle before measuring. Text may wrap
      // on phones, which changes the dialog height after the first layout pass.
      window.requestAnimationFrame(() => {
        if (dialog.isConnected) positionWithinViewport(dialog);
      });

      if (!resizeObservers.has(dialog)) {
        const resizeObserver = new ResizeObserver(() => {
          window.requestAnimationFrame(() => {
            if (dialog.isConnected && metrics.has(dialog)) positionWithinViewport(dialog);
          });
        });
        resizeObserver.observe(dialog);
        resizeObservers.set(dialog, resizeObserver);
      }
    }

    function placeNewDialogs(root: ParentNode) {
      if (root instanceof HTMLElement && root.matches('[role="dialog"]')) {
        if (!root.dataset.viewportCentered) placeDialog(root, true);
      }
      root.querySelectorAll<HTMLElement>('[role="dialog"]:not([data-viewport-centered="true"])').forEach((dialog) => {
        placeDialog(dialog, true);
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
          ? mutation.target.closest<HTMLElement>('[role="dialog"]')
          : null;
        if (dialog && !dialog.dataset.viewportCentered) placeDialog(dialog, true);
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    placeNewDialogs(document.body);

    function repositionDialogs() {
      for (const dialog of activeDialogs) {
        if (!dialog.isConnected) {
          activeDialogs.delete(dialog);
          continue;
        }
        placeDialog(dialog);
      }
    }
    window.addEventListener("resize", repositionDialogs);
    window.visualViewport?.addEventListener("resize", repositionDialogs);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", repositionDialogs);
      window.visualViewport?.removeEventListener("resize", repositionDialogs);
    };
  }, []);

  return null;
}
