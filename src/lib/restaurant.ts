import type {
  CourseType,
  Ingredient,
  KitchenOrder,
  KitchenOrderItem,
  KitchenOrderStatus,
  KitchenStation,
  OrderSource,
  OrderType,
  Product,
  Sale,
  SelectedModifier,
  TableStatus,
} from '../types/erp';

export const KITCHEN_STATIONS: { id: KitchenStation; label: string; labelMm: string }[] = [
  { id: 'hot', label: 'Hot Kitchen', labelMm: 'အပူမီးဖို' },
  { id: 'grill', label: 'Grill', labelMm: 'အကင်ဌာန' },
  { id: 'cold', label: 'Cold / Salad', labelMm: 'အအေး / အသုပ်' },
  { id: 'drinks', label: 'Drinks / Tea', labelMm: 'ဖျော်ရည် / လက်ဖက်ရည်' },
  { id: 'bar', label: 'Bar', labelMm: 'ဘား' },
];

export const COURSE_OPTIONS: { id: CourseType; label: string; labelMm: string; order: number }[] = [
  { id: 'drink', label: 'Drinks', labelMm: 'ဖျော်ရည်', order: 0 },
  { id: 'starter', label: 'Starter', labelMm: 'အမြည်း / အစ', order: 1 },
  { id: 'main', label: 'Main Course', labelMm: 'အဓိကဟင်းပွဲ', order: 2 },
  { id: 'dessert', label: 'Dessert', labelMm: 'အချိုပွဲ', order: 3 },
];

export const ALLERGEN_LIST: { id: string; label: string; labelMm: string }[] = [
  { id: 'nuts', label: 'Peanuts / Nuts', labelMm: 'မြေပဲ / အစေ့အဆန်' },
  { id: 'shellfish', label: 'Shellfish', labelMm: 'ပုစွန် / ကဏန်း' },
  { id: 'dairy', label: 'Dairy', labelMm: 'နို့ထွက်ပစ္စည်း' },
  { id: 'gluten', label: 'Gluten', labelMm: 'ဂျုံ' },
  { id: 'egg', label: 'Egg', labelMm: 'ကြက်ဥ' },
  { id: 'soy', label: 'Soy', labelMm: 'ပဲငံပြာရည် / ပဲပိစပ်' },
  { id: 'spicy', label: 'Spicy', labelMm: 'အစပ်' },
  { id: 'pork', label: 'Pork', labelMm: 'ဝက်သား' },
];

export const TABLE_STATUS_META: Record<
  TableStatus,
  { label: string; labelMm: string; border: string; bg: string; text: string }
> = {
  free: {
    label: 'Free',
    labelMm: 'လွတ်',
    border: 'border-emerald-200',
    bg: 'bg-emerald-50/70',
    text: 'text-emerald-800',
  },
  occupied: {
    label: 'Occupied',
    labelMm: 'ဧည့်ရှိ',
    border: 'border-teal-600',
    bg: 'bg-teal-50/80',
    text: 'text-teal-900',
  },
  cleaning: {
    label: 'Cleaning',
    labelMm: 'သန့်ရှင်းရေး',
    border: 'border-amber-300',
    bg: 'bg-amber-50/80',
    text: 'text-amber-900',
  },
  reserved: {
    label: 'Reserved',
    labelMm: 'ကြိုတင်ဘိုကင်',
    border: 'border-slate-400',
    bg: 'bg-slate-100',
    text: 'text-slate-800',
  },
};

export const ORDER_STATUS_FLOW: KitchenOrderStatus[] = [
  'pending',
  'preparing',
  'ready',
  'served',
];

export const ORDER_STATUS_META: Record<
  KitchenOrderStatus,
  { label: string; labelMm: string; next?: KitchenOrderStatus; nextLabel?: string }
> = {
  pending: {
    label: 'Pending',
    labelMm: 'စောင့်ဆိုင်းဆဲ',
    next: 'preparing',
    nextLabel: 'Start Prep',
  },
  preparing: {
    label: 'Preparing',
    labelMm: 'ချက်ပြုတ်နေဆဲ',
    next: 'ready',
    nextLabel: 'Mark Ready',
  },
  ready: {
    label: 'Ready',
    labelMm: 'အဆင်သင့်',
    next: 'served',
    nextLabel: 'Mark Served',
  },
  served: {
    label: 'Served',
    labelMm: 'တင်ကျွေးပြီး',
  },
  cancelled: {
    label: 'Cancelled',
    labelMm: 'ပယ်ဖျက်',
  },
};

