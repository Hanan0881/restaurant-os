"use client";

import { Fragment, type ReactNode } from "react";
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
type CardProps = Omit<LayoutProps, "items"> & { item: GuestMenuItem; variant?: "standard" | "dark" | "compact" | "glass" | "editorial" | "horizontal" | "magazine"; featured?: boolean };

const money = (item: GuestMenuItem) => `Rs ${Number(item.deal_price ?? priceAfterDiscount(Number(item.price), item.discount_percentage)).toLocaleString("en-PK")}`;
const imageSizes = "(max-width: 640px) 86vw, (max-width: 1024px) 45vw, 32rem";

function ProductCard({ item, onOpen, onQuickAdd, variant = "standard", featured = false }: CardProps) {
  const horizontal = variant === "horizontal";
  const dark = variant === "dark" || variant === "glass";
  const photo = item.image_url ? <Image src={item.image_url} alt={item.name} fill sizes={imageSizes} loading="lazy" decoding="async" className="guest-layout-product-image object-cover" /> : <span className="grid h-full place-items-center text-5xl" aria-hidden="true">🍽️</span>;
  return <article className={`guest-product-card guest-card-${variant} group min-w-0 overflow-hidden border ${dark ? "text-[var(--guest-body-color)]" : "text-[var(--guest-product-color)]"} ${!item.is_available ? "opacity-70" : ""} ${featured ? "is-featured" : ""}`}>
    <button type="button" disabled={!item.is_available} aria-label={`View ${item.name} details`} onClick={() => onOpen(item)} className={`guest-product-media-button relative block overflow-hidden bg-[var(--guest-panel-surface,var(--theme-panel-surface))] ${horizontal ? "guest-horizontal-media" : "w-full"}`}>
      <div className={`guest-product-media relative overflow-hidden ${horizontal ? "h-full" : ""}`}>{photo}</div>
      {item.discount_percentage > 0 && <span className="absolute left-2 top-2 rounded-full bg-[var(--guest-design-button,var(--theme-button))] px-2.5 py-1 text-[10px] font-extrabold text-[var(--guest-design-button-text,var(--theme-button-text))]">{item.discount_percentage}% OFF</span>}
      {variant === "editorial" && featured && <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent p-4 pt-12 text-left text-white"><span className="block text-[10px] font-bold uppercase tracking-[.2em]">Featured dish</span><span className="mt-1 block text-xl font-semibold">{item.name}</span></span>}
    </button>
    <div className={`guest-card-copy min-w-0 ${variant === "compact" ? "p-2.5" : "p-3 sm:p-4"}`}>
      <p className="truncate text-[10px] font-bold uppercase tracking-[.15em] text-[var(--guest-muted,var(--muted))]">{item.category}</p>
      <h3 className={`${featured ? "text-lg sm:text-xl" : "text-sm sm:text-base"} mt-1 line-clamp-2 font-extrabold leading-snug`}><button type="button" disabled={!item.is_available} onClick={() => onOpen(item)} className="text-left disabled:cursor-not-allowed">{item.name}</button></h3>
      {item.description && variant !== "compact" && <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[var(--guest-muted,var(--muted))]">{item.description}</p>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><span className="font-extrabold">{money(item)}</span><button type="button" disabled={!item.is_available} onClick={() => onQuickAdd(item)} className="guest-action-button ros-touch-target rounded-full bg-[var(--guest-design-button,var(--theme-button))] px-3.5 py-2 text-xs font-bold text-[var(--guest-design-button-text,var(--theme-button-text))] disabled:opacity-50">{variant === "horizontal" ? "Choose" : "＋ Add"}</button></div>
    </div>
  </article>;
}

function LayoutEyebrow({ children }: { children: ReactNode }) { return <p className="guest-layout-eyebrow text-[10px] font-extrabold uppercase tracking-[.2em] text-[var(--guest-design-accent,var(--theme-accent))]">{children}</p>; }
function LayoutHeading({ title, subtitle }: { title: string; subtitle?: string }) { return <header className="guest-layout-heading mb-3 flex items-end justify-between gap-3"><div><LayoutEyebrow>Curated for your table</LayoutEyebrow><h3 className="mt-1 text-xl font-black sm:text-2xl">{title}</h3>{subtitle && <p className="mt-1 text-xs text-[var(--guest-muted,var(--muted))]">{subtitle}</p>}</div><span className="text-xs font-semibold text-[var(--guest-muted,var(--muted))]">View all ↗</span></header>; }
function EmptyLayout({ children }: { children: ReactNode }) { return <div className="py-16 text-center text-sm text-[var(--guest-muted,var(--muted))]">{children}</div>; }

/** Clean Cart: airy two-column ordering cards and a calm, profile-led menu surface. */
export function CleanCartLayout({ items, onOpen, onQuickAdd, restaurantName }: LayoutProps) {
  return <div className="guest-layout-template guest-template-clean space-y-5">
    <div className="guest-layout-intro flex items-center gap-3 rounded-2xl border p-3"><span className="guest-layout-avatar grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--guest-design-button,var(--theme-button))] text-xl text-[var(--guest-design-button-text,var(--theme-button-text))]">{(restaurantName || "R").slice(0, 1).toUpperCase()}</span><div className="min-w-0 flex-1"><LayoutEyebrow>Welcome to</LayoutEyebrow><p className="truncate text-sm font-extrabold">{restaurantName || "Your table"}</p></div><button type="button" className="guest-layout-icon-button" aria-label="Menu options">⋯</button></div>
    <LayoutHeading title="Hungry? Order & Eat." subtitle="Fresh choices, made for your table." />
    {items.length ? <div className="grid min-w-0 grid-cols-2 gap-3 sm:gap-4">{items.map((item) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="standard" />)}</div> : <EmptyLayout>No dishes are available right now.</EmptyLayout>}
  </div>;
}

/** Editorial Food: an offers lead followed by a horizontal seasonal selection. */
export function EditorialFoodLayout({ items, onOpen, onQuickAdd }: LayoutProps) {
  const [featured, ...rest] = items;
  return <div className="guest-layout-template guest-template-editorial space-y-6">
    <div className="flex items-center justify-between"><button type="button" className="guest-layout-icon-button" aria-label="Back">←</button><LayoutEyebrow>Fresh from the kitchen</LayoutEyebrow><button type="button" className="guest-layout-icon-button" aria-label="Browse menu">⌕</button></div>
    <LayoutHeading title="Special Offers" subtitle="Seasonal picks made fresh today." />
    {featured && <article className="guest-editorial-offer grid min-w-0 overflow-hidden rounded-3xl border"><button type="button" onClick={() => onOpen(featured)} className="relative min-h-40 overflow-hidden text-left">{featured.image_url ? <Image src={featured.image_url} alt={featured.name} fill sizes={imageSizes} loading="lazy" decoding="async" className="object-cover" /> : <span className="grid h-full min-h-40 place-items-center text-5xl">🥗</span>}<span className="absolute inset-0 bg-gradient-to-r from-[var(--guest-design-accent,var(--theme-primary))]/90 via-transparent to-transparent"/><span className="absolute inset-y-0 left-0 flex max-w-[70%] flex-col justify-center p-4 text-white"><LayoutEyebrow>Today’s selection</LayoutEyebrow><strong className="mt-1 text-xl">{featured.name}</strong><span className="mt-1 text-xs">{featured.discount_percentage ? `${featured.discount_percentage}% off · ` : "Prepared fresh · "}{money(featured)}</span></span></button><div className="flex items-center justify-between gap-3 p-3"><span className="line-clamp-2 text-xs text-[var(--guest-muted,var(--muted))]">{featured.description || "A seasonal favourite selected by our kitchen."}</span><button type="button" onClick={() => onQuickAdd(featured)} className="guest-action-button ros-touch-target shrink-0 rounded-full bg-[var(--guest-design-button,var(--theme-button))] px-4 py-2 text-xs font-bold text-[var(--guest-design-button-text,var(--theme-button-text))]">Add</button></div></article>}
    <section><LayoutHeading title="Seasonal menu" subtitle="Explore dishes prepared for your visit."/><div className="guest-horizontal-products flex snap-x gap-3 overflow-x-auto pb-2">{rest.map((item) => <div key={item.id} className="w-[min(76vw,17rem)] shrink-0 snap-start"><ProductCard item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="editorial"/></div>)}</div></section>
  </div>;
}

/** Dark Premium: burgundy feature banner with compact category-like menu cards. */
export function DarkPremiumLayout({ items, onOpen, onQuickAdd }: LayoutProps) {
  const [featured, ...rest] = items;
  return <div className="guest-layout-template guest-template-dark space-y-5">
    <div className="guest-premium-banner relative isolate overflow-hidden rounded-[2rem] p-5 text-white sm:p-7"><LayoutEyebrow>Kitchen special</LayoutEyebrow><h3 className="mt-2 max-w-[65%] text-2xl font-black">Bold flavour.<br/>Made to order.</h3><p className="mt-2 max-w-[60%] text-xs opacity-80">Explore signature dishes from {"our kitchen"}.</p><span className="absolute -right-7 -top-5 text-8xl opacity-15" aria-hidden="true">✦</span>{featured && featured.image_url && <div className="absolute -right-2 bottom-0 h-32 w-36"><Image src={featured.image_url} alt="" fill sizes="9rem" loading="lazy" className="object-contain drop-shadow-xl"/></div>}</div>
    <LayoutHeading title="Popular food" subtitle="Rich, comforting favourites." />
    {featured && <ProductCard item={featured} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="dark" featured/>}
    <div className="grid min-w-0 grid-cols-2 gap-3">{rest.map((item) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="dark" />)}</div>
  </div>;
}

/** Branded Home: prominent restaurant identity, campaign hero and featured picks. */
export function BrandedHomeLayout({ restaurantName, items, onOpen, onQuickAdd }: LayoutProps) {
  const [featured, ...rest] = items;
  return <div className="guest-layout-template guest-template-branded space-y-5">
    <div className="flex items-center justify-between gap-3"><div><LayoutEyebrow>Restaurant</LayoutEyebrow><h3 className="text-xl font-black uppercase tracking-tight">{restaurantName || "Our kitchen"}</h3></div><button type="button" className="guest-layout-icon-button" aria-label="Search menu">⌕</button></div>
    <div className="guest-brand-campaign relative isolate overflow-hidden rounded-[1.75rem] p-5 sm:p-7"><div className="relative z-10 max-w-[62%]"><LayoutEyebrow>Made fresh every day</LayoutEyebrow><h4 className="mt-2 text-2xl font-black leading-tight">Good food.<br/>Great moments.</h4><p className="mt-2 text-xs opacity-80">Discover favourites prepared for your table.</p><a href="#guest-menu-items" className="guest-action-button mt-4 inline-flex min-h-10 items-center rounded-full bg-[var(--guest-design-button,var(--theme-button))] px-4 py-2 text-xs font-bold text-[var(--guest-design-button-text,var(--theme-button-text))]">Explore menu →</a></div>{featured?.image_url && <div className="absolute -right-5 bottom-0 h-44 w-[55%]"><Image src={featured.image_url} alt="" fill sizes="12rem" loading="lazy" className="object-contain object-bottom drop-shadow-xl"/></div>}</div>
    <LayoutHeading title="Popular picks" subtitle="A few favourites to get you started." />
    {featured && <ProductCard item={featured} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="editorial" featured/>}
    <div className="grid min-w-0 grid-cols-2 gap-3">{rest.map((item) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="standard" />)}</div>
    <aside className="guest-reward-strip flex items-center gap-3 rounded-2xl border p-3"><span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--guest-design-accent,var(--theme-accent))]/15 text-xl">★</span><span className="min-w-0 flex-1"><strong className="block text-xs">A little something extra</strong><span className="text-[10px] text-[var(--guest-muted,var(--muted))]">Ask our team about today’s specials.</span></span><span aria-hidden="true">→</span></aside>
  </div>;
}

