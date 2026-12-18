/* ==========================================================================
   TORTILLA QR DIGITAL MENU — Website & In-App WebView Logic
   ========================================================================== */

const CONFIG = {
  brandName: 'TORTILLA',
  currency: '£' // Change to 'Rs ', '$', etc. as needed
};

const CATEGORIES = [
  { id: 'burritos', name: 'Burritos', img: 'assets/burrito.jpg' },
  { id: 'tacos', name: 'Tacos', img: 'assets/tacos.jpg' },
  { id: 'bowls', name: 'Bowls', img: 'assets/bowl.jpg' },
  { id: 'quesadillas', name: 'Quesadillas', img: 'assets/quesadilla.svg' },
  { id: 'sides', name: 'Sides', img: 'assets/sides.jpg' },
  { id: 'drinks', name: 'Drinks', img: 'assets/drink.jpg' }
];

const MENU_ITEMS = [
  {
    id: 'cal-chicken-burrito',
    name: 'Chicken California Burrito',
    category: 'burritos',
    price: 8.75,
    calories: '740 kcal',
    img: 'assets/burrito.jpg',
    desc: 'Chargrilled chicken, seasoned cilantro rice, black beans, smashed guacamole, Monterey Jack & pico de gallo.',
    popular: true,
    hot: true,
    vegan: false
  },
  {
    id: 'carnitas-burrito',
    name: 'Slow-Cooked Pork Burrito',
    category: 'burritos',
    price: 9.15,
    calories: '810 kcal',
    img: 'assets/burrito.jpg',
    desc: 'Tender 8-hour braised carnitas pork, pinto beans, roasted tomato salsa, sour cream & Monterey Jack.',
    popular: false,
    hot: false,
    vegan: false
  },
  {
    id: 'barbacoa-burrito',
    name: 'Smoky Beef Barbacoa Burrito',
    category: 'burritos',
    price: 9.45,
    calories: '790 kcal',
    img: 'assets/hero-burrito.jpg',
    desc: 'Slow-braised beef barbacoa wrapped with cilantro rice, black beans, queso & charred corn salsa.',
    popular: true,
    hot: true,
    vegan: false
  },
  {
    id: 'spicy-chicken-tacos',
    name: 'Spicy Chicken Tacos',
    category: 'tacos',
    price: 7.25,
    calories: '520 kcal',
    img: 'assets/tacos.jpg',
    desc: 'Two warm soft corn tortillas loaded with chipotle chicken, black beans, jalapeño salsa & fresh cilantro.',
    popular: true,
    hot: true,
    vegan: false
  },
  {
    id: 'baja-birria-tacos',
    name: 'Smoky Beef Birria Tacos (3 pcs)',
    category: 'tacos',
    price: 8.95,
    calories: '640 kcal',
    img: 'assets/tacos.jpg',
    desc: 'Slow-braised spiced beef brisket, melted cheese, fresh onion, cilantro & rich dipping consommé.',
    popular: false,
    hot: true,
    vegan: false
  },
  {
    id: 'baja-vegan-tacos',
    name: 'Roasted Corn & Avocado Tacos',
    category: 'tacos',
    price: 7.10,
    calories: '460 kcal',
    img: 'assets/tacos.jpg',
    desc: 'Two warm corn tortillas with charred sweetcorn, black beans, smashed avocado & lime pico.',
    popular: false,
    hot: false,
    vegan: true
  },
  {
    id: 'korean-bbq-bowl',
    name: 'Korean BBQ Chicken Bowl',
    category: 'bowls',
    price: 8.25,
    calories: '610 kcal',
    img: 'assets/bowl.jpg',
    desc: 'Sweet & smoky glazed chicken over lime rice, charred sweetcorn, black beans, scallions & sesame.',
    popular: true,
    hot: false,
    vegan: false
  },
  {
    id: 'vegan-chili-bowl',
    name: 'Vegan Baja Jackfruit Bowl',
    category: 'bowls',
    price: 7.95,
    calories: '490 kcal',
    img: 'assets/bowl.jpg',
    desc: 'Slow-roasted spiced jackfruit & three-bean chili with lime rice, guacamole & pickled red onions.',
    popular: false,
    hot: false,
    vegan: true
  },
  {
    id: 'chipotle-steak-bowl',
    name: 'Chipotle Steak Burrito Bowl',
    category: 'bowls',
    price: 9.50,
    calories: '670 kcal',
    img: 'assets/bowl.jpg',
    desc: 'Seared barbacoa steak over cilantro rice, black beans, roasted peppers, sour cream & salsa.',
    popular: true,
    hot: true,
    vegan: false
  },
  {
    id: 'melted-quesadilla',
    name: 'Grilled Cheese & Chicken Quesadilla',
    category: 'quesadillas',
    price: 7.65,
    calories: '650 kcal',
    img: 'assets/quesadilla.svg',
    desc: 'Toasted flour tortilla stuffed with melted cheddar, Monterey Jack, grilled chicken & smoky chipotle mayo.',
    popular: true,
    hot: false,
    vegan: false
  },
  {
    id: 'vegan-quesadilla',
    name: 'Charred Corn & Bean Quesadilla',
    category: 'quesadillas',
    price: 7.10,
    calories: '540 kcal',
    img: 'assets/quesadilla.svg',
    desc: 'Crispy grilled tortilla filled with plant-based cheese, roasted peppers, black beans & sweetcorn salsa.',
    popular: false,
    hot: false,
    vegan: true
  },
  {
    id: 'spicy-beef-quesadilla',
    name: 'Fiery Beef & Jalapeño Quesadilla',
    category: 'quesadillas',
    price: 8.35,
    calories: '710 kcal',
    img: 'assets/quesadilla.svg',
    desc: 'Golden folded tortilla packed with spiced beef, pickled jalapeños, melted Jack cheese & salsa.',
    popular: false,
    hot: true,
    vegan: false
  },
  {
    id: 'chips-guac',
    name: 'Tortilla Chips & Fresh Guacamole',
    category: 'sides',
    price: 4.25,
    calories: '360 kcal',
    img: 'assets/sides.jpg',
    desc: 'Hand-cooked salted corn tortilla chips served with smashed Hass avocado, lime & pico de gallo.',
    popular: true,
    hot: false,
    vegan: true
  },
  {
    id: 'loaded-nachos',
    name: 'Warm Queso & Jalapeño Nachos',
    category: 'sides',
    price: 5.50,
    calories: '480 kcal',
    img: 'assets/sides.jpg',
    desc: 'Crunchy tortilla chips smothered in warm melted queso, black beans, sour cream & pickled jalapeños.',
    popular: false,
    hot: true,
    vegan: false
  },
  {
    id: 'chips-salsa-roja',
    name: 'Crispy Chips & Roasted Salsa',
    category: 'sides',
    price: 3.45,
    calories: '290 kcal',
    img: 'assets/sides.jpg',
    desc: 'Warm salted corn tortilla chips served with fire-roasted tomato & habanero house salsa.',
    popular: false,
    hot: true,
    vegan: true
  },
  {
    id: 'hibiscus-agua',
    name: 'Strawberry Hibiscus Agua Fresca',
    category: 'drinks',
    price: 3.45,
    calories: '110 kcal',
    img: 'assets/drink.jpg',
    desc: 'Chilled house-brewed hibiscus flower & crushed strawberry refresher served over crushed ice.',
    popular: true,
    hot: false,
    vegan: true
  },
  {
    id: 'lime-mint-cooler',
    name: 'California Lime & Mint Cooler',
    category: 'drinks',
    price: 3.25,
    calories: '95 kcal',
    img: 'assets/drink.jpg',
    desc: 'Zesty freshly squeezed lime, agave nectar, muddled mint & sparkling water over ice.',
    popular: false,
    hot: false,
    vegan: true
  },
  {
    id: 'spicy-mango-fizz',
    name: 'Chili Mango Agua Fresca',
    category: 'drinks',
    price: 3.65,
    calories: '125 kcal',
    img: 'assets/drink.jpg',
    desc: 'Sweet Alphonso mango juice shaken with a hint of Tajín chili lime & crushed ice.',
    popular: true,
    hot: true,
    vegan: true
  }
];

