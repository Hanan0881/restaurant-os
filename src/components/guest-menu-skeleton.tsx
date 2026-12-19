import { ANTIGRAVITY_GUEST_MENU_LAYOUT_ID, type GuestMenuLayoutId } from "@/lib/guest-menu-layouts";
import "@/app/guest-menu-skeleton.css";

export default function GuestMenuSkeleton({ layout, columns = 2 }: { layout?: GuestMenuLayoutId; columns?: 2 | 3 | 4 }) {
  if (!layout) return <div className="guest-neutral-loading" aria-busy="true"><span role="status" className="sr-only">Loading restaurant menu…</span></div>;
  const agency = layout === ANTIGRAVITY_GUEST_MENU_LAYOUT_ID;
  return <div className={`guest-skeleton ${agency ? "is-agency" : "is-tortilla"}`} aria-busy="true" aria-label="Loading restaurant menu">
    <span className="sr-only" role="status">Loading restaurant menu…</span>
    <div className="gs-inner" aria-hidden="true">
      <div className="gs-brand"><span className="gs-shape gs-logo" /><div><span className="gs-shape gs-name" /><span className="gs-shape gs-caption" /></div><span className="gs-shape gs-action" /></div>
      {agency ? <div className="gs-heading"><span className="gs-shape gs-name" /><span className="gs-shape gs-search" /></div>
        : <><div className="gs-shape gs-search" /><div className="gs-banner"><div><span className="gs-shape gs-name" /><span className="gs-shape gs-caption" /><span className="gs-shape gs-action" /></div><span className="gs-shape gs-banner-image" /></div></>}
      <div className="gs-categories">{Array.from({ length: 5 }, (_, i) => <div key={i}><span className="gs-shape gs-category-image" /><span className="gs-shape gs-caption" /></div>)}</div>
      <div className="gs-section"><span className="gs-shape gs-name" /><span className="gs-shape gs-caption" /></div>
      <div className="gs-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>{Array.from({ length: columns * 3 }, (_, i) => <div className="gs-card" key={i}>
        <span className="gs-shape gs-product-image" /><span className="gs-shape gs-title" /><span className="gs-shape gs-caption" />
        <div className="gs-card-bottom"><span className="gs-shape gs-price" /><span className="gs-shape gs-add" /></div>
      </div>)}</div>
    </div>
  </div>;
}
