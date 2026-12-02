import type { TargetAndTransition, Transition, Variants } from "motion/react";

/** Smooth ease-out curve used by every entrance animation. */
export const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Page level: cards land one after another, 45ms apart, after a ~100ms inner delay. */
export const pageStagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.045, delayChildren: 0.1 } },
};

/** Group level: cards inside one section stagger 45ms apart. */
export const cardStagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.045 } },
};

/** Table / list rows stagger 35ms apart. */
export const rowStagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.035 } },
};

/** Fade + slide-up + subtle scale used by every dashboard card/widget. */
export const cardEnter: Variants = {
  hidden: { opacity: 0, y: 16, scale: 0.98 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.45, ease: EASE_OUT_EXPO },
  },
};

/** Lighter fade + slide-up used by table and list rows. */
export const rowEnter: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.3, ease: "easeOut" },
  },
};

/** Quick fade applied while the previous tab/view is leaving. */
export const tabExit: Transition = { duration: 0.15, ease: "easeOut" };

/** Press feedback shared by buttons and interactive cards. */
export const tap: TargetAndTransition = { scale: 0.97 };

/** Horizontal progress bars grow from 0% to their target width. */
export const barTransition: Transition = { duration: 0.8, ease: "easeOut" };

/** Active-nav pill gliding between items, shared through layoutId. */
export const tabIndicator: Transition = { type: "spring", stiffness: 420, damping: 34, mass: 0.9 };
