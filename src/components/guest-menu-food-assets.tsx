"use client";

import Image from "next/image";
import { getGuestMenuAssetPlacement, type GuestMenuLayoutId } from "@/lib/guest-menu-layouts";
import type { GuestMenuDesignConfig } from "@/lib/guest-menu-design";

export default function GuestMenuFoodAssets({ foods, layoutId, radius }: {
  foods: GuestMenuDesignConfig["floatingFoods"];
  layoutId: GuestMenuLayoutId;
  radius: number;
}) {
  const placement = getGuestMenuAssetPlacement(layoutId);
  const photos = foods.filter((food) => food.displayMode === "photo");
  const cutouts = foods.filter((food) => food.displayMode !== "photo");

  return <>
    {photos.length > 0 && <div className="relative z-[2] mt-4 flex flex-wrap gap-2" style={{ justifyContent: placement.photoAlignment }} aria-label="Restaurant food photographs">
      {photos.map((food) => <div key={food.id} className="relative min-w-0 overflow-hidden" style={{ width: `calc((100% - ${(placement.photoColumns - 1) * 0.5}rem) / ${placement.photoColumns})`, maxWidth: placement.photoColumns === 1 ? 560 : undefined, aspectRatio: placement.photoAspectRatio, borderRadius: `${radius}px` }}>
        <Image src={food.url} alt={food.alt} fill sizes="(max-width: 640px) 90vw, 560px" unoptimized className="object-cover" />
      </div>)}
    </div>}
    {cutouts.flatMap((food) => {
      const auto = food.placementMode === "manual" ? null : placement;
      const x = auto?.desktop.x ?? food.x;
      const y = auto?.desktop.y ?? food.y;
      const size = auto?.desktop.size ?? food.size;
      const mobileX = auto?.mobile.x ?? food.mobileX;
      const mobileY = auto?.mobile.y ?? food.mobileY;
      const mobileSize = auto?.mobile.size ?? food.mobileSize;
      return [
        <Image key={food.id} src={food.url} alt={food.alt} width={720} height={720} unoptimized className={`pointer-events-none absolute hidden h-auto sm:block ${food.shadow ? "drop-shadow-xl" : ""}`} style={{ left: `${x}%`, top: `${y}%`, width: `${size}px`, maxWidth: "48%", opacity: food.opacity, transform: `translate(-50%, -50%) rotate(${food.rotation}deg)`, zIndex: food.zIndex }} />,
        <Image key={`${food.id}-mobile`} src={food.url} alt={food.alt} width={360} height={360} unoptimized className={`pointer-events-none absolute h-auto sm:hidden ${food.shadow ? "drop-shadow-xl" : ""}`} style={{ left: `${mobileX}%`, top: `${mobileY}%`, width: `${mobileSize}px`, maxWidth: "45%", opacity: food.opacity, transform: `translate(-50%, -50%) rotate(${food.rotation}deg)`, zIndex: food.zIndex }} />,
      ];
    })}
  </>;
}