export const ORDER_TYPE_LABELS: Record<OrderType, { en: string; my: string }> = {
  retail: { en: 'Retail POS', my: 'လက်လီ POS' },
  dine_in: { en: 'Dine-In', my: 'ဆိုင်စား' },
  takeaway: { en: 'Takeaway', my: 'ပါဆယ်' },
  delivery: { en: 'Delivery', my: 'ပို့ဆောင်မှု' },
  qr_order: { en: 'QR Order', my: 'QR မှာယူမှု' },
};

export const ORDER_SOURCE_LABELS: Record<OrderSource, string> = {
  pos: 'POS / Waiter',
  qr: 'Table QR',
  grabfood: 'GrabFood',
  foodpanda: 'FoodPanda',
  web: 'Online Web',
};

export function computeModifierDelta(modifiers?: SelectedModifier[]): number {
  if (!modifiers || modifiers.length === 0) return 0;
  return modifiers.reduce((sum, m) => sum + (Number(m.priceDelta) || 0), 0);
}

export function computeItemUnitPrice(basePrice: number, modifiers?: SelectedModifier[]): number {
  return Math.max(0, Math.round((Number(basePrice) || 0) + computeModifierDelta(modifiers)));
}

export interface RestaurantTotalsInput {
  items: Pick<KitchenOrderItem, 'qty' | 'unitPrice' | 'status'>[];
  discountAmount?: number;
  serviceChargePct?: number;
  taxRate?: number;
  taxMode?: 'exclusive' | 'inclusive';
  tipAmount?: number;
}

export interface RestaurantTotalsResult {
  subtotal: number;
  discountAmount: number;
  afterDiscount: number;
  serviceChargeAmount: number;
  taxAmount: number;
  tipAmount: number;
  total: number;
}

/**
 * Deterministic order total math for dine-in, takeaway, delivery, and split checks.
 */
export function computeRestaurantOrderTotals(
  input: RestaurantTotalsInput,
): RestaurantTotalsResult {
  const activeItems = input.items.filter((i) => i.status !== 'cancelled');
  const subtotal = Math.round(
    activeItems.reduce((sum, i) => sum + Math.max(0, i.qty) * Math.max(0, i.unitPrice), 0),
  );
  const discountAmount = Math.min(subtotal, Math.max(0, Math.round(input.discountAmount ?? 0)));
  const afterDiscount = Math.max(0, subtotal - discountAmount);
  const svcPct = Math.max(0, Math.min(30, Number(input.serviceChargePct) || 0));
  const serviceChargeAmount = Math.round((afterDiscount * svcPct) / 100);
  const taxableBase = afterDiscount + serviceChargeAmount;
  const taxPct = Math.max(0, Math.min(50, Number(input.taxRate) || 0));
  const taxAmount =
    taxPct <= 0
      ? 0
      : input.taxMode === 'inclusive'
        ? Math.round((taxableBase * taxPct) / (100 + taxPct))
        : Math.round((taxableBase * taxPct) / 100);
  const tipAmount = Math.max(0, Math.round(input.tipAmount ?? 0));
  const total =
    input.taxMode === 'inclusive'
      ? taxableBase + tipAmount
      : taxableBase + taxAmount + tipAmount;

  return {
    subtotal,
    discountAmount,
    afterDiscount,
    serviceChargeAmount,
    taxAmount,
    tipAmount,
    total,
  };
}

/**
 * Splits a total integer amount evenly across `ways` guests,
 * ensuring the parts always sum EXACTLY to `total`.
 */
export function splitAmountEvenly(total: number, ways: number): number[] {
  const safeWays = Math.max(1, Math.min(20, Math.floor(ways)));
  const safeTotal = Math.max(0, Math.round(total));
  const base = Math.floor(safeTotal / safeWays);
  const remainder = safeTotal - base * safeWays;
  return Array.from({ length: safeWays }, (_, idx) => (idx < remainder ? base + 1 : base));
}