/** Product Studio: product-first rows with large photography and option-led actions. */
export function ProductStudioLayout({ items, onOpen }: LayoutProps) {
  return <div className="guest-layout-template guest-template-product space-y-3">{items.map((item) => <article key={item.id} className="guest-product-studio-row grid min-w-0 grid-cols-[minmax(6rem,38%)_minmax(0,1fr)] overflow-hidden rounded-3xl border"><button type="button" disabled={!item.is_available} onClick={() => onOpen(item)} aria-label={`Customize ${item.name}`} className="guest-product-studio-media relative min-h-36 overflow-hidden bg-[var(--theme-panel-surface)]">{item.image_url ? <Image src={item.image_url} alt={item.name} fill sizes="(max-width: 640px) 38vw, 15rem" loading="lazy" decoding="async" className="object-cover"/> : <span className="grid h-full place-items-center text-5xl">🍽️</span>}</button><div className="flex min-w-0 flex-col justify-center p-3 sm:p-5"><LayoutEyebrow>{item.category}</LayoutEyebrow><button type="button" disabled={!item.is_available} onClick={() => onOpen(item)} className="mt-1 text-left text-lg font-black leading-tight">{item.name}</button><p className="mt-2 line-clamp-2 text-xs text-[var(--guest-muted,var(--muted))]">{item.description || "Choose a size and make it yours."}</p><div className="mt-3 flex items-center justify-between gap-2"><span className="font-black">{money(item)}</span><button type="button" disabled={!item.is_available} onClick={() => onOpen(item)} className="guest-action-button ros-touch-target rounded-full bg-[var(--guest-design-button,var(--theme-button))] px-3 py-2 text-[11px] font-bold text-[var(--guest-design-button-text,var(--theme-button-text))]">Customize ＋</button></div></div></article>)}</div>;
}

