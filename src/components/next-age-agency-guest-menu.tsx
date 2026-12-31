"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type WheelEvent } from "react";
import { createPortal } from "react-dom";
import type { TortillaMenuItem } from "@/components/tortilla-guest-menu";
import { priceAfterDiscount } from "@/lib/menu-pricing";
import { RestaurantBackground } from "@/components/glass-backdrop";
import { RESTAURANT_OS_BACKGROUND_IMAGE } from "@/lib/restaurant-background";
import { DEFAULT_ANTIGRAVITY_GUEST_MENU_DESIGN, type GuestMenuDesignConfig } from "@/lib/guest-menu-design";
import type { RestaurantTheme } from "@/lib/restaurant-themes";

type AgencyCategory = { id: string; name: string; image: string; icon?: string; customImage?: boolean; mapped?: boolean; sourceCategories?: string[] };
const assetRoot = "/guest-menu/next-age-agency/assets/";
const categoryImage = (name: string) => {
  const value = name.toLowerCase();
  if (/drink|beverage|coffee|juice/.test(value)) return `${assetRoot}drink.jpg`;
  if (/burrito|wrap/.test(value)) return `${assetRoot}burrito.jpg`;
  if (/bowl|rice/.test(value)) return `${assetRoot}bowl.jpg`;
  if (/noodle|pasta/.test(value)) return `${assetRoot}noodles.jpg`;
  if (/quesadilla|taco/.test(value)) return `${assetRoot}tacos.jpg`;
  return `${assetRoot}sides.jpg`;
};
const formatMoney = (amount: number) => `Rs ${Number(amount || 0).toLocaleString("en-PK")}`;