export function computeRecipeCost(product: Product, ingredients: Ingredient[]): number {
  if (!product.recipe || product.recipe.length === 0) return product.lastCost || 0;
  const byId = new Map(ingredients.map((ing) => [ing.id, ing]));
  return Math.round(
    product.recipe.reduce((sum, link) => {
      const ing = byId.get(link.ingredientId);
      const unitCost = ing ? ing.unitCost : 0;
      return sum + unitCost * (Number(link.qtyPerUnit) || 0);
    }, 0),
  );
}

/**
 * Aggregates total ingredient stock to deduct for a list of ordered items.
 */
export function computeIngredientDeductions(
  items: { productId: string; qty: number }[],
  products: Product[],
): Map<string, { ingredientId: string; name: string; qty: number; unit: string }> {
  const prodById = new Map(products.map((p) => [p.id, p]));
  const result = new Map<
    string,
    { ingredientId: string; name: string; qty: number; unit: string }
  >();
  for (const line of items) {
    const prod = prodById.get(line.productId);
    if (!prod?.recipe || prod.recipe.length === 0 || line.qty <= 0) continue;
    for (const r of prod.recipe) {
      const amount = Number((r.qtyPerUnit * line.qty).toFixed(4));
      if (amount <= 0) continue;
      const existing = result.get(r.ingredientId);
      if (existing) {
        existing.qty = Number((existing.qty + amount).toFixed(4));
      } else {
        result.set(r.ingredientId, {
          ingredientId: r.ingredientId,
          name: r.ingredientName,
          qty: amount,
          unit: r.unit,
        });
      }
    }
  }
  return result;
}