/** Compact Explorer: dense storefront cards separated by a promo callout. */
export function CompactExplorerLayout({ items, onOpen, onQuickAdd }: LayoutProps) {
  return <div className="guest-layout-template guest-template-compact space-y-4"><LayoutHeading title="Popular items" subtitle="Quick picks from the menu."/><div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3">{items.map((item, index) => <Fragment key={item.id}>{index === 3 && <div className="guest-compact-offer col-span-2 flex min-h-28 items-center justify-between gap-3 overflow-hidden rounded-2xl p-4 sm:col-span-3"><span><LayoutEyebrow>Kitchen pick</LayoutEyebrow><strong className="mt-1 block text-lg">A treat for your table</strong><span className="text-xs opacity-75">Browse today’s menu.</span></span><span className="text-5xl" aria-hidden="true">🍟</span></div>}<ProductCard item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="compact"/></Fragment>)}</div></div>;
}

/** Signature Atelier: delivery-inspired lead photo, popular and trending sections. */
export function SignatureAtelierLayout({ items, onOpen, onQuickAdd }: LayoutProps) {
  const [featured, ...rest] = items;
  if (!featured) return <EmptyLayout>No dishes in this collection.</EmptyLayout>;
  return <div className="guest-layout-template guest-template-signature space-y-5"><div className="guest-signature-hero relative isolate min-h-52 overflow-hidden rounded-[2rem] border">{featured.image_url && <Image src={featured.image_url} alt={featured.name} fill sizes={imageSizes} loading="lazy" className="object-cover"/>}<div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent"/><div className="absolute inset-x-0 bottom-0 p-5 text-white"><LayoutEyebrow>Chef’s selection</LayoutEyebrow><h3 className="mt-1 text-2xl font-black">{featured.name}</h3><p className="mt-1 text-xs">{featured.description || "Freshly prepared for your table."}</p><button type="button" onClick={() => onOpen(featured)} className="guest-action-button mt-3 rounded-full bg-white px-4 py-2 text-xs font-bold text-[var(--guest-design-accent,var(--theme-primary))]">View dish · {money(featured)}</button></div></div><LayoutHeading title="Popular now" subtitle="Selected for freshness and flavour."/><div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">{rest.map((item) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="standard"/>)}</div></div>;
}

