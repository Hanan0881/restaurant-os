"use client";

import type { ReactNode } from "react";
import Image from "next/image";
import { priceAfterDiscount } from "@/lib/menu-pricing";
import type { GuestMenuLayoutId } from "@/lib/guest-menu-layouts";

export type GuestMenuItem = {
  id: number;
  name: string;
  description: string | null;
  category: string;
  price: number;
  price_medium: number | null;
  price_large: number | null;
  price_xl: number | null;
  discount_percentage: number;
  image_url: string | null;
  is_available: boolean;
  deal_id?: number;
  deal_price?: number;
  modifier_groups?: { id: number; name: string; selection_mode: "single" | "multiple"; required: boolean; options: { id: number; name: string; price_delta: number }[] }[];
};

type LayoutProps = {
  items: GuestMenuItem[];
  onOpen: (item: GuestMenuItem) => void;
  onQuickAdd: (item: GuestMenuItem) => void;
  restaurantName?: string;
};
type LayoutActions = Pick<LayoutProps, "onOpen" | "onQuickAdd">;

function priceLabel(item: GuestMenuItem) {
  const price = item.deal_price ?? priceAfterDiscount(Number(item.price), item.discount_percentage);
  return `Rs ${price.toLocaleString("en-PK")}`;
}

function ProductCard({ item, onOpen, onQuickAdd, variant = "standard", featured = false }: LayoutActions & {
  item: GuestMenuItem;
  variant?: "standard" | "dark" | "compact" | "glass" | "editorial";
  featured?: boolean;
}) {
  const surface = variant === "dark"
    ? "bg-[var(--theme-primary)] text-[var(--theme-button-text)]"
    : variant === "glass"
      ? "bg-[var(--theme-sidebar-glass-strong)] text-[var(--foreground)] backdrop-blur-md"
      : "bg-[var(--theme-card-surface)] text-[var(--foreground)]";
  return (
    <article
      className={`guest-product-card group min-w-0 overflow-hidden border border-[var(--theme-border)] ${surface} ${item.is_available ? "" : "opacity-70"} ${featured ? "guest-product-featured" : ""}`}
    >
      <button type="button" disabled={!item.is_available} aria-label={`View ${item.name} details`} onClick={() => onOpen(item)} className={`guest-product-media-button group/media relative block w-full overflow-hidden bg-[var(--theme-panel-surface)] ${item.is_available ? "cursor-pointer" : "cursor-not-allowed"}`}>
        <div className={`guest-product-media relative overflow-hidden ${featured ? "guest-product-media-featured" : ""}`}>
          {item.image_url ? <Image src={item.image_url} alt="" fill sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw" unoptimized loading="lazy" decoding="async" className="object-cover transition-transform duration-300 group-hover/media:scale-[1.025]" /> : <div className="flex h-full items-center justify-center text-4xl" aria-hidden="true">🍽️</div>}
          {item.discount_percentage > 0 && <span className="absolute left-2 top-2 rounded-full bg-[var(--theme-button)] px-2 py-1 text-[10px] font-bold text-[var(--theme-button-text)]">-{item.discount_percentage}%</span>}
          {!item.is_available && <span className="absolute right-2 top-2 rounded-full bg-black/75 px-2 py-1 text-[10px] font-bold text-white">Unavailable</span>}
          {variant === "editorial" && featured && <span className="absolute inset-x-0 bottom-0 block bg-gradient-to-t from-black/75 to-transparent p-4 pt-12 text-left text-white"><span className="block text-[10px] font-bold uppercase tracking-[.2em]">Featured dish</span><span className="mt-1 block text-2xl font-semibold">{item.name}</span></span>}
        </div>
      </button>
      <div className={`min-w-0 ${variant === "compact" ? "p-2" : "p-3 sm:p-4"}`}>
        {!(variant === "editorial" && featured) && <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">{item.category}</p>}
        {!(variant === "editorial" && featured) && <h2 className={`${featured ? "text-xl sm:text-2xl" : "text-sm sm:text-base"} mt-1 line-clamp-2 font-bold leading-snug`}><button type="button" disabled={!item.is_available} onClick={() => onOpen(item)} className="text-left disabled:cursor-not-allowed">{item.name}</button></h2>}
        {item.description && variant !== "compact" && <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[var(--muted)] sm:text-sm">{item.description}</p>}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold">{priceLabel(item)}</span>
          <button type="button" disabled={!item.is_available} onClick={(event) => { event.stopPropagation(); onQuickAdd(item); }} className="guest-action-button ros-touch-target rounded-xl bg-[var(--theme-button)] px-3 py-2 text-xs font-bold text-[var(--theme-button-text)] disabled:cursor-not-allowed disabled:opacity-50">{item.is_available ? "Add" : "Unavailable"}</button>
        </div>
      </div>
    </article>
  );
}

function ProductGrid({ items, onOpen, onQuickAdd, variant = "standard", className = "" }: LayoutProps & { variant?: "standard" | "dark" | "compact" | "glass" | "editorial"; className?: string }) {
  return <div data-guest-product-grid className={`grid min-w-0 grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4 ${className}`}>
    {items.map((item, index) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant={variant} featured={variant === "editorial" && index === 0} />)}
  </div>;
}

function EmptyLayout({ children }: { children: ReactNode }) { return <div className="py-16 text-center text-sm text-[var(--muted)]">{children}</div>; }

export function CleanCartLayout(props: LayoutProps) {
  return <ProductGrid {...props} className="guest-layout-clean" />;
}

export function EditorialFoodLayout(props: LayoutProps) {
  return <ProductGrid {...props} variant="editorial" className="guest-layout-editorial" />;
}

export function DarkPremiumLayout(props: LayoutProps) {
  return <ProductGrid {...props} variant="dark" className="guest-layout-dark" />;
}

export function BrandedHomeLayout({ restaurantName, ...props }: LayoutProps) {
  return <div className="space-y-5"><div className="rounded-3xl border border-[var(--theme-border)] bg-[var(--theme-primary)] p-5 text-[var(--theme-button-text)] sm:p-8"><p className="text-xs font-semibold uppercase tracking-[.2em]">Welcome to the table</p><h2 className="mt-2 text-2xl font-bold sm:text-4xl">Today, made memorable.</h2><p className="mt-2 max-w-xl text-sm opacity-80">Discover the dishes prepared for you at {restaurantName || "this restaurant"}.</p></div><ProductGrid {...props} variant="editorial" /></div>;
}

export function ProductStudioLayout({ items, onOpen, onQuickAdd }: LayoutProps) {
  return <div className="space-y-3">{items.map((item) => <article key={item.id} className="grid min-w-0 grid-cols-[minmax(5rem,8rem)_minmax(0,1fr)] overflow-hidden rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-card-surface)] sm:grid-cols-[12rem_minmax(0,1fr)]"><button type="button" disabled={!item.is_available} onClick={() => onOpen(item)} aria-label={`View ${item.name} details`} className="guest-product-studio-media relative overflow-hidden bg-[var(--theme-panel-surface)] disabled:cursor-not-allowed">{item.image_url ? <Image src={item.image_url} alt="" fill sizes="(max-width: 640px) 8rem, 12rem" unoptimized loading="lazy" decoding="async" className="object-cover" /> : <span aria-hidden="true">🍽️</span>}</button><div className="min-w-0 p-3 sm:p-5"><p className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">{item.category}</p><button type="button" disabled={!item.is_available} onClick={() => onOpen(item)} className="ros-touch-target mt-1 block text-left text-base font-bold disabled:cursor-not-allowed sm:text-xl">{item.name}</button><p className="mt-2 line-clamp-2 text-xs text-[var(--muted)] sm:text-sm">{item.description}</p><div className="mt-3 flex items-center justify-between gap-2"><span className="font-bold">{priceLabel(item)}</span><button type="button" disabled={!item.is_available} onClick={() => onQuickAdd(item)} className="guest-action-button ros-touch-target rounded-xl bg-[var(--theme-button)] px-4 py-2 text-xs font-bold text-[var(--theme-button-text)] disabled:opacity-50">Choose options / Add</button></div></div></article>)}</div>;
}

export function CompactExplorerLayout(props: LayoutProps) {
  return <ProductGrid {...props} variant="compact" className="guest-layout-compact" />;
}

export function SignatureAtelierLayout({ items, onOpen, onQuickAdd }: LayoutProps) {
  const [hero, ...rest] = items;
  if (!hero) return <EmptyLayout>No dishes in this collection.</EmptyLayout>;
  return <div className="space-y-5"><ProductCard item={hero} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="editorial" featured /><div className="grid min-w-0 grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">{rest.map((item) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} />)}</div></div>;
}

export function CulinaryMagazineLayout({ items, onOpen, onQuickAdd }: LayoutProps) {
  const [lead, ...rest] = items;
  return <div className="grid min-w-0 gap-4 md:grid-cols-[1.15fr_.85fr]">{lead && <ProductCard item={lead} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="editorial" featured />}<div className="grid min-w-0 grid-cols-2 gap-3">{rest.map((item) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="compact" />)}</div></div>;
}

export function MotionGlassLayout(props: LayoutProps) {
  return <ProductGrid {...props} variant="glass" className="guest-layout-motion-glass" />;
}

export function ChefJourneyLayout({ items, onOpen, onQuickAdd }: LayoutProps) {
  const collections = Array.from(new Set(items.map((item) => item.category || "Chef's selection")));
  return <div className="space-y-8">{collections.map((collection, index) => {
    const selection = items.filter((item) => (item.category || "Chef's selection") === collection);
    return <section key={collection} className="space-y-3"><div className="flex items-end justify-between gap-3 border-b border-[var(--theme-border)] pb-2"><div><p className="text-[10px] font-bold uppercase tracking-[.2em] text-[var(--theme-accent)]">{index === 0 ? "From the chef" : `Collection ${String(index + 1).padStart(2, "0")}`}</p><h2 className="mt-1 text-xl font-bold">{collection}</h2></div><span className="text-xs text-[var(--muted)]">{selection.length} dishes</span></div><div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">{selection.map((item, itemIndex) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant={index === 0 && itemIndex === 0 ? "editorial" : "standard"} featured={index === 0 && itemIndex === 0} />)}</div></section>;
  })}</div>;
}

export const guestMenuLayoutComponents: Record<GuestMenuLayoutId, (props: LayoutProps) => ReactNode> = {
  "clean-cart": CleanCartLayout,
  "editorial-food": EditorialFoodLayout,
  "dark-premium": DarkPremiumLayout,
  "branded-home": BrandedHomeLayout,
  "product-studio": ProductStudioLayout,
  "compact-explorer": CompactExplorerLayout,
  "signature-atelier": SignatureAtelierLayout,
  "culinary-magazine": CulinaryMagazineLayout,
  "motion-glass": MotionGlassLayout,
  "chef-journey": ChefJourneyLayout,
};