export function formatWaitDuration(startMs: number, nowMs = Date.now()): string {
  const elapsedSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const mins = Math.floor(elapsedSec / 60);
  const secs = elapsedSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function getWaitSeverity(
  startMs: number,
  nowMs = Date.now(),
): 'normal' | 'warning' | 'urgent' {
  const mins = (nowMs - startMs) / 60000;
  if (mins >= 20) return 'urgent';
  if (mins >= 10) return 'warning';
  return 'normal';
}

export function deriveOrderStatusFromItems(items: KitchenOrderItem[]): KitchenOrderStatus {
  const active = items.filter((i) => i.status !== 'cancelled' && i.fired);
  if (active.length === 0) return items.every((i) => i.status === 'cancelled') ? 'cancelled' : 'pending';
  if (active.every((i) => i.status === 'served')) return 'served';
  if (active.every((i) => i.status === 'ready' || i.status === 'served')) return 'ready';
  if (active.some((i) => i.status === 'preparing' || i.status === 'ready' || i.status === 'served')) {
    return 'preparing';
  }
  return 'pending';
}

export interface RestaurantAnalyticsSummary {
  totalOrders: number;
  dineInOrders: number;
  takeawayOrders: number;
  deliveryOrders: number;
  qrOrders: number;
  avgTicketAmount: number;
  totalTips: number;
  totalServiceCharge: number;
  avgKitchenPrepMin: number;
  avgTableTurnoverMin: number;
  prepByStation: { station: KitchenStation; label: string; count: number; avgMinutes: number }[];
  orderTypeMix: { type: string; orders: number; revenue: number }[];
  tipsByStaff: { staffName: string; tips: number; orders: number }[];
  topMenuItems: { name: string; qty: number; revenue: number }[];
}

export function computeRestaurantAnalytics(
  orders: KitchenOrder[],
  sales: Sale[],
): RestaurantAnalyticsSummary {
  const validOrders = orders.filter((o) => o.status !== 'cancelled' && o.paidStatus !== 'voided');
  const restaurantSales = sales.filter(
    (s) => s.status !== 'voided' && (s.orderType && s.orderType !== 'retail'),
  );

  let dineInOrders = 0;
  let takeawayOrders = 0;
  let deliveryOrders = 0;
  let qrOrders = 0;

  const prepDurations: number[] = [];
  const turnoverDurations: number[] = [];
  const stationAgg = new Map<KitchenStation, { sumMin: number; count: number }>();
  const itemAgg = new Map<string, { name: string; qty: number; revenue: number }>();
  const mixAgg = new Map<string, { orders: number; revenue: number }>();

  for (const o of validOrders) {
    if (o.orderType === 'dine_in') dineInOrders += 1;
    else if (o.orderType === 'takeaway') takeawayOrders += 1;
    else if (o.orderType === 'delivery') deliveryOrders += 1;
    else if (o.orderType === 'qr_order') qrOrders += 1;

    const mix = mixAgg.get(o.orderType) ?? { orders: 0, revenue: 0 };
    mix.orders += 1;
    mix.revenue += o.total || 0;
    mixAgg.set(o.orderType, mix);

    if (o.orderType === 'dine_in' && o.closedAtMs && o.createdAtMs && o.closedAtMs > o.createdAtMs) {
      turnoverDurations.push((o.closedAtMs - o.createdAtMs) / 60000);
    }

    for (const item of o.items) {
      if (item.status === 'cancelled') continue;
      if (item.readyAtMs && item.addedAtMs && item.readyAtMs > item.addedAtMs) {
        const mins = (item.readyAtMs - item.addedAtMs) / 60000;
        if (mins < 180) {
          prepDurations.push(mins);
          const sAgg = stationAgg.get(item.station) ?? { sumMin: 0, count: 0 };
          sAgg.sumMin += mins;
          sAgg.count += 1;
          stationAgg.set(item.station, sAgg);
        }
      }
      const prev = itemAgg.get(item.productId) ?? { name: item.name, qty: 0, revenue: 0 };
      prev.qty += item.qty;
      prev.revenue += item.qty * item.unitPrice;
      itemAgg.set(item.productId, prev);
    }
  }

  let totalTips = 0;
  let totalServiceCharge = 0;
  const tipsAgg = new Map<string, { tips: number; orders: number }>();
  for (const s of restaurantSales) {
    const tip = s.tipAmount ?? 0;
    const svc = s.serviceChargeAmount ?? 0;
    totalTips += tip;
    totalServiceCharge += svc;
    if (tip > 0) {
      const staff = s.cashierName || s.cashierEmail || 'Staff';
      const entry = tipsAgg.get(staff) ?? { tips: 0, orders: 0 };
      entry.tips += tip;
      entry.orders += 1;
      tipsAgg.set(staff, entry);
    }
  }

  const totalOrderRevenue = validOrders.reduce((s, o) => s + (o.total || 0), 0);
  const avgTicketAmount = validOrders.length > 0 ? Math.round(totalOrderRevenue / validOrders.length) : 0;
  const avg = (arr: number[]) =>
    arr.length === 0 ? 0 : Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1));

  return {
    totalOrders: validOrders.length,
    dineInOrders,
    takeawayOrders,
    deliveryOrders,
    qrOrders,
    avgTicketAmount,
    totalTips: Math.round(totalTips),
    totalServiceCharge: Math.round(totalServiceCharge),
    avgKitchenPrepMin: avg(prepDurations),
    avgTableTurnoverMin: avg(turnoverDurations),
    prepByStation: KITCHEN_STATIONS.map((st) => {
      const data = stationAgg.get(st.id);
      return {
        station: st.id,
        label: st.label,
        count: data?.count ?? 0,
        avgMinutes: data && data.count > 0 ? Number((data.sumMin / data.count).toFixed(1)) : 0,
      };
    }).filter((s) => s.count > 0),
    orderTypeMix: (['dine_in', 'takeaway', 'delivery', 'qr_order'] as const)
      .map((type) => ({
        type: ORDER_TYPE_LABELS[type].en,
        orders: mixAgg.get(type)?.orders ?? 0,
        revenue: Math.round(mixAgg.get(type)?.revenue ?? 0),
      }))
      .filter((m) => m.orders > 0),
    tipsByStaff: Array.from(tipsAgg.entries())
      .map(([staffName, v]) => ({ staffName, tips: Math.round(v.tips), orders: v.orders }))
      .sort((a, b) => b.tips - a.tips),
    topMenuItems: Array.from(itemAgg.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 8),
  };
}