/** Culinary Magazine: editorial web masthead, lead story and supporting food stories. */
export function CulinaryMagazineLayout({ restaurantName, items, onOpen, onQuickAdd }: LayoutProps) {
  const [lead, ...rest] = items;
  return <div className="guest-layout-template guest-template-magazine space-y-6"><div className="guest-magazine-masthead flex flex-wrap items-end justify-between gap-3 border-b pb-3"><div><LayoutEyebrow>THE TABLE · {restaurantName || "KITCHEN"}</LayoutEyebrow><h3 className="mt-1 font-serif text-3xl font-black sm:text-5xl">A taste of today</h3></div><span className="text-xs font-semibold tracking-widest">MENU · FRESH · LOCAL</span></div>{lead && <div className="grid min-w-0 gap-4 md:grid-cols-[1.3fr_.7fr]"><ProductCard item={lead} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="magazine" featured/><div className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-1">{rest.slice(0, 2).map((item) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="compact"/>)}</div></div>}<section><LayoutHeading title="From our menu" subtitle="Stories and flavours from the kitchen."/><div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">{rest.slice(2).map((item) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="magazine"/>)}</div></section><aside className="guest-magazine-note grid grid-cols-[1fr_auto] items-center gap-4 rounded-2xl border p-4"><div><LayoutEyebrow>Made with care</LayoutEyebrow><p className="mt-1 font-serif text-xl font-bold">Good ingredients. Memorable meals.</p></div><span className="text-4xl" aria-hidden="true">✳</span></aside></div>;
}

/** Motion Glass: translucent menu tiles with visual depth and a floating offer tag. */
export function MotionGlassLayout({ items, onOpen, onQuickAdd }: LayoutProps) {
  return <div className="guest-layout-template guest-template-glass space-y-5"><div className="guest-glass-welcome rounded-[2rem] border p-5 sm:p-7"><LayoutEyebrow>Good food · good mood</LayoutEyebrow><h3 className="mt-2 text-3xl font-black">Find your<br/>next favourite.</h3><div className="mt-3 inline-flex rounded-full border px-3 py-1.5 text-xs font-semibold">✦ Made fresh to order</div></div><LayoutHeading title="Popular now" subtitle="Tap a dish to customise it."/><div className="grid min-w-0 grid-cols-2 gap-3 sm:gap-4">{items.map((item) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant="glass"/>)}</div></div>;
}

/** Chef Journey: category-led menu collections introduced as chef's courses. */
export function ChefJourneyLayout({ items, onOpen, onQuickAdd }: LayoutProps) {
  const collections = Array.from(new Set(items.map((item) => item.category || "Chef’s selection")));
  if (!collections.length) return <EmptyLayout>The chef’s menu is being prepared.</EmptyLayout>;
  return <div className="guest-layout-template guest-template-chef space-y-7"><div className="guest-chef-masthead rounded-[1.75rem] border p-5 sm:p-7"><LayoutEyebrow>From the chef’s table</LayoutEyebrow><h3 className="mt-2 text-3xl font-black">A journey of<br/>fresh flavours.</h3><p className="mt-2 max-w-md text-xs text-[var(--guest-muted,var(--muted))]">Thoughtfully prepared dishes, served to your table.</p><div className="mt-4 flex flex-wrap gap-2">{collections.map((category) => <a key={category} href={`#chef-${encodeURIComponent(category)}`} className="guest-chef-chip rounded-full border px-3 py-1.5 text-xs font-bold">{category}</a>)}</div></div>{collections.map((collection, index) => { const selection = items.filter((item) => (item.category || "Chef’s selection") === collection); return <section key={collection} id={`chef-${encodeURIComponent(collection)}`} className="space-y-3"><div className="flex items-end justify-between gap-3 border-b pb-2"><div><LayoutEyebrow>{index === 0 ? "First from the kitchen" : `Course ${String(index + 1).padStart(2, "0")}`}</LayoutEyebrow><h4 className="mt-1 text-xl font-black">{collection}</h4></div><span className="text-xs text-[var(--guest-muted,var(--muted))]">{selection.length} dishes</span></div><div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">{selection.map((item, itemIndex) => <ProductCard key={item.id} item={item} onOpen={onOpen} onQuickAdd={onQuickAdd} variant={index === 0 && itemIndex === 0 ? "editorial" : "standard"} featured={index === 0 && itemIndex === 0}/>)}</div></section>; })}</div>;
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
