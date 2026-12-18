"use client";

import { RESTAURANT_OS_BACKGROUND_IMAGE } from "@/lib/restaurant-background";

export function RestaurantBackground({ imageUrl = RESTAURANT_OS_BACKGROUND_IMAGE, className = "" }: { imageUrl?: string; className?: string }) {
  return (
    <div className={`ros-bg-stage ${className}`} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className="ros-bg-photo"
        src={imageUrl}
        alt=""
        onError={(event) => {
          event.currentTarget.style.display = "none";
        }}
      />
      <div className="ros-bg-pink-glass" />
      <div className="ros-bg-orb ros-bg-orb-top" />
      <div className="ros-bg-orb ros-bg-orb-bottom" />
    </div>
  );
}

export default function GlassBackdrop() {
  return <RestaurantBackground className="ros-global-background" />;
}