const PROTEINS = [
  { id: 'chicken', label: 'Grilled Chicken', delta: 0 },
  { id: 'beef', label: 'Barbacoa Beef', delta: 0.75 },
  { id: 'pork', label: 'Pork Carnitas', delta: 0.50 },
  { id: 'vegan', label: 'Vegan Chili', delta: 0 }
];

const SPICE_LEVELS = ['Mild', 'Medium', 'Hot 🔥', 'Extra Fiery'];

const EXTRAS = [
  { id: 'guac', label: 'Smashed Guacamole', price: 1.50 },
  { id: 'queso', label: 'Warm Melted Queso', price: 1.25 },
  { id: 'double', label: 'Double Filling', price: 2.50 },
  { id: 'jalapeno', label: 'Pickled Jalapeños', price: 0.50 }
];

const HELP_OPTIONS = [
  { id: 'waiter', icon: '🙋', title: 'Call Waiter', sub: 'Send a staff member to your table' },
  { id: 'napkins', icon: '🧻', title: 'Napkins', sub: 'Bring fresh paper napkins' },
  { id: 'bill', icon: '🧾', title: 'Bill', sub: 'Request bill or card machine' },
  { id: 'clean', icon: '✨', title: 'Clean Table', sub: 'Wipe & clear used plates' },
  { id: 'water', icon: '💧', title: 'Water & Glasses', sub: 'Chilled drinking water for table' },
  { id: 'cutlery', icon: '🍴', title: 'Extra Cutlery & Sauce', sub: 'Forks, spoons & extra hot sauce' }
];

