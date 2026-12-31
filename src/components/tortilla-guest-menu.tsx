"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { priceAfterDiscount } from "@/lib/menu-pricing";
import type { GuestMenuDesignConfig } from "@/lib/guest-menu-design";
import { RESTAURANT_OS_BACKGROUND_IMAGE } from "@/lib/restaurant-background";
import { RestaurantBackground } from "@/components/glass-backdrop";
import type { RestaurantTheme } from "@/lib/restaurant-themes";

export type TortillaMenuItem = {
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
  guest_menu_source_category?: string;
  is_available: boolean;
  deal_id?: number;
  deal_price?: number;
  modifier_groups?: { id: number; name: string; selection_mode: "single" | "multiple"; required: boolean; options: { id: number; name: string; price_delta: number }[] }[];
};

type CategoryTab = { id: string; name: string; icon: string; imageUrl: string; sourceCategories: string[]; isDeal?: boolean };
const ASSET = "/guest-menu/tortilla/assets/";
const money = (value: number) => `Rs ${Number(value || 0).toLocaleString("en-PK")}`;

export default function TortillaGuestMenu({
  items, design, theme, restaurantName, restaurantLogoUrl = "", tableName, search, onSearchChange, headerActions, helpButton,
  onOpenItem, onQuickAdd, onSelectCategory, previewMode = false,
}: {
  items: TortillaMenuItem[];
  design: GuestMenuDesignConfig;
  theme: RestaurantTheme | null;
  restaurantName: string;
  restaurantLogoUrl?: string;
  tableName: string;
  search: string;
  onSearchChange: (value: string) => void;
  headerActions: ReactNode;
  helpButton?: ReactNode;
  onOpenItem: (item: TortillaMenuItem) => void;
  onQuickAdd: (item: TortillaMenuItem, source: HTMLElement) => void;
  onSelectCategory?: (category: string) => void;
  previewMode?: boolean;
}) {
  const [activeCategory, setActiveCategory] = useState("all");
  const [quickFilter, setQuickFilter] = useState("all");
  const [activeBanner, setActiveBanner] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const bannerTouchStart = useRef<number | null>(null);
  const displayName = design.brand.displayName.trim() || restaurantName || "TORTILLA";
  const displayLogo = restaurantLogoUrl || design.brand.logoUrl;
  const headerBackground = design.brand.headerBackground;
  const sourceCategories = useMemo(() => [...new Set(items.filter((item) => !item.deal_id).map((item) => (item.guest_menu_source_category || item.category)?.trim()).filter((category): category is string => Boolean(category)))], [items]);
  const categories = useMemo<CategoryTab[]>(() => {
    const dynamic = sourceCategories.map((name) => {
      const matches = design.categories.mappings.filter((entry) => entry.sourceCategories.some((source) => source.trim().toLocaleLowerCase() === name.toLocaleLowerCase()));
      const mapping = matches.find((entry) => entry.imageUrl) || matches[0];
      return { id: `category:${name}`, name, icon: mapping?.icon || "🌮", imageUrl: mapping?.imageUrl || "", sourceCategories: [name], orderId: mapping?.id || name };
    });
    const order = design.categories.order; const dealMap = design.categories.mappings.find((e) => e.id === "deals"); const dealTabs = items.some((item) => item.deal_id) && dealMap?.enabled !== false ? [{ id: "deals", name: dealMap?.name || "Deals", icon: dealMap?.icon || "★", imageUrl: dealMap?.imageUrl || `${ASSET}sides.jpg`, sourceCategories: [] as string[], isDeal: true, orderId: "deals" }] : [];
    const ordered = [...dynamic, ...dealTabs].sort((a, b) => {
      const left = order.indexOf(a.orderId), right = order.indexOf(b.orderId);
      return (left < 0 ? 999 : left) - (right < 0 ? 999 : right);
    });
    return [
      { id: "all", name: design.categories.all.name, icon: design.categories.all.icon, imageUrl: design.categories.all.imageUrl, sourceCategories: [] },
      ...ordered,

    ];
  }, [design.categories.all, design.categories.mappings, design.categories.order, items, sourceCategories]);
  const banners = design.banners.filter((banner) => banner.enabled);
  const selectedCategory = categories.find((category) => category.id === activeCategory) || categories[0];
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const shownItems = useMemo(() => items.filter((item) => {
    if (design.hiddenProductIds.includes(String(item.id))) return false;
    if (selectedCategory?.id === "deals" && !item.deal_id) return false;
    if (selectedCategory && selectedCategory.id !== "all" && selectedCategory.id !== "deals") {
      if (item.deal_id || !selectedCategory.sourceCategories.includes(item.guest_menu_source_category || item.category)) return false;
    }
    if (quickFilter === "customizable" && !item.modifier_groups?.length && item.price_medium == null && item.price_large == null && item.price_xl == null) return false;
    if (quickFilter === "deals" && !item.deal_id) return false;
    return !normalizedSearch || [item.name, item.description || "", item.category || ""].some((value) => value.toLocaleLowerCase().includes(normalizedSearch));
  }), [design.hiddenProductIds, items, normalizedSearch, quickFilter, selectedCategory]);
  const groupedItems = [{ name: selectedCategory?.id === "all" ? "" : selectedCategory?.name || "Menu", items: shownItems }];

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (reducedMotion || banners.length < 2) return;
    const timer = window.setInterval(() => setActiveBanner((index) => (index + 1) % banners.length), 6000);
    return () => window.clearInterval(timer);
  }, [banners.length, reducedMotion]);
  const style = {
    "--bg-desktop": design.colors.page || theme?.background || "#efe5d8",
    "--bg-canvas": design.colors.page || theme?.background || "#faf5ed",
    "--bg-card": design.colors.card || theme?.surfaceRaised || "#ffffff",
    "--bg-soft": design.colors.section || theme?.surface || "#f5ede2",
    "--bg-chip": design.colors.input || theme?.surface || "#f2e8da",
    "--brand-maroon": design.colors.heading || theme?.primary || "#5b1914",
    "--brand-maroon-dark": theme?.primary || "#43100c",
    "--brand-terracotta": design.colors.accent || theme?.accent || "#bd4b22",
    "--brand-terracotta-hover": theme?.hover || "#a53d18",
    "--brand-terracotta-light": design.colors.hero || theme?.surface || "#fdf0ea",
    "--text-main": design.colors.body || theme?.text || "#2d1814",
    "--text-muted": design.colors.muted || theme?.muted || "#7b665d",
    "--tortilla-font-heading": design.typography.headingFont === "system" ? "Oswald, sans-serif" : design.typography.headingFont,
    "--tortilla-font-body": design.typography.bodyFont === "system" ? "'Plus Jakarta Sans', sans-serif" : design.typography.bodyFont,
    "--tortilla-font-size-heading": `${design.typography.headingSize}px`,
    "--tortilla-font-size-section": `${design.typography.sectionHeadingSize}px`,
    "--tortilla-font-size-product": `${design.typography.productNameSize}px`,
    "--tortilla-font-size-description": `${design.typography.descriptionSize}px`,
    "--tortilla-font-size-price": `${design.typography.priceSize}px`,
    "--tortilla-font-weight": design.typography.weight,
    "--tortilla-line-height": design.typography.lineHeight,
    "--tortilla-letter-spacing": `${design.typography.letterSpacing}px`,
    "--tortilla-image-fit": design.products.imageFit,
    "--tortilla-image-position": design.products.imagePosition,
    "--tortilla-grid-gap": `${design.products.spacing}px`,
    "--tortilla-grid-columns": design.products.columns || 2,
    "--tortilla-card-radius": `${design.products.radius}px`,
    "--tortilla-text-align": design.typography.alignment,
    "--tortilla-image-ratio": design.products.imageAspectRatio === "layout" ? "1.08 / 1" : design.products.imageAspectRatio,
    "--tortilla-card-color": design.colors.card || theme?.surfaceRaised || "#ffffff",
    "--tortilla-section-color": design.colors.section || theme?.surface || "#f5ede2",
    "--tortilla-input-color": design.colors.input || theme?.surface || "#f2e8da",
    "--tortilla-product-color": design.colors.product || theme?.text || "#2d1814",
    "--tortilla-price-color": design.colors.price || design.colors.accent || theme?.accent || "#bd4b22",
    "--tortilla-button-color": design.colors.button || theme?.button || "#bd4b22",
    "--tortilla-button-text": design.colors.buttonText || theme?.buttonText || "#ffffff",
    "--tortilla-navigation-color": design.colors.navigation || theme?.surfaceRaised || "#ffffff",
    "--border-warm": design.colors.border || theme?.border || "rgba(91,25,20,.09)",
    "--radius-xl": `${design.appearance.borderRadius}px`,
    "--radius-lg": "18px", "--radius-md": "14px", "--radius-pill": "999px",
    fontFamily: design.typography.bodyFont === "system" ? "'Plus Jakarta Sans', sans-serif" : design.typography.bodyFont,
  } as CSSProperties;
  const scrollToMenu = (category?: string) => {
    if (category) {
      const target = categories.find((entry) => entry.name.toLocaleLowerCase() === category.toLocaleLowerCase());
      if (target) setActiveCategory(target.id);
      onSelectCategory?.(category);
    }
    document.getElementById("menuSection")?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
  };

  return <div className={`tortilla-menu${previewMode ? " tortilla-preview-menu" : ""}`} style={style} data-motion={reducedMotion || !design.appearance.animationEnabled || design.appearance.animationStyle === "none" ? "off" : design.appearance.animationStyle}>
    <RestaurantBackground imageUrl={design.pageBackground.imageUrl || RESTAURANT_OS_BACKGROUND_IMAGE} className={previewMode ? "tortilla-page-background tortilla-preview-background" : "tortilla-page-background"} />
    <div className="web-backdrop">
    <div className="app-shell" id="appShell">
      <header className="top-header ros-glass-card relative isolate overflow-hidden mb-0 flex flex-wrap items-center justify-between gap-4 rounded-2xl px-5 py-5 sm:px-6">
        {headerBackground.imageUrl && <div className="tortilla-header-background" aria-hidden="true"><Image src={headerBackground.imageUrl} alt="" fill unoptimized sizes="(max-width: 640px) 100vw, 540px" style={{ objectFit: headerBackground.size, objectPosition: `${headerBackground.alignment} ${headerBackground.position}` }} /></div>}
        {headerBackground.imageUrl && headerBackground.overlayMode !== "none" && headerBackground.overlayOpacity > 0 && <div className="tortilla-header-background-overlay" aria-hidden="true" style={{ backgroundColor: headerBackground.overlayColor, opacity: headerBackground.overlayOpacity }} />}
        <div aria-hidden="true" className="page-heading-theme-overlay pointer-events-none absolute inset-0 z-0" />
        <div aria-hidden="true" className="heading-glow page-heading-theme-glow pointer-events-none absolute -right-10 -top-16 z-0 h-44 w-56 rounded-full blur-3xl" />
        <button type="button" className="brand-lockup" style={{ alignItems: design.brand.logoAlignment === "left" ? "flex-start" : "center", textAlign: design.brand.logoAlignment }} onClick={() => window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" })} aria-label="Scroll to menu top">
          {design.brand.logoVisible && displayLogo && <span className="brand-logo-frame theme-logo-backplate"><Image src={displayLogo} alt={`${displayName} logo`} fill unoptimized sizes="48px" className="brand-logo" /></span>}
          <span className="brand-wordmark" style={{ fontSize: `${design.typography.headingSize}px`, color: design.colors.heading || undefined }}>{displayName}</span>
          <span className="brand-swoosh" aria-hidden="true"><svg viewBox="0 0 180 12" fill="none"><path d="M4 3C55 9 125 9 176 3" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/><path d="M24 8C65 11 115 11 156 8" stroke="var(--brand-terracotta)" strokeWidth="1.6" strokeLinecap="round"/></svg></span>
          <span className="brand-tagline">{design.brand.tagline}</span>
        </button>
        <div className="header-actions">{headerActions}</div>
      </header>

      <div className="location-search-wrap" style={{ marginBlock: `${design.sections.search.spacing}px` }}>
        <div className="search-table-row">
          {design.sections.search.enabled && <label className="search-box-inline"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.65" y2="16.65"/></svg><span className="sr-only">Search menu</span><input type="search" value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="Search menu..." autoComplete="off" /></label>}
          <div className="search-context-actions"><div className="table-heading-box" aria-label="Table Number"><h2 className="table-number-heading">{tableName || "Your Table"}</h2></div>{helpButton}</div>
        </div>
      </div>

      <main className="app-content">
        {design.sections.hero.enabled && !!banners.length && <section className="hero-carousel" id="heroCarousel" aria-label="Restaurant promotions" style={{ marginBlock: `${design.sections.hero.spacing}px` }} onTouchStart={(event) => { bannerTouchStart.current = event.touches[0]?.clientX ?? null; }} onTouchEnd={(event) => { const start = bannerTouchStart.current; const end = event.changedTouches[0]?.clientX; bannerTouchStart.current = null; if (start === null || end === undefined || Math.abs(end - start) < 40 || banners.length < 2) return; setActiveBanner((index) => (index + (end < start ? 1 : banners.length - 1)) % banners.length); }}>
          <div className="hero-slides" style={{ transform: `translateX(-${(activeBanner % banners.length) * 100}%)`, transitionDuration: reducedMotion ? "0ms" : undefined }}>
            {banners.map((banner, index) => <article key={banner.id} className={`hero-card ${index === 1 ? "hero-card-alt" : index > 1 ? "hero-card-maroon" : ""}`} style={{ background: banner.background, color: banner.textColor }}>
              <div className="hero-copy"><h1 className="hero-title" style={{ fontSize: `${design.typography.headingSize}px`, fontFamily: design.typography.headingFont === "system" ? "Oswald, sans-serif" : design.typography.headingFont, whiteSpace: "pre-line" }}>{banner.heading}</h1><p className="hero-subtitle" style={{ color: banner.textColor }}>{banner.description}</p>
                {banner.action !== "none" && <button className="hero-cta-btn" type="button" onClick={() => banner.action === "category" ? scrollToMenu(banner.category) : scrollToMenu()}>{banner.buttonText}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg></button>}
              </div><div className="hero-visual">{banner.imageUrl && <Image src={banner.imageUrl} alt="" width={162} height={162} unoptimized sizes="160px" style={{ objectFit: "cover", objectPosition: banner.imagePosition }} />}</div>
            </article>)}
          </div>
          {banners.length > 1 && <div className="hero-dots" role="tablist" aria-label="Promotions">{banners.map((banner, index) => <button key={banner.id} type="button" role="tab" className={`hero-dot ${activeBanner % banners.length === index ? "active" : ""}`} aria-label={`Show promotion ${index + 1}`} aria-selected={activeBanner % banners.length === index} onClick={() => setActiveBanner(index)} />)}</div>}
        </section>}

        {design.sections.categories.enabled && <nav className="category-strip" aria-label="Menu categories" style={{ marginBlock: `${design.sections.categories.spacing}px` }}>
          {categories.map((category) => <button type="button" key={category.id} className={`cat-tab ${activeCategory === category.id ? "active" : ""}`} aria-pressed={activeCategory === category.id} onClick={() => { setActiveCategory(category.id); onSelectCategory?.(category.isDeal ? "Deals" : category.id === "all" ? "All" : category.name); }}>
            <span className="cat-thumb">{category.imageUrl ? <Image src={category.imageUrl} alt="" width={44} height={44} unoptimized /> : <span aria-hidden="true">{category.icon}</span>}</span><span className="cat-label">{category.name}</span>
          </button>)}
        </nav>}

        {design.sections.products.enabled && <section id="menuSection" className="menu-section" style={{ marginBlock: `${design.sections.products.spacing}px` }}>
          <div className="section-header"><div><h2 className="section-title">{selectedCategory?.id === "all" ? design.brand.heroHeading : `Menu · ${selectedCategory?.name}`}</h2>{design.brand.heroDescription && <p className="menu-subtitle">{design.brand.heroDescription}</p>}</div>{activeCategory !== "all" && <button type="button" className="view-all-btn" onClick={() => { setActiveCategory("all"); onSelectCategory?.("All"); }}>Show All</button>}</div>
          <div className="dietary-pills" aria-label="Menu filters">
            <button type="button" className={`filter-chip ${quickFilter === "all" ? "active" : ""}`} aria-pressed={quickFilter === "all"} onClick={() => setQuickFilter("all")}>All</button>
            {items.some((item) => item.deal_id) && <button type="button" className={`filter-chip ${quickFilter === "deals" ? "active" : ""}`} aria-pressed={quickFilter === "deals"} onClick={() => { setQuickFilter(quickFilter === "deals" ? "all" : "deals"); setActiveCategory("all"); }}>Deals</button>}
            {items.some((item) => item.modifier_groups?.length || item.price_medium != null || item.price_large != null || item.price_xl != null) && <button type="button" className={`filter-chip ${quickFilter === "customizable" ? "active" : ""}`} aria-pressed={quickFilter === "customizable"} onClick={() => setQuickFilter(quickFilter === "customizable" ? "all" : "customizable")}>Customizable</button>}
          </div>
          <div className="menu-list">
            {groupedItems.map((group) => <div key={group.name || "all-products"} className="menu-category-block">{group.name && <h3 className="menu-category-heading">{group.name}</h3>}<div className="menu-boxes-grid">{group.items.map((item) => <ProductCard key={item.id} item={item} onOpen={() => onOpenItem(item)} onAdd={(source) => onQuickAdd(item, source)} />)}</div></div>)}
            {!shownItems.length && <div className="empty-cart-box"><div className="emoji">🌮</div><p>{search.trim() ? "No dishes match your search." : "No dishes in this category yet."}</p></div>}
          </div>
        </section>}
      </main>
    </div>
    </div>
  </div>;
}

function ProductCard({ item, onOpen, onAdd }: { item: TortillaMenuItem; onOpen: () => void; onAdd: (source: HTMLElement) => void }) {
  const price = item.deal_price ?? priceAfterDiscount(Number(item.price), item.discount_percentage);
  return <article className={`food-card ${!item.is_available ? "is-unavailable" : ""}`} role="button" tabIndex={0} aria-label={`View ${item.name} details`} onClick={onOpen} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(); } }}>
    {item.discount_percentage > 0 && <span className="hot-badge">{Math.round(item.discount_percentage)}% OFF</span>}
    <div className="food-card-img-wrap">{item.image_url ? <Image src={item.image_url} alt={item.name} fill unoptimized sizes="(max-width: 540px) 30vw, 150px" loading="lazy" /> : <span className="food-image-fallback" aria-hidden="true">🌮</span>}</div>
    <h3 className="food-card-title">{item.name}</h3><p className="food-card-description">{item.description}</p>
    <div className="food-card-bottom"><span className="food-card-price">{money(price)}</span>{!item.is_available && <span className="sold-out-badge">Sold out</span>}<button type="button" className="add-circle-btn" disabled={!item.is_available} aria-label={`Add ${item.name}`} onClick={(event) => { event.stopPropagation(); onAdd(event.currentTarget); }}>{item.is_available ? "+" : "×"}</button></div>
  </article>;
}
