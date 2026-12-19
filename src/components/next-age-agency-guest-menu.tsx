"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode, type WheelEvent } from "react";
import type { TortillaMenuItem } from "@/components/tortilla-guest-menu";
import { priceAfterDiscount } from "@/lib/menu-pricing";

type AgencyCategory = { id: string; name: string; image: string };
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
  onOpenItem, onQuickAdd, onQuickRemove, getCartQuantity, headerActions, liveOrderPill, previewMode = false,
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
  liveOrderPill?: ReactNode;
  previewMode?: boolean;
}) {
  const categories = useMemo<AgencyCategory[]>(() => [
    { id: "all", name: "All", image: `${assetRoot}noodles.jpg` },
    ...[...new Set(items.filter((item) => !item.deal_id).map((item) => item.category?.trim()).filter(Boolean))]
      .map((name) => ({ id: name.toLocaleLowerCase(), name, image: categoryImage(name) })),
  ], [items]);
  const [activeCategory, setActiveCategory] = useState("all");
  const [activeFilter, setActiveFilter] = useState("all");
  const [sort, setSort] = useState("featured");
  const [filterOpen, setFilterOpen] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; position: number } | null>(null);
  const [arcPosition, setArcPosition] = useState(0);
  const [dragged, setDragged] = useState(false);
  const wheelRef = useRef<HTMLDivElement>(null);
  const [wheelWidth, setWheelWidth] = useState(390);
  const wheelWidthRef = useRef(390);
  const q = search.trim().toLocaleLowerCase();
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
      if (activeCategory !== "all" && item.category.toLocaleLowerCase() !== activeCategory) return false;
      if (activeFilter === "offers" && !(item.discount_percentage > 0 || item.deal_id)) return false;
      if (activeFilter === "customizable" && !item.modifier_groups?.length && item.price_medium == null && item.price_large == null && item.price_xl == null) return false;
      if (activeFilter === "available" && !item.is_available) return false;
      return !q || [item.name, item.description || "", item.category].some((part) => part.toLocaleLowerCase().includes(q));
    });
    if (sort === "price-asc") result = [...result].sort((a, b) => Number(a.deal_price ?? a.price) - Number(b.deal_price ?? b.price));
    if (sort === "price-desc") result = [...result].sort((a, b) => Number(b.deal_price ?? b.price) - Number(a.deal_price ?? a.price));
    return result;
  }, [activeCategory, activeFilter, items, q, sort]);

  const chooseCategory = (category: AgencyCategory, index: number) => {
    setActiveCategory(category.id);
    setArcPosition(index);
  };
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
      <span className="arc-cat-ring"><img src={category.image} alt="" loading="lazy" draggable={false} /></span><span className="arc-cat-label">{category.name}</span>
    </button>;
  };

  return <div className={`next-age-agency-menu${previewMode ? " naa-preview" : ""}`}>
    <div className="page-backdrop"><div className="app-shell" id="appShell">
      <header className="top-header">
        <button className="brand-box" type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} aria-label={`${restaurantName} · ${tableName} · Scroll to top`}>
          {restaurantLogoUrl && <img className="naa-brand-logo" src={restaurantLogoUrl} alt="" />}
          <span className="naa-brand-copy"><span className="brand-box-name">{restaurantName || "Restaurant"}</span>
          <span className="brand-box-table">{tableName || "Table"}</span>
          {tagline && <span className="brand-box-tagline">{tagline}</span>}</span>
        </button>
        <div className="header-actions">{headerActions}</div>
      </header>
      <main className="app-content" id="appContent">
        <section className="hero-heading-section"><h1 className="hero-headline"><span className="headline-bold">Hungry?</span><span className="headline-soft">Order &amp; Eat.</span></h1></section>
        <section className="search-section"><div className="search-row">
          <label className="search-pill"><svg className="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7.5"/><line x1="20.5" y1="20.5" x2="16.5" y2="16.5"/></svg><span className="sr-only">Search menu</span><input type="search" value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="Search for fast food.." autoComplete="off" /></label>
          <button className="filter-circle-btn" type="button" onClick={() => setFilterOpen(true)} aria-label="Filter and sort menu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="4" y1="8" x2="20" y2="8"/><circle cx="9" cy="8" r="2" fill="currentColor"/><line x1="4" y1="16" x2="20" y2="16"/><circle cx="15" cy="16" r="2" fill="currentColor"/></svg>{(activeFilter !== "all" || sort !== "featured") && <span className="filter-active-dot" />}</button>
        </div></section>
        <section className="curved-catalog-section">
          <div className="arc-dome-wrap"><div className="arc-dome-bg" aria-hidden="true"/><div ref={wheelRef} className={`arc-wheel${dragStart ? " is-dragging" : ""}`} role="listbox" aria-label="Food categories" tabIndex={0} onWheel={onWheel} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onKeyDown={(event) => { if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" || !categories.length) return; event.preventDefault(); const direction = event.key === "ArrowRight" ? 1 : -1; const next = ((Math.round(arcPosition) + direction) % categories.length + categories.length) % categories.length; chooseCategory(categories[next], next); }}>
            {categories.map((category, index) => renderArcCategory(category, index))}
          </div></div>
          <div className="products-surface">
            {(q || activeFilter !== "all" || sort !== "featured") && <div className="active-filter-bar"><span>{q ? `Search: “${search.trim()}”` : activeFilter === "all" ? "Filtered menu" : `Showing ${activeFilter}`}</span><button className="clear-filters-link" type="button" onClick={() => { onSearchChange(""); setActiveFilter("all"); setSort("featured"); }}>Clear</button></div>}
            <div className="menu-grid">
              {filtered.length ? filtered.map((item) => <AgencyProductCard key={item.id} item={item} quantity={getCartQuantity(item)} onOpen={() => onOpenItem(item)} onAdd={(source) => onQuickAdd(item, source)} onRemove={() => onQuickRemove(item)} />) : <div className="empty-state-box"><div className="emoji">🍽️</div><h3>No dishes found</h3><p>Try another category or search.</p><button className="btn-primary" type="button" onClick={() => { onSearchChange(""); setActiveCategory("all"); setArcPosition(0); setActiveFilter("all"); }}>Show all dishes</button></div>}
            </div>
          </div>
        </section>
      </main>
      {liveOrderPill}
      {filterOpen && <div className="naa-filter-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setFilterOpen(false); }}><section className="naa-filter-sheet" role="dialog" aria-modal="true" aria-labelledby="naa-filter-title"><div className="sheet-handle"/><div className="sheet-top-bar"><h3 id="naa-filter-title">Filter &amp; Sort</h3><button className="sheet-close-btn inline" type="button" onClick={() => setFilterOpen(false)} aria-label="Close">×</button></div><div className="filter-group"><div className="filter-group-label">Menu preference</div><div className="filter-chips-grid">{[["all", "All dishes"], ["offers", "Offers"], ["customizable", "Customizable"], ["available", "Available"]].map(([value, label]) => <button key={value} type="button" className={`filter-chip${activeFilter === value ? " active" : ""}`} onClick={() => setActiveFilter(value)}>{label}</button>)}</div></div><div className="filter-group"><div className="filter-group-label">Sort by</div><div className="filter-chips-grid">{[["featured", "Featured"], ["price-asc", "Price: Low to High"], ["price-desc", "Price: High to Low"]].map(([value, label]) => <button key={value} type="button" className={`filter-chip${sort === value ? " active" : ""}`} onClick={() => setSort(value)}>{label}</button>)}</div></div><div className="filter-modal-actions"><button className="btn-secondary" type="button" onClick={() => { setActiveFilter("all"); setSort("featured"); }}>Reset</button><button className="btn-primary flex-1" type="button" onClick={() => setFilterOpen(false)}>Show dishes</button></div></section></div>}
    </div></div>
  </div>;
}

function AgencyProductCard({ item, quantity, onOpen, onAdd, onRemove }: { item: TortillaMenuItem; quantity: number; onOpen: () => void; onAdd: (source: HTMLElement) => void; onRemove: () => void }) {
  const original = Number(item.price || 0);
  const price = Number(item.deal_price ?? priceAfterDiscount(original, item.discount_percentage));
  return <article className="food-card" aria-label={`${item.name}, ${formatMoney(price)}`}>
    <button type="button" className="naa-card-open" onClick={onOpen} aria-label={`View ${item.name} details`}>
      <span className="food-img-wrap">{item.image_url ? <img src={item.image_url} alt={item.name} loading="lazy" /> : <img src={`${assetRoot}quesadilla.svg`} alt="" loading="lazy" />}</span>
      <span className="discount-slot">{item.discount_percentage > 0 && <span className="discount-badge">-{Math.round(item.discount_percentage)}%</span>}</span>
      <span className="food-title">{item.name}</span><span className="food-subtitle">{item.description || item.category}</span>
    </button>
    <div className="food-card-bottom"><span className="food-price"><span className="currency">Rs</span><span className="amount">{price.toLocaleString("en-PK")}</span></span>
      {quantity > 0 ? <button className="card-action-btn is-remove" type="button" onClick={onRemove} aria-label={`Remove one ${item.name}`}>−<span className="card-qty-tag">{quantity}</span></button> : <button className="card-action-btn is-add" type="button" disabled={!item.is_available} onClick={(event) => { event.stopPropagation(); onAdd(event.currentTarget); }} aria-label={`Add ${item.name}`}>{item.is_available ? "+" : "×"}</button>}
    </div>
  </article>;
}