const PROMO_CODES = {
  FRESH10: { code: 'FRESH10', type: 'percent', value: 10, min: 0 },
  TACO5: { code: 'TACO5', type: 'fixed', value: 2.00, min: 10 },
  GUACFREE: { code: 'GUACFREE', type: 'fixed', value: 1.50, min: 8 }
};

// ==========================================================================
// Application State (Persisted in localStorage)
// ==========================================================================
const STORAGE_KEY = 'tortilla_qr_web_v2';

const state = loadState();
let currentSlide = 0;
let slideTimer = null;
let modalContext = { item: null, protein: 'chicken', spice: 'Medium', extras: [], qty: 1 };
let orderProgressTimer = null;

function loadState() {
  const defaults = {
    selectedCategory: 'all',
    dietaryFilter: 'all',
    searchQuery: '',
    tableNum: '1',
    cart: [],
    promoCode: null,
    orders: [],
    helpRequests: []
  };

  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    const merged = { ...defaults, ...saved };

    // Automatically pick up Table Number from QR URL (e.g. ?table=2)
    const params = new URLSearchParams(window.location.search);
    if (params.get('table')) {
      const parsed = String(parseInt(params.get('table'), 10) || params.get('table')).trim();
      if (parsed) merged.tableNum = parsed;
    }
    return merged;
  } catch {
    return defaults;
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

function formatMoney(amount) {
  return `${CONFIG.currency}${Number(amount).toFixed(2)}`;
}

// ==========================================================================
// Initialization
// ==========================================================================
document.addEventListener('DOMContentLoaded', () => {
  renderTableDisplay();
  renderCategoryStrip();
  renderMenu();
  updateFloatingCart();
  initHeroCarousel();
  initEventListeners();
  syncLiveOrderPill();
});

function initEventListeners() {
  // Always-visible Live Search Filter
  const searchInput = document.getElementById('menuSearchInput');
  const clearSearchBtn = document.getElementById('clearSearchBtn');

  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value.trim().toLowerCase();
    clearSearchBtn.toggleAttribute('hidden', !e.target.value);
    renderMenu();
  });

  clearSearchBtn.addEventListener('click', () => {
    state.searchQuery = '';
    searchInput.value = '';
    clearSearchBtn.setAttribute('hidden', '');
    searchInput.focus();
    renderMenu();
  });

  // Dietary chips
  document.querySelectorAll('#dietaryFilters .filter-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#dietaryFilters .filter-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.dietaryFilter = chip.dataset.filter;
      renderMenu();
    });
  });

  // Help Modal Trigger
  document.getElementById('helpBtn').addEventListener('click', openHelpModal);

  // Backdrop click-to-close
  [
    ['itemModalBackdrop', closeItemModal],
    ['cartBackdrop', closeCartDrawer],
    ['helpBackdrop', closeHelpModal],
    ['orderStatusBackdrop', closeOrderStatusModal]
  ].forEach(([id, closeFn]) => {
    const el = document.getElementById(id);
    el.addEventListener('click', (e) => {
      if (e.target === el) closeFn();
    });
  });

  // Item Modal quantity controls
  document.getElementById('modalQtyMinus').addEventListener('click', () => {
    if (modalContext.qty > 1) {
      modalContext.qty--;
      updateModalPricing();
    }
  });

  document.getElementById('modalQtyPlus').addEventListener('click', () => {
    modalContext.qty++;
    updateModalPricing();
  });

  document.getElementById('modalAddToCartBtn').addEventListener('click', confirmModalAddToCart);
}

// ==========================================================================
// Hero Carousel (Auto-play + Touch Swipe + Dots)
// ==========================================================================
function initHeroCarousel() {
  const carousel = document.getElementById('heroCarousel');
  const dots = document.querySelectorAll('#heroDots .hero-dot');

  dots.forEach((dot) => {
    dot.addEventListener('click', () => {
      goToSlide(Number(dot.dataset.slide));
      restartSlideTimer();
    });
  });

  let startX = 0;
  carousel.addEventListener('touchstart', (e) => {
    startX = e.touches[0].clientX;
  }, { passive: true });

  carousel.addEventListener('touchend', (e) => {
    const diff = startX - e.changedTouches[0].clientX;
    if (Math.abs(diff) > 40) {
      goToSlide((currentSlide + (diff > 0 ? 1 : -1) + 3) % 3);
      restartSlideTimer();
    }
  }, { passive: true });

  restartSlideTimer();
}