export interface ExternalOrderWebhookPayload {
  source: Exclude<OrderSource, 'pos'>;
  externalOrderRef: string;
  tableId?: string;
  tableName?: string;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  note?: string;
  items: { sku: string; qty: number; note?: string; modifiers?: string[] }[];
}

/**
 * Validates and normalizes incoming JSON payloads from QR table ordering
 * or delivery aggregators (GrabFood / FoodPanda / web storefront).
 */
export function parseExternalOrderPayload(
  raw: unknown,
  catalog: Product[],
): {
  valid: true;
  source: Exclude<OrderSource, 'pos'>;
  externalOrderRef: string;
  orderType: Exclude<OrderType, 'retail'>;
  tableId?: string;
  tableName?: string;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  note?: string;
  matchedItems: { product: Product; qty: number; note?: string; selectedModifiers: SelectedModifier[] }[];
  unmatchedSkus: string[];
} | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Payload must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const sourceRaw = String(obj.source ?? 'qr').toLowerCase();
  const source: Exclude<OrderSource, 'pos'> =
    sourceRaw === 'grabfood' || sourceRaw === 'foodpanda' || sourceRaw === 'web'
      ? sourceRaw
      : 'qr';
  const externalOrderRef = String(obj.externalOrderRef ?? `${source.toUpperCase()}-${Date.now().toString().slice(-6)}`).trim().slice(0, 64);
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  if (rawItems.length === 0) {
    return { valid: false, error: 'Order payload must include at least one item.' };
  }

  const bySku = new Map(catalog.map((p) => [p.sku.toLowerCase(), p]));
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const matchedItems: {
    product: Product;
    qty: number;
    note?: string;
    selectedModifiers: SelectedModifier[];
  }[] = [];
  const unmatchedSkus: string[] = [];

  for (const row of rawItems.slice(0, 40)) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    const key = String(item.sku ?? item.productId ?? '').trim();
    const qty = Math.max(1, Math.min(50, Math.round(Number(item.qty) || 1)));
    const prod = bySku.get(key.toLowerCase()) ?? byId.get(key);
    if (!prod) {
      if (key) unmatchedSkus.push(key);
      continue;
    }
    const modNames = Array.isArray(item.modifiers)
      ? item.modifiers.map((m) => String(m).trim().toLowerCase())
      : [];
    const selectedModifiers: SelectedModifier[] = [];
    if (modNames.length > 0 && prod.modifierGroups) {
      for (const group of prod.modifierGroups) {
        for (const opt of group.options) {
          if (modNames.includes(opt.name.toLowerCase())) {
            selectedModifiers.push({
              groupId: group.id,
              groupName: group.name,
              optionId: opt.id,
              optionName: opt.name,
              priceDelta: opt.priceDelta,
            });
          }
        }
      }
    }
    matchedItems.push({
      product: prod,
      qty,
      note: typeof item.note === 'string' ? item.note.trim().slice(0, 140) : undefined,
      selectedModifiers,
    });
  }

  if (matchedItems.length === 0) {
    return {
      valid: false,
      error: `No catalog items matched (${unmatchedSkus.join(', ') || 'empty'}).`,
    };
  }

  const orderType: Exclude<OrderType, 'retail'> =
    source === 'qr' ? 'qr_order' : obj.tableId ? 'dine_in' : 'delivery';

  return {
    valid: true,
    source,
    externalOrderRef,
    orderType,
    tableId: typeof obj.tableId === 'string' && obj.tableId.trim() ? obj.tableId.trim() : undefined,
    tableName: typeof obj.tableName === 'string' ? obj.tableName.trim().slice(0, 60) : undefined,
    customerName: typeof obj.customerName === 'string' ? obj.customerName.trim().slice(0, 80) : undefined,
    customerPhone: typeof obj.customerPhone === 'string' ? obj.customerPhone.trim().slice(0, 40) : undefined,
    deliveryAddress: typeof obj.deliveryAddress === 'string' ? obj.deliveryAddress.trim().slice(0, 200) : undefined,
    note: typeof obj.note === 'string' ? obj.note.trim().slice(0, 200) : undefined,
    matchedItems,
    unmatchedSkus,
  };
}
