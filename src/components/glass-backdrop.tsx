"use client";

export default function GlassBackdrop() {
  return (
    <div className="ros-bg-stage" aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className="ros-bg-photo"
        src="https://images.unsplash.com/photo-1577065362004-d1cf34a6063f?auto=format&fit=crop&w=1600&q=80"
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