function goToSlide(index) {
  currentSlide = index;
  document.getElementById('heroSlides').style.transform = `translateX(-${index * 100}%)`;
  document.querySelectorAll('#heroDots .hero-dot').forEach((d, idx) => {
    d.classList.toggle('active', idx === index);
  });
}

function restartSlideTimer() {
  clearInterval(slideTimer);
  slideTimer = setInterval(() => {
    goToSlide((currentSlide + 1) % 3);
  }, 5200);
}

function quickHeroOrder(categoryId) {
  state.selectedCategory = categoryId;
  renderCategoryStrip();
  renderMenu();
  document.getElementById('menuSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function applyPromoFromHero(code) {
  state.promoCode = code;
  saveState();
  showToast(`Promo ${code} applied!`);
  if (state.cart.length > 0) {
    openCartDrawer();
  } else {
    document.getElementById('menuSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

// ==========================================================================
// Category Strip & Vertical Scrolling Menu
// ==========================================================================
function renderCategoryStrip() {
  const strip = document.getElementById('categoryStrip');
  strip.innerHTML = CATEGORIES.map((cat) => `
    <button class="cat-tab ${state.selectedCategory === cat.id ? 'active' : ''}" type="button" onclick="selectCategory('${cat.id}')">
      <div class="cat-thumb"><img src="${cat.img}" alt="${cat.name}" /></div>
      <span class="cat-label">${cat.name}</span>
    </button>
  `).join('');
}

function selectCategory(catId) {
  if (catId === 'all') {
    state.selectedCategory = 'all';
  } else {
    state.selectedCategory = state.selectedCategory === catId ? 'all' : catId;
  }
  renderCategoryStrip();
  renderMenu();
}

function getItemCartQty(itemId) {
  return state.cart
    .filter((entry) => entry.itemId === itemId)
    .reduce((sum, entry) => sum + entry.qty, 0);
}

function renderMenuBoxCard(item) {
  const qty = getItemCartQty(item.id);
  const badgeHtml = item.hot
    ? '<span class="hot-badge">🔥 Hot</span>'
    : item.vegan
      ? '<span class="vegan-badge">🌱 Vegan</span>'
      : '';

  const actionHtml = qty > 0
    ? `<div class="mini-qty-pill" onclick="event.stopPropagation()">
         <button type="button" onclick="quickAdjustItem('${item.id}', -1)" aria-label="Remove one">&minus;</button>
         <span>${qty}</span>
         <button type="button" onclick="quickAdjustItem('${item.id}', 1)" aria-label="Add one">+</button>
       </div>`
    : `<button class="add-circle-btn" type="button" onclick="event.stopPropagation(); quickAdjustItem('${item.id}', 1)" aria-label="Add ${escapeHtml(item.name)}">+</button>`;

  return `
    <article class="food-card" onclick="openItemModal('${item.id}')">
      ${badgeHtml}
      <div class="food-card-img-wrap">
        <img src="${item.img}" alt="${escapeHtml(item.name)}" loading="lazy" />
      </div>
      <h3 class="food-card-title">${escapeHtml(item.name)}</h3>
      <div class="food-card-bottom">
        <span class="food-card-price">${formatMoney(item.price)}</span>
        ${actionHtml}
      </div>
    </article>
  `;
}

function renderMenu() {
  const listEl = document.getElementById('menuList');
  const titleEl = document.getElementById('menuSectionTitle');
  const showAllBtn = document.getElementById('showAllMenuBtn');
  const q = state.searchQuery;

  const filtered = MENU_ITEMS.filter((item) => {
    if (state.selectedCategory !== 'all' && item.category !== state.selectedCategory) return false;
    if (state.dietaryFilter === 'hot' && !item.hot) return false;
    if (state.dietaryFilter === 'vegan' && !item.vegan) return false;
    if (state.dietaryFilter === 'popular' && !item.popular) return false;
    if (q && !(item.name.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q) || item.category.toLowerCase().includes(q))) {
      return false;
    }
    return true;
  });

  if (state.selectedCategory !== 'all') {
    const activeCat = CATEGORIES.find((c) => c.id === state.selectedCategory);
    titleEl.textContent = activeCat ? `Menu • ${activeCat.name}` : 'Menu';
    showAllBtn.removeAttribute('hidden');
  } else {
    titleEl.textContent = q ? `Menu (${filtered.length} found)` : 'Menu';
    showAllBtn.setAttribute('hidden', '');
  }

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-cart-box"><div class="emoji">🌮</div><p>No dishes match your search or filter.</p></div>`;
    return;
  }

  // Group vertically by category (3 boxes per row) or show flat 3-box grid when filtered
  if (state.selectedCategory === 'all' && !q) {
    const html = CATEGORIES.map((cat) => {
      const catItems = filtered.filter((item) => item.category === cat.id);
      if (catItems.length === 0) return '';
      return `
        <div class="menu-category-heading">${cat.name}</div>
        <div class="menu-boxes-grid">
          ${catItems.map(renderMenuBoxCard).join('')}
        </div>
      `;
    }).join('');
    listEl.innerHTML = html;
  } else {
    listEl.innerHTML = `<div class="menu-boxes-grid">${filtered.map(renderMenuBoxCard).join('')}</div>`;
  }
}

// ==========================================================================
// Quick Add & Item Customization Modal (Unchanged)
// ==========================================================================
function quickAdjustItem(itemId, delta) {
  const item = MENU_ITEMS.find((i) => i.id === itemId);
  if (!item) return;

  if (delta > 0) {
    const defaultProtein = item.vegan ? 'Vegan Chili' : 'Grilled Chicken';
    const defaultSpice = item.hot ? 'Hot 🔥' : 'Medium';
    const existing = state.cart.find(
      (c) => c.itemId === itemId && c.protein === defaultProtein && c.spice === defaultSpice && c.extras.length === 0 && !c.note
    );
    if (existing) {
      existing.qty += 1;
    } else {
      state.cart.push({
        uid: `${itemId}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        itemId: item.id,
        name: item.name,
        img: item.img,
        unitPrice: item.price,
        protein: defaultProtein,
        spice: defaultSpice,
        extras: [],
        note: '',
        qty: 1
      });
    }
    showToast(`Added ${item.name} to order`);
  } else {
    const idx = [...state.cart].reverse().findIndex((c) => c.itemId === itemId);
    if (idx !== -1) {
      const realIdx = state.cart.length - 1 - idx;
      state.cart[realIdx].qty -= 1;
      if (state.cart[realIdx].qty <= 0) {
        state.cart.splice(realIdx, 1);
      }
    }
  }

  saveState();
  updateFloatingCart();
  renderMenu();
}

function openItemModal(itemId) {
  const item = MENU_ITEMS.find((i) => i.id === itemId);
  if (!item) return;

  modalContext = {
    item,
    protein: item.vegan ? 'vegan' : 'chicken',
    spice: item.hot ? 'Hot 🔥' : 'Medium',
    extras: [],
    qty: 1
  };

  document.getElementById('modalItemImg').src = item.img;
  document.getElementById('modalItemImg').alt = item.name;
  document.getElementById('modalItemTitle').textContent = item.name;
  document.getElementById('modalItemBasePrice').textContent = formatMoney(item.price);
  document.getElementById('modalItemDesc').textContent = `${item.desc} (${item.calories})`;
  document.getElementById('kitchenNoteInput').value = '';

  const badges = [];
  if (item.hot) badges.push('<span class="hot-badge">🔥 Hot</span>');
  if (item.vegan) badges.push('<span class="vegan-badge">🌱 Vegan</span>');
  document.getElementById('modalItemBadges').innerHTML = badges.join('');

  renderModalOptions();
  updateModalPricing();
  document.getElementById('itemModalBackdrop').removeAttribute('hidden');
}

function closeItemModal() {
  document.getElementById('itemModalBackdrop').setAttribute('hidden', '');
}

function renderModalOptions() {
  document.getElementById('proteinOptions').innerHTML = PROTEINS.map((p) => `
    <button type="button" class="option-pill ${modalContext.protein === p.id ? 'selected' : ''}" onclick="selectModalProtein('${p.id}')">
      ${p.label}${p.delta > 0 ? ` (+${formatMoney(p.delta)})` : ''}
    </button>
  `).join('');

  document.getElementById('spiceOptions').innerHTML = SPICE_LEVELS.map((s) => `
    <button type="button" class="option-pill ${modalContext.spice === s ? 'selected' : ''}" onclick="selectModalSpice('${s}')">
      ${s}
    </button>
  `).join('');

  document.getElementById('extrasOptions').innerHTML = EXTRAS.map((ex) => {
    const checked = modalContext.extras.includes(ex.id) ? 'checked' : '';
    return `
      <label class="extra-row">
        <span>${ex.label} <strong>+${formatMoney(ex.price)}</strong></span>
        <input type="checkbox" ${checked} onchange="toggleModalExtra('${ex.id}')" />
      </label>
    `;
  }).join('');
}

function selectModalProtein(id) {
  modalContext.protein = id;
  renderModalOptions();
  updateModalPricing();
}

function selectModalSpice(spice) {
  modalContext.spice = spice;
  renderModalOptions();
}

function toggleModalExtra(id) {
  if (modalContext.extras.includes(id)) {
    modalContext.extras = modalContext.extras.filter((e) => e !== id);
  } else {
    modalContext.extras.push(id);
  }
  updateModalPricing();
}

function updateModalPricing() {
  const { item, protein, extras, qty } = modalContext;
  const pObj = PROTEINS.find((p) => p.id === protein) || PROTEINS[0];
  const extrasTotal = extras.reduce((sum, exId) => {
    const found = EXTRAS.find((e) => e.id === exId);
    return sum + (found ? found.price : 0);
  }, 0);
  const unitPrice = item.price + pObj.delta + extrasTotal;

  document.getElementById('modalQtyValue').textContent = qty;
  document.getElementById('modalTotalPrice').textContent = formatMoney(unitPrice * qty);
}

function confirmModalAddToCart() {
  const { item, protein, spice, extras, qty } = modalContext;
  const pObj = PROTEINS.find((p) => p.id === protein) || PROTEINS[0];
  const extraObjs = extras.map((id) => EXTRAS.find((e) => e.id === id)).filter(Boolean);
  const unitPrice = item.price + pObj.delta + extraObjs.reduce((s, e) => s + e.price, 0);
  const note = document.getElementById('kitchenNoteInput').value.trim();

  state.cart.push({
    uid: `${item.id}-${Date.now()}`,
    itemId: item.id,
    name: item.name,
    img: item.img,
    unitPrice,
    protein: pObj.label,
    spice,
    extras: extraObjs.map((e) => e.label),
    note,
    qty
  });

  saveState();
  updateFloatingCart();
  renderMenu();
  closeItemModal();
  showToast(`${qty}x ${item.name} added!`);
}

// ==========================================================================
// Floating Cart Bar, Cart Drawer & Order Flow
// ==========================================================================
function updateFloatingCart() {
  const totalCount = state.cart.reduce((sum, c) => sum + c.qty, 0);
  const { total } = calculateTotals();
  const wrap = document.getElementById('floatingCartWrap');

  if (totalCount === 0) {
    wrap.setAttribute('hidden', '');
    return;
  }

  document.getElementById('floatingCartCount').textContent = totalCount;
  document.getElementById('floatingCartTotal').textContent = formatMoney(total);
  wrap.removeAttribute('hidden');
}

function calculateTotals() {
  const subtotal = state.cart.reduce((sum, c) => sum + c.unitPrice * c.qty, 0);
  let discount = 0;
  let activePromo = null;

  if (state.promoCode && PROMO_CODES[state.promoCode]) {
    const promo = PROMO_CODES[state.promoCode];
    if (subtotal >= promo.min) {
      activePromo = promo;
      discount = promo.type === 'percent' ? (subtotal * promo.value) / 100 : Math.min(subtotal, promo.value);
    }
  }

  const total = Math.max(0, subtotal - discount);
  return { subtotal, discount, total, activePromo };
}

function openCartDrawer() {
  renderCartDrawer();
  document.getElementById('cartBackdrop').removeAttribute('hidden');
}

function closeCartDrawer() {
  document.getElementById('cartBackdrop').setAttribute('hidden', '');
}

function renderCartDrawer() {
  const body = document.getElementById('cartScrollBody');
  const footer = document.getElementById('cartFooter');

  if (state.cart.length === 0) {
    body.innerHTML = `
      <div class="empty-cart-box">
        <div class="emoji">🌯</div>
        <h3>Your table order is empty</h3>
        <p style="color:var(--text-muted);font-size:13px;margin-bottom:16px;">Add freshly grilled burritos, tacos or bowls from the menu.</p>
        <button class="btn-primary" type="button" onclick="closeCartDrawer()">Browse Menu</button>
      </div>
    `;
    footer.innerHTML = '';
    return;
  }

  const itemsHtml = state.cart.map((entry, idx) => {
    const meta = [entry.protein, entry.spice, ...entry.extras].filter(Boolean).join(' • ');
    return `
      <div class="cart-item-row">
        <img src="${entry.img}" alt="${escapeHtml(entry.name)}" />
        <div class="cart-item-details">
          <div class="cart-item-name">${escapeHtml(entry.name)}</div>
          <div class="cart-item-meta">${escapeHtml(meta)}</div>
          ${entry.note ? `<div class="cart-item-meta">📝 ${escapeHtml(entry.note)}</div>` : ''}
          <div class="cart-item-price">${formatMoney(entry.unitPrice * entry.qty)}</div>
        </div>
        <div class="qty-stepper" style="padding:5px 8px;gap:8px;">
          <button type="button" onclick="adjustCartRow(${idx}, -1)">&minus;</button>
          <span>${entry.qty}</span>
          <button type="button" onclick="adjustCartRow(${idx}, 1)">+</button>
        </div>
      </div>
    `;
  }).join('');

  body.innerHTML = `
    <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px;font-weight:600;">
      Table Number: <strong style="color:var(--brand-maroon)">Table ${escapeHtml(state.tableNum)}</strong>
    </div>
    ${itemsHtml}
    <div class="cart-promo-row">
      <input type="text" id="promoInputField" placeholder="Promo code (e.g. FRESH10)" value="${state.promoCode || ''}" />
      <button class="btn-secondary" type="button" onclick="applyPromoFromInput()">Apply</button>
    </div>
    <div style="font-size:11px;color:var(--text-muted);">Try: <strong>FRESH10</strong>, <strong>TACO5</strong>, or <strong>GUACFREE</strong></div>
  `;

  const { subtotal, discount, total, activePromo } = calculateTotals();

  footer.innerHTML = `
    <div class="summary-line"><span>Subtotal</span><span>${formatMoney(subtotal)}</span></div>
    ${discount > 0 ? `<div class="summary-line discount"><span>Promo (${activePromo.code})</span><span>-${formatMoney(discount)}</span></div>` : ''}
    <div class="summary-line total"><span>Total</span><span>${formatMoney(total)}</span></div>
    <button class="btn-primary full-width" type="button" onclick="placeOrder()">
      Send Order to Kitchen &bull; ${formatMoney(total)}
    </button>
  `;
}

function adjustCartRow(index, delta) {
  if (!state.cart[index]) return;
  state.cart[index].qty += delta;
  if (state.cart[index].qty <= 0) {
    state.cart.splice(index, 1);
  }
  saveState();
  updateFloatingCart();
  renderCartDrawer();
  renderMenu();
}

function applyPromoFromInput() {
  const raw = document.getElementById('promoInputField').value.trim().toUpperCase();
  if (!raw) {
    state.promoCode = null;
    saveState();
    renderCartDrawer();
    updateFloatingCart();
    return;
  }
  if (!PROMO_CODES[raw]) {
    showToast('Invalid promo code. Try FRESH10 or TACO5');
    return;
  }
  const promo = PROMO_CODES[raw];
  const { subtotal } = calculateTotals();
  if (subtotal < promo.min) {
    showToast(`Add ${formatMoney(promo.min - subtotal)} more to use ${raw}`);
    return;
  }
  state.promoCode = raw;
  saveState();
  renderCartDrawer();
  updateFloatingCart();
  showToast(`Promo ${raw} applied!`);
}

function placeOrder() {
  if (state.cart.length === 0) return;

  const { total } = calculateTotals();
  const orderId = `TR-${Math.floor(100 + Math.random() * 900)}`;

  const newOrder = {
    id: orderId,
    tableNum: state.tableNum,
    items: state.cart.map((c) => ({ name: c.name, qty: c.qty, price: c.unitPrice * c.qty })),
    total,
    statusStep: 1,
    createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };

  state.orders.unshift(newOrder);
  state.cart = [];
  state.promoCode = null;
  saveState();

  updateFloatingCart();
  renderMenu();
  closeCartDrawer();
  syncLiveOrderPill();
  openOrderStatusModal();
  simulateKitchenProgress(orderId);
}

function simulateKitchenProgress(orderId) {
  clearInterval(orderProgressTimer);
  orderProgressTimer = setInterval(() => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order || order.statusStep >= 3) {
      clearInterval(orderProgressTimer);
      return;
    }
    order.statusStep += 1;
    saveState();
    syncLiveOrderPill();
    if (!document.getElementById('orderStatusBackdrop').hasAttribute('hidden')) {
      renderOrderStatusModal(order);
    }
  }, 6000);
}

function syncLiveOrderPill() {
  const pill = document.getElementById('liveOrderPill');
  const latest = state.orders[0];
  if (!latest) {
    pill.setAttribute('hidden', '');
    return;
  }
  const labels = ['Received', 'Preparing on Grill', 'Served at Table'];
  document.getElementById('liveOrderPillText').textContent = `Order #${latest.id} • Table ${latest.tableNum} • ${labels[latest.statusStep - 1] || 'Preparing'}`;
  pill.removeAttribute('hidden');
}

function openOrderStatusModal() {
  const latest = state.orders[0];
  if (!latest) return;
  renderOrderStatusModal(latest);
  document.getElementById('orderStatusBackdrop').removeAttribute('hidden');
}

function renderOrderStatusModal(order) {
  document.getElementById('orderStatusTitle').textContent = `Order #${order.id}`;
  const step = order.statusStep;

  document.getElementById('orderStatusContent').innerHTML = `
    <p style="margin:0 0 10px;font-size:13px;color:var(--text-muted);">
      Sent to kitchen for <strong style="color:var(--brand-maroon)">Table ${escapeHtml(order.tableNum)}</strong>
    </p>
    <div class="status-steps">
      <div class="status-step ${step >= 1 ? 'done' : ''}"><span class="status-dot"></span>Order Received by Kitchen (${order.createdAt})</div>
      <div class="status-step ${step >= 2 ? 'done' : ''}"><span class="status-dot"></span>Grilling &amp; Wrapping Fresh</div>
      <div class="status-step ${step >= 3 ? 'done' : ''}"><span class="status-dot"></span>Served at Table ${escapeHtml(order.tableNum)}!</div>
    </div>
    <div style="background:var(--bg-card);border:1px solid var(--border-warm);border-radius:14px;padding:12px;margin-bottom:4px;">
      ${order.items.map((it) => `<div class="summary-line"><span>${it.qty}x ${escapeHtml(it.name)}</span><span>${formatMoney(it.price)}</span></div>`).join('')}
      <div class="summary-line total" style="margin-bottom:0;"><span>Table Total</span><span>${formatMoney(order.total)}</span></div>
    </div>
  `;
}

function closeOrderStatusModal() {
  document.getElementById('orderStatusBackdrop').setAttribute('hidden', '');
}

// ==========================================================================
// Table Number Display (Read-Only Heading)
// ==========================================================================
function renderTableDisplay() {
  document.getElementById('tableDisplayText').textContent = `Table Number ${state.tableNum}`;
  document.getElementById('helpTableSub').textContent = `Sending request for Table Number ${state.tableNum}`;
}

// ==========================================================================
// Help / Table Service Modal
// ==========================================================================
function openHelpModal() {
  renderTableDisplay();
  renderHelpOptions();
  renderRecentHelpRequests();
  document.getElementById('helpBackdrop').removeAttribute('hidden');
}

function closeHelpModal() {
  document.getElementById('helpBackdrop').setAttribute('hidden', '');
}

function renderHelpOptions() {
  const grid = document.getElementById('helpOptionsGrid');
  grid.innerHTML = HELP_OPTIONS.map((opt) => {
    const isRequested = state.helpRequests.some(
      (r) => r.id === opt.id && r.tableNum === state.tableNum
    );
    return `
      <button type="button" class="help-option-card ${isRequested ? 'requested' : ''}" onclick="sendHelpRequest('${opt.id}')">
        <span class="help-option-icon">${opt.icon}</span>
        <span class="help-option-title">${opt.title}</span>
        <span class="help-option-sub">${isRequested ? '✓ Requested for Table ' + state.tableNum : opt.sub}</span>
      </button>
    `;
  }).join('');
}

function sendHelpRequest(optionId) {
  const opt = HELP_OPTIONS.find((o) => o.id === optionId);
  if (!opt) return;

  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  state.helpRequests.unshift({
    id: opt.id,
    title: opt.title,
    tableNum: state.tableNum,
    time
  });
  state.helpRequests = state.helpRequests.slice(0, 5);
  saveState();

  renderHelpOptions();
  renderRecentHelpRequests();
  showToast(`${opt.title} requested for Table ${state.tableNum}`);
}

function renderRecentHelpRequests() {
  const box = document.getElementById('helpRecentBox');
  const list = document.getElementById('helpRecentList');
  const tableLogs = state.helpRequests.filter((r) => r.tableNum === state.tableNum);

  if (tableLogs.length === 0) {
    box.setAttribute('hidden', '');
    return;
  }

  box.removeAttribute('hidden');
  list.innerHTML = tableLogs.map((log) => `
    <div class="help-log-item">
      <span>✓ ${escapeHtml(log.title)} (Table ${escapeHtml(log.tableNum)})</span>
      <span>${log.time}</span>
    </div>
  `).join('');
}

// ==========================================================================
// Utilities
// ==========================================================================
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