export default function NextAgeAgencyGuestMenu({
  items, restaurantName, restaurantLogoUrl, tagline, tableName, search, onSearchChange,
  onOpenItem, onQuickAdd, onQuickRemove, getCartQuantity, headerActions, helpButton, liveOrderPill, previewMode = false, design, theme,
}: {
  items: TortillaMenuItem[];
  restaurantName: string;
  restaurantLogoUrl: string;
  tagline: string;
  tableName: string;
  search: string;
  onSearchChange: (value: string) => void;
  onOpenItem: (item: TortillaMenuItem) => void;
  onQuickAdd: (item: TortillaMenuItem, source: HTMLElement) => void;
  onQuickRemove: (item: TortillaMenuItem) => void;
  getCartQuantity: (item: TortillaMenuItem) => number;
  headerActions: ReactNode;
  helpButton?: ReactNode;
  liveOrderPill?: ReactNode;
  previewMode?: boolean;
  design?: GuestMenuDesignConfig;
  theme?: RestaurantTheme | null;
}) {
  const categories = useMemo<AgencyCategory[]>(() => {
    const defaults = design?.categories.mappings || [];
    const sourceNames = [...new Set(items.filter((item) => !item.deal_id).map((item) => (item.guest_menu_source_category || item.category)?.trim()).filter(Boolean))];
    const dynamic = sourceNames.map((name) => {
      const matches = defaults.filter((entry) => entry.sourceCategories.some((source) => source.trim().toLocaleLowerCase() === name.toLocaleLowerCase()));
      const mapping = matches.find((entry) => entry.imageUrl) || matches[0];
      return { id: `category:${name}`, name, image: mapping?.imageUrl || categoryImage(name), icon: mapping?.icon, customImage: Boolean(mapping?.imageUrl), mapped: Boolean(mapping), sourceCategories: [name] };
    });
    const dealMapping = defaults.find((entry) => entry.id === "deals"); const dealChip: AgencyCategory[] = items.some((item) => item.deal_id) ? (dealMapping?.enabled === false ? [] : [{ id: "deals", name: dealMapping?.name || "Deals", image: dealMapping?.imageUrl || `${assetRoot}sides.jpg`, icon: dealMapping?.icon || "\u2605", mapped: true, customImage: Boolean(dealMapping?.imageUrl), sourceCategories: [] }]) : []; let result: AgencyCategory[] = [
      { id: "all", name: design?.categories.all.name || "All", image: design?.categories.all.imageUrl || `${assetRoot}noodles.jpg`, icon: design?.categories.all.icon, mapped: Boolean(design?.categories.all.icon && design.categories.all.icon !== "✦"), customImage: Boolean(design?.categories.all.imageUrl) }, ...dealChip, ...dynamic,
    ];
    if (design?.categories.order.length) {
      const order = design.categories.order.map((entry) => entry.toLocaleLowerCase());
      const orderKey = (c: AgencyCategory) => c.id === "deals" ? "deals" : (defaults.find((e) => e.sourceCategories.some((s) => s.trim().toLocaleLowerCase() === c.name.toLocaleLowerCase()))?.id ?? c.name).toLocaleLowerCase(); result = [result[0], ...result.slice(1).sort((a, b) => {
        const ai = (() => { const i = order.findIndex((entry) => entry === orderKey(a) || entry === a.id.toLocaleLowerCase() || entry === a.name.toLocaleLowerCase()); return i < 0 && a.id === "deals" ? -1 : i; })();
        const bi = (() => { const i = order.findIndex((entry) => entry === orderKey(b) || entry === b.id.toLocaleLowerCase() || entry === b.name.toLocaleLowerCase()); return i < 0 && b.id === "deals" ? -1 : i; })();
        return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi);
      })];
    }
    return result;
  }, [design, items]);
  const [activeCategory, setActiveCategory] = useState("all");
  const [activeFilter, setActiveFilter] = useState("all");
  const [sort, setSort] = useState("featured");
  const [filterOpen, setFilterOpen] = useState(false);
  const [previewFilterBounds, setPreviewFilterBounds] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; position: number } | null>(null);
  const [arcPosition, setArcPosition] = useState(0);
  const [dragged, setDragged] = useState(false);
  const wheelRef = useRef<HTMLDivElement>(null);
  const [wheelWidth, setWheelWidth] = useState(390);
  const wheelWidthRef = useRef(390);
  const q = search.trim().toLocaleLowerCase();
  const activeDesign = design || DEFAULT_ANTIGRAVITY_GUEST_MENU_DESIGN;
  const designDefaults = DEFAULT_ANTIGRAVITY_GUEST_MENU_DESIGN;
  useEffect(() => {
    if (!previewMode || !filterOpen) return;
    const frame = document.querySelector<HTMLElement>(".guest-menu-studio-preview-scroll");
    if (!frame) return;
    const updateBounds = () => {
      const rect = frame.getBoundingClientRect();
      setPreviewFilterBounds({ top: rect.top, left: rect.left, width: rect.width, height: rect.height });
    };
    const observer = new ResizeObserver(updateBounds);
    observer.observe(frame);
    window.addEventListener("resize", updateBounds);
    window.addEventListener("scroll", updateBounds, true);
    const frameId = window.requestAnimationFrame(updateBounds);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("resize", updateBounds);
      window.removeEventListener("scroll", updateBounds, true);
    };
  }, [filterOpen, previewMode]);
  const changed = <T,>(value: T, defaultValue: T) => value !== defaultValue;
  const customBannerRows = activeDesign.banners.filter((banner) => {
    const original = designDefaults.banners.find((entry) => entry.id === banner.id);
    return banner.enabled && (!original || ["heading", "description", "buttonText", "action", "category", "imageUrl", "imagePosition", "background", "textColor", "height"].some((key) => banner[key as keyof typeof banner] !== original[key as keyof typeof original]));
  });
  const visibleLogo = activeDesign.brand.logoVisible ? (activeDesign.brand.logoUrl || restaurantLogoUrl) : "";
  const rootStyle = {
    "--naa-grid-columns": activeDesign.products.columns || 2,
    ...((activeDesign.colors.page || theme?.background) ? { "--bg-page": activeDesign.colors.page || theme?.background, "--bg-canvas": activeDesign.colors.page || theme?.background } : {}),
    ...((activeDesign.colors.body || theme?.text) ? { "--text-body": activeDesign.colors.body || theme?.text } : {}),
    ...((activeDesign.colors.heading || theme?.text) ? { "--text-dark": activeDesign.colors.heading || theme?.text } : {}),
    ...((activeDesign.colors.muted || theme?.muted) ? { "--text-muted": activeDesign.colors.muted || theme?.muted } : {}),
    ...((activeDesign.colors.header || theme?.surface) ? { "--naa-header-bg": activeDesign.colors.header || theme?.surface } : {}),
    ...((activeDesign.colors.section || theme?.surface) ? { "--naa-section-bg": activeDesign.colors.section || theme?.surface } : {}),
    ...((activeDesign.colors.input || theme?.surfaceRaised) ? { "--naa-input-bg": activeDesign.colors.input || theme?.surfaceRaised } : {}),
    ...((activeDesign.colors.navigation || theme?.surfaceRaised) ? { "--naa-nav-bg": activeDesign.colors.navigation || theme?.surfaceRaised } : {}),
    ...((activeDesign.colors.button || theme?.button) ? { "--naa-button-bg": activeDesign.colors.button || theme?.button } : {}),
    ...((activeDesign.colors.buttonText || theme?.buttonText) ? { "--naa-button-text": activeDesign.colors.buttonText || theme?.buttonText } : {}),
    ...((activeDesign.colors.hero || theme?.primary) ? { "--naa-hero-highlight": activeDesign.colors.hero || theme?.primary } : {}),
    ...((activeDesign.colors.product || theme?.text) ? { "--naa-product-text": activeDesign.colors.product || theme?.text } : {}),
    ...((activeDesign.colors.price || activeDesign.colors.accent || theme?.accent) ? { "--naa-price-text": activeDesign.colors.price || activeDesign.colors.accent || theme?.accent } : {}),
    ...((activeDesign.colors.accent || theme?.accent) ? { "--accent-orange": activeDesign.colors.accent || theme?.accent, "--accent-orange-hover": activeDesign.colors.accent || theme?.hover || theme?.accent, "--accent-orange-soft": `${activeDesign.colors.accent || theme?.accent}22` } : {}),
    ...((activeDesign.colors.card || theme?.surfaceRaised) ? { "--bg-card": activeDesign.colors.card || theme?.surfaceRaised } : {}),
    ...((activeDesign.colors.border || theme?.border) ? { "--border-card": activeDesign.colors.border || theme?.border, "--border-subtle": activeDesign.colors.border || theme?.border } : {}),
    ...(changed(activeDesign.appearance.borderRadius, designDefaults.appearance.borderRadius) ? { "--radius-card": `${activeDesign.appearance.borderRadius}px`, "--radius-box": `${activeDesign.appearance.borderRadius}px` } : {}),
    ...(changed(activeDesign.appearance.shadow, designDefaults.appearance.shadow) ? { "--shadow-card": shadowValue(activeDesign.appearance.shadow), "--shadow-soft": shadowValue(activeDesign.appearance.shadow) } : {}),
    ...(changed(activeDesign.products.radius, designDefaults.products.radius) ? { "--naa-product-radius": `${activeDesign.products.radius}px` } : {}),
    ...(changed(activeDesign.products.spacing, designDefaults.products.spacing) ? { "--naa-product-gap": `${activeDesign.products.spacing}px` } : {}),
    ...(changed(activeDesign.products.shadow, designDefaults.products.shadow) ? { "--naa-product-shadow": shadowValue(activeDesign.products.shadow) } : {}),
    ...(changed(activeDesign.products.imageAspectRatio, designDefaults.products.imageAspectRatio) && activeDesign.products.imageAspectRatio !== "layout" ? { "--naa-product-image-ratio": activeDesign.products.imageAspectRatio } : {}),
    ...(changed(activeDesign.products.imageFit, designDefaults.products.imageFit) ? { "--naa-image-fit": activeDesign.products.imageFit } : {}),
    ...(changed(activeDesign.products.imagePosition, designDefaults.products.imagePosition) ? { "--naa-image-position": activeDesign.products.imagePosition } : {}),
    ...(changed(activeDesign.products.imageTreatment, designDefaults.products.imageTreatment) ? { "--naa-image-treatment": activeDesign.products.imageTreatment } : {}),
    ...(activeDesign.typography.headingFont !== designDefaults.typography.headingFont ? { "--naa-heading-font": activeDesign.typography.headingFont } : {}),
    ...(activeDesign.typography.bodyFont !== designDefaults.typography.bodyFont ? { "--naa-body-font": activeDesign.typography.bodyFont } : {}),
    ...(theme && theme.font !== "system" && activeDesign.typography.bodyFont === designDefaults.typography.bodyFont ? { "--naa-body-font": theme.font } : {}),
    ...(theme && theme.font !== "system" && activeDesign.typography.headingFont === designDefaults.typography.headingFont ? { "--naa-heading-font": theme.font } : {}),
    ...(changed(activeDesign.typography.headingSize, designDefaults.typography.headingSize) ? { "--naa-heading-size": `${activeDesign.typography.headingSize}px` } : {}),
    ...(changed(activeDesign.typography.sectionHeadingSize, designDefaults.typography.sectionHeadingSize) ? { "--naa-section-size": `${activeDesign.typography.sectionHeadingSize}px` } : {}),
    ...(changed(activeDesign.typography.productNameSize, designDefaults.typography.productNameSize) ? { "--naa-product-size": `${activeDesign.typography.productNameSize}px` } : {}),
    ...(changed(activeDesign.typography.descriptionSize, designDefaults.typography.descriptionSize) ? { "--naa-description-size": `${activeDesign.typography.descriptionSize}px` } : {}),
    ...(changed(activeDesign.typography.priceSize, designDefaults.typography.priceSize) ? { "--naa-price-size": `${activeDesign.typography.priceSize}px` } : {}),
    ...(changed(activeDesign.typography.weight, designDefaults.typography.weight) ? { "--naa-font-weight": activeDesign.typography.weight } : {}),
    ...(changed(activeDesign.typography.lineHeight, designDefaults.typography.lineHeight) ? { "--naa-line-height": activeDesign.typography.lineHeight } : {}),
    ...(changed(activeDesign.typography.letterSpacing, designDefaults.typography.letterSpacing) ? { "--naa-letter-spacing": `${activeDesign.typography.letterSpacing}px` } : {}),
    ...(changed(activeDesign.typography.alignment, designDefaults.typography.alignment) ? { "--naa-text-align": activeDesign.typography.alignment } : {}),
    ...(changed(activeDesign.appearance.sectionGap, designDefaults.appearance.sectionGap) ? { "--naa-section-gap": `${activeDesign.appearance.sectionGap}px` } : {}),
    ...(changed(activeDesign.appearance.animationStyle, designDefaults.appearance.animationStyle) ? { "--naa-motion-style": activeDesign.appearance.animationStyle } : {}),
  } as unknown as CSSProperties;
  const headerBackground = activeDesign.brand.headerBackground;
  const headerStyle: CSSProperties = headerBackground.imageUrl ? { backgroundImage: `linear-gradient(${hexWithAlpha(headerBackground.overlayColor, headerBackground.overlayMode === "none" ? 0 : headerBackground.overlayOpacity)}, ${hexWithAlpha(headerBackground.overlayColor, headerBackground.overlayMode === "none" ? 0 : headerBackground.overlayOpacity)}), url("${headerBackground.imageUrl}")`, backgroundSize: headerBackground.size, backgroundPosition: `${headerBackground.alignment} ${headerBackground.position}` } : {};
  const brandStyle: CSSProperties = { justifyContent: activeDesign.brand.logoAlignment === "center" ? "center" : undefined, ...(visibleLogo ? { "--naa-logo-width": `${Math.max(24, Math.round(38 * activeDesign.brand.logoWidth / designDefaults.brand.logoWidth))}px` } as CSSProperties : {}) };
  const heroHeadingCustom = activeDesign.brand.heroHeading !== designDefaults.brand.heroHeading;
  const heroDescriptionCustom = activeDesign.brand.heroDescription !== designDefaults.brand.heroDescription;
  const taglineCustom = activeDesign.brand.tagline !== designDefaults.brand.tagline;
  const categoriesEnabled = activeDesign.sections.categories.enabled;
  const searchEnabled = activeDesign.sections.search.enabled;
  const heroEnabled = activeDesign.sections.hero.enabled;
  const productsEnabled = activeDesign.sections.products.enabled;
  const sectionStyle = (id: "hero" | "categories" | "search" | "products"): CSSProperties => {
    const section = activeDesign.sections[id];
    return changed(section.spacing, designDefaults.sections[id].spacing) ? { marginBottom: `${section.spacing}px` } : {};
  };
  useEffect(() => {
    const wheel = wheelRef.current;
    if (!wheel) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width || 390;
      wheelWidthRef.current = width;
      setWheelWidth(width);
    });
    observer.observe(wheel);
    return () => observer.disconnect();
  }, []);
  const filtered = useMemo(() => {
    let result = items.filter((item) => {
      const selectedCategory = categories.find((category) => category.id === activeCategory);
      if (activeCategory === "deals") { if (!item.deal_id) return false; } else if (activeCategory !== "all" && selectedCategory) {
        if (selectedCategory.sourceCategories) {
          if (!selectedCategory.sourceCategories.some((source) => source.toLocaleLowerCase() === (item.guest_menu_source_category || item.category).toLocaleLowerCase())) return false;
        } else if (item.category.toLocaleLowerCase() !== activeCategory) return false;
      }
      if (activeFilter === "offers" && !(item.discount_percentage > 0 || item.deal_id)) return false;
      if (activeFilter === "customizable" && !item.modifier_groups?.length && item.price_medium == null && item.price_large == null && item.price_xl == null) return false;
      if (!item.is_available && !item.deal_id) return false; if (activeFilter === "available" && !item.is_available) return false;
      return !q || [item.name, item.description || "", item.category].some((part) => part.toLocaleLowerCase().includes(q));
    });
    if (sort === "price-asc") result = [...result].sort((a, b) => Number(a.deal_price ?? a.price) - Number(b.deal_price ?? b.price));
    if (sort === "price-desc") result = [...result].sort((a, b) => Number(b.deal_price ?? b.price) - Number(a.deal_price ?? a.price)); if (activeCategory === "all") result = [...result.filter((item) => !item.deal_id), ...result.filter((item) => item.deal_id)];
    return result;
  }, [activeCategory, activeFilter, categories, categoriesEnabled, items, q, sort]);

  const chooseCategory = (category: AgencyCategory, index: number) => {
    setActiveCategory(category.id);
    setArcPosition(index);
  };
  const closeFilter = () => {
    setFilterOpen(false);
    setPreviewFilterBounds(null);
  };
  const filterOverlayStyle = {
    position: "fixed" as const,
    ...(previewMode && previewFilterBounds ? {
      inset: "auto",
      left: previewFilterBounds.left,
      top: previewFilterBounds.top,
      width: previewFilterBounds.width,
      height: previewFilterBounds.height,
      right: "auto",
      bottom: "auto",
    } : { inset: 0 }),
    "--bg-surface": activeDesign.colors.section || theme?.surfaceRaised || "#f4f4f6",
    "--text-body": activeDesign.colors.body || theme?.text || "#55555b",
    "--text-dark": activeDesign.colors.heading || theme?.text || "#111113",
    "--naa-button-bg": activeDesign.colors.button || theme?.button || "#0f0f10",
    "--naa-button-text": activeDesign.colors.buttonText || theme?.buttonText || "#fff",
    "--shadow-float": "0 12px 30px rgba(17,17,19,.16)",
  } as unknown as CSSProperties;
  const filterDialog = filterOpen && (!previewMode || previewFilterBounds) ? (
    <div className="naa-filter-backdrop naa-filter-portal-backdrop" style={filterOverlayStyle} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeFilter(); }}>
      <section className="naa-filter-sheet" role="dialog" aria-modal="true" aria-labelledby="naa-filter-title">
        <div className="sheet-handle" />
        <div className="sheet-top-bar"><h3 id="naa-filter-title">Filter &amp; Sort</h3><button className="sheet-close-btn inline" type="button" onClick={closeFilter} aria-label="Close">×</button></div>
        <div className="filter-group"><div className="filter-group-label">Category</div><div className="filter-chips-grid">{categories.map((category, index) => <button key={category.id} type="button" className={`filter-chip${activeCategory === category.id ? " active" : ""}`} onClick={() => chooseCategory(category, index)}>{category.name}</button>)}</div></div>
        <div className="filter-group"><div className="filter-group-label">Menu preference</div><div className="filter-chips-grid">{[["all", "All dishes"], ["offers", "Offers"], ["customizable", "Customizable"], ["available", "Available"]].map(([value, label]) => <button key={value} type="button" className={`filter-chip${activeFilter === value ? " active" : ""}`} onClick={() => setActiveFilter(value)}>{label}</button>)}</div></div>
        <div className="filter-group"><div className="filter-group-label">Sort by</div><div className="filter-chips-grid">{[["featured", "Featured"], ["price-asc", "Price: Low to High"], ["price-desc", "Price: High to Low"]].map(([value, label]) => <button key={value} type="button" className={`filter-chip${sort === value ? " active" : ""}`} onClick={() => setSort(value)}>{label}</button>)}</div></div>
        <div className="filter-modal-actions"><button className="btn-secondary" type="button" onClick={() => { setActiveFilter("all"); setSort("featured"); setActiveCategory("all"); setArcPosition(0); }}>Reset</button><button className="btn-primary flex-1" type="button" onClick={closeFilter}>Show dishes</button></div>
      </section>
    </div>
  ) : null;
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    wheelWidthRef.current = event.currentTarget.clientWidth || wheelWidthRef.current;
    if (categories.length < 2) return;
    event.preventDefault();
    const step = Math.sign(Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY);
    const next = (Math.round(arcPosition) + step + categories.length) % categories.length;
    chooseCategory(categories[next], next);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    setDragStart({ x: event.clientX, position: arcPosition });
    wheelWidthRef.current = event.currentTarget.clientWidth || wheelWidthRef.current;
    setDragged(false);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragStart || categories.length < 2) return;
    const delta = event.clientX - dragStart.x;
    if (Math.abs(delta) > 5) setDragged(true);
    const pixelsPerItem = Math.max(66, Math.min(82, wheelWidthRef.current / 5.1));
    const fractional = dragStart.position - delta / pixelsPerItem;
    const center = ((Math.round(fractional) % categories.length) + categories.length) % categories.length;
    setArcPosition(fractional);
    setActiveCategory(categories[center]?.id || "all");
  };
  const onPointerUp = () => {
    if (!dragStart) return;
    const snapped = ((Math.round(arcPosition) % categories.length) + categories.length) % categories.length;
    setArcPosition(snapped);
    setActiveCategory(categories[snapped]?.id || "all");
    setDragStart(null);
    window.setTimeout(() => setDragged(false), 40);
  };
  const renderArcCategory = (category: AgencyCategory, index: number) => {
    const count = categories.length;
    let delta = index - arcPosition;
    delta = ((delta % count) + count) % count;
    if (delta > count / 2) delta -= count;
    const theta = delta * 0.42;
    const x = Math.sin(theta) * Math.max(150, Math.min(220, wheelWidth * 0.53));
    const y = 20 + (1 - Math.cos(theta)) * 128;
    const scale = Math.max(0.7, 1 - Math.abs(delta) * 0.085);
    const opacity = Math.abs(delta) > 2.15 ? Math.max(0, 1 - (Math.abs(delta) - 2.15) * 1.15) : Math.abs(delta) > 1.4 ? 1 - (Math.abs(delta) - 1.4) * 0.28 : 1;
    return <button type="button" key={category.id} className={`arc-cat-item${activeCategory === category.id ? " is-active" : ""}`} style={{ transform: `translate3d(calc(-50% + ${x}px), ${y}px, 0) scale(${scale})`, opacity, zIndex: Math.round(20 - Math.abs(delta) * 4), pointerEvents: opacity > .12 ? "auto" : "none" }} aria-label={category.name} aria-selected={activeCategory === category.id} role="option" onClick={() => { if (dragged) return; chooseCategory(category, index); }}>
      <span className="arc-cat-ring">{category.mapped && !category.customImage ? <span aria-hidden="true">{category.icon || "🌮"}</span> : <img src={category.image} alt="" loading="lazy" draggable={false} />}</span><span className="arc-cat-label">{category.name}</span>
    </button>;
  };

  return <div data-motion={activeDesign.appearance.animationEnabled ? activeDesign.appearance.animationStyle : "none"} data-image-treatment={activeDesign.products.imageTreatment} data-category-style={activeDesign.categories.style} className={`next-age-agency-menu has-page-background${previewMode ? " naa-preview" : ""}${headerBackground.imageUrl ? " has-header-background" : ""}`} style={rootStyle}>
    <RestaurantBackground imageUrl={activeDesign.pageBackground.imageUrl || RESTAURANT_OS_BACKGROUND_IMAGE} className={previewMode ? "naa-page-background naa-preview-background" : "naa-page-background"} />
    <div className="page-backdrop"><div className="app-shell" id="appShell">
      <header className="top-header">
        <button className={`brand-box${activeDesign.brand.logoAlignment === "center" ? " is-centered" : ""}`} style={{ ...headerStyle, ...brandStyle }} type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} aria-label={`${restaurantName} · Scroll to top`}>
          {visibleLogo && <img className="naa-brand-logo" src={visibleLogo} alt="" />}
          <span className="naa-brand-copy"><span className="brand-box-name">{restaurantName || "Restaurant"}</span>
          {taglineCustom && tagline && <span className="brand-box-tagline">{tagline}</span>}</span>
        </button>
        <span className="naa-table-context">{tableName || "Table"}</span>
        {liveOrderPill}
        <div className="header-actions">{headerActions}</div>
      </header>
      <main className="app-content" id="appContent">
        {heroEnabled && <section className="hero-heading-section" style={sectionStyle("hero")}><h1 className="hero-headline"><span className="headline-bold">{heroHeadingCustom ? activeDesign.brand.heroHeading : "Hungry?"}</span><span className="headline-soft">{heroDescriptionCustom ? activeDesign.brand.heroDescription : "Order & Eat."}</span></h1></section>}
        {customBannerRows.map((banner) => <section key={banner.id} className="naa-custom-promo" style={{ minHeight: `${banner.height}px`, background: banner.background, color: banner.textColor, ...(banner.imageUrl ? { backgroundImage: `linear-gradient(90deg, ${hexWithAlpha(banner.background, .94)}, ${hexWithAlpha(banner.background, .42)}), url("${banner.imageUrl}")`, backgroundPosition: banner.imagePosition } : {}) }}><div className="naa-custom-promo-copy"><h2>{banner.heading}</h2><p>{banner.description}</p>{banner.action !== "none" && <button type="button" onClick={() => { if (banner.action === "category" && banner.category) { const target = categories.find((category) => category.name.toLocaleLowerCase() === banner.category.toLocaleLowerCase()); if (target) chooseCategory(target, categories.indexOf(target)); } else if (banner.action === "menu") document.querySelector(".products-surface")?.scrollIntoView({ behavior: "smooth" }); }}>{banner.buttonText}</button>}</div></section>)}
        {searchEnabled && <section className="search-section" style={sectionStyle("search")}><div className="search-row">
          <label className="search-pill"><svg className="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7.5"/><line x1="20.5" y1="20.5" x2="16.5" y2="16.5"/></svg><span className="sr-only">Search menu</span><input type="search" value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="Search for fast food.." autoComplete="off" /></label>
          <div className="search-actions">
            <button className="filter-circle-btn" type="button" onClick={() => { setPreviewFilterBounds(null); setFilterOpen(true); }} aria-label="Filter and sort menu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="4" y1="8" x2="20" y2="8"/><circle cx="9" cy="8" r="2" fill="currentColor"/><line x1="4" y1="16" x2="20" y2="16"/><circle cx="15" cy="16" r="2" fill="currentColor"/></svg>{(activeFilter !== "all" || sort !== "featured" || activeCategory !== "all") && <span className="filter-active-dot" />}</button>
            {helpButton}
          </div>
        </div></section>}
        <section className="curved-catalog-section">
          {categoriesEnabled && <div className="arc-dome-wrap" style={sectionStyle("categories")}><div className="arc-dome-bg" aria-hidden="true"/><div ref={wheelRef} className={`arc-wheel${dragStart ? " is-dragging" : ""}`} role="listbox" aria-label="Food categories" tabIndex={0} onWheel={onWheel} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onKeyDown={(event) => { if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" || !categories.length) return; event.preventDefault(); const direction = event.key === "ArrowRight" ? 1 : -1; const next = ((Math.round(arcPosition) + direction) % categories.length + categories.length) % categories.length; chooseCategory(categories[next], next); }}>
            {categories.map((category, index) => renderArcCategory(category, index))}
          </div></div>}
          {productsEnabled && <div className="products-surface" style={sectionStyle("products")}>
            {(q || activeFilter !== "all" || sort !== "featured") && <div className="active-filter-bar"><span>{q ? `Search: “${search.trim()}”` : activeFilter === "all" ? "Filtered menu" : `Showing ${activeFilter}`}</span><button className="clear-filters-link" type="button" onClick={() => { onSearchChange(""); setActiveFilter("all"); setSort("featured"); }}>Clear</button></div>}
            <div className="menu-grid">
              {filtered.length ? filtered.map((item) => {
                const displayCategory = categories.find((category) => category.sourceCategories?.some((source) => source.toLocaleLowerCase() === (item.guest_menu_source_category || item.category).toLocaleLowerCase()))?.name;
                const presentedItem = displayCategory ? { ...item, category: displayCategory } : item;
                if (item.deal_id) return <AgencyDealCard key={item.id} item={presentedItem} quantity={getCartQuantity(item)} onOpen={() => onOpenItem(item)} onAdd={(source) => onQuickAdd(item, source)} onRemove={() => onQuickRemove(item)} />; return <AgencyProductCard key={item.id} item={presentedItem} quantity={getCartQuantity(item)} onOpen={() => onOpenItem(item)} onAdd={(source) => onQuickAdd(item, source)} onRemove={() => onQuickRemove(item)} />;
              }) : <div className="empty-state-box"><div className="emoji">🍽️</div><h3>No dishes found</h3><p>Try another category or search.</p><button className="btn-primary" type="button" onClick={() => { onSearchChange(""); setActiveCategory("all"); setArcPosition(0); setActiveFilter("all"); }}>Show all dishes</button></div>}
            </div>
          </div>}
        </section>
      </main>
      {filterDialog && typeof document !== "undefined" ? createPortal(filterDialog, document.body) : filterDialog}
    </div></div>
  </div>;
}

function AgencyDealCard({ item, quantity, onOpen, onAdd, onRemove }: { item: TortillaMenuItem; quantity: number; onOpen: () => void; onAdd: (source: HTMLElement) => void; onRemove: () => void }) { const original = Number(item.price || 0); const price = Number(item.deal_price ?? priceAfterDiscount(original, item.discount_percentage)); const saving = original > price ? Math.round(((original - price) / original) * 100) : 0; return <article className="naa-deal-card" aria-label={`${item.name}, deal, ${formatMoney(price)}`}><button type="button" className="naa-deal-open" onClick={onOpen} aria-label={`View ${item.name} deal details`}><span className="naa-deal-media">{item.image_url ? <img src={item.image_url} alt={item.name} loading="lazy" /> : <span className="naa-deal-media-fallback" aria-hidden="true">%</span>}</span><span className="naa-deal-copy"><span className="naa-deal-tag">{saving > 0 ? `Deal - ${saving}% off` : "Deal"}</span><span className="naa-deal-title">{item.name}</span><span className="naa-deal-items">{item.description}</span></span></button><div className="naa-deal-bottom"><span className="naa-deal-prices">{original > price && <span className="naa-deal-old">{formatMoney(original)}</span>}<span className="naa-deal-price">{formatMoney(price)}</span></span>{quantity > 0 ? <button className="card-action-btn is-remove" type="button" onClick={onRemove} aria-label={`Remove one ${item.name}`}>&minus;<span className="card-qty-tag">{quantity}</span></button> : <button className="card-action-btn is-add" type="button" disabled={!item.is_available} onClick={(event) => { event.stopPropagation(); onAdd(event.currentTarget); }} aria-label={`Add ${item.name}`}>{item.is_available ? "+" : "x"}</button>}</div></article>; } function AgencyProductCard({ item, quantity, onOpen, onAdd, onRemove }: { item: TortillaMenuItem; quantity: number; onOpen: () => void; onAdd: (source: HTMLElement) => void; onRemove: () => void }) {
  const original = Number(item.price || 0);
  const price = Number(item.deal_price ?? priceAfterDiscount(original, item.discount_percentage));
  return <article className="food-card" aria-label={`${item.name}, ${formatMoney(price)}`}>
    <button type="button" className="naa-card-open" onClick={onOpen} aria-label={`View ${item.name} details`}>
      <ProductCardImage src={item.image_url || `${assetRoot}quesadilla.svg`} alt={item.name} />
      <span className="discount-slot">{item.discount_percentage > 0 && <span className="discount-badge">-{Math.round(item.discount_percentage)}%</span>}</span>
      <span className="food-title">{item.name}</span><span className="food-subtitle">{item.description || item.category}</span>
    </button>
    <div className="food-card-bottom"><span className="food-price"><span className="currency">Rs</span><span className="amount">{price.toLocaleString("en-PK")}</span></span>
      {quantity > 0 ? <button className="card-action-btn is-remove" type="button" onClick={onRemove} aria-label={`Remove one ${item.name}`}>−<span className="card-qty-tag">{quantity}</span></button> : <button className="card-action-btn is-add" type="button" disabled={!item.is_available} onClick={(event) => { event.stopPropagation(); onAdd(event.currentTarget); }} aria-label={`Add ${item.name}`}>{item.is_available ? "+" : "×"}</button>}
    </div>
  </article>;
}

function ProductCardImage({ src, alt }: { src: string; alt: string }) {
  const imageRef = useRef<HTMLImageElement>(null);
  const [transparent, setTransparent] = useState(false);
  const [corsFallback, setCorsFallback] = useState(false);

  const detectTransparency = () => {
    const image = imageRef.current;
    if (!image?.naturalWidth || !image.naturalHeight) return;
    try {
      // Check actual alpha data on a tiny sample; file extensions do not determine cutout treatment.
      const canvas = document.createElement("canvas");
      canvas.width = 48;
      canvas.height = 48;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let transparentPixels = 0;
      for (let index = 3; index < pixels.length; index += 4) {
        if (pixels[index] < 245) transparentPixels++;
      }
      setTransparent(transparentPixels / (canvas.width * canvas.height) > 0.03);
    } catch {
      // Cross-origin assets without canvas read permission keep their normal photo crop.
      setTransparent(false);
    }
  };

  return <span className="food-img-wrap"><img key={corsFallback ? "no-cors" : "cors"} ref={imageRef} crossOrigin={corsFallback ? undefined : "anonymous"} src={src} alt={alt} loading="lazy" onLoad={detectTransparency} onError={() => { if (!corsFallback) setCorsFallback(true); }} className={transparent ? "is-cutout" : undefined} /></span>;
}

function hexWithAlpha(color: string, opacity: number) {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) return `rgba(0,0,0,${opacity})`;
  const value = Number.parseInt(match[1], 16);
  return `rgba(${value >> 16},${(value >> 8) & 255},${value & 255},${Math.max(0, Math.min(1, opacity))})`;
}

function shadowValue(value: "none" | "soft" | "raised") {
  if (value === "none") return "none";
  return value === "raised" ? "0 12px 30px rgba(17,17,19,.14)" : "0 6px 18px rgba(17,17,19,.07)";
}
