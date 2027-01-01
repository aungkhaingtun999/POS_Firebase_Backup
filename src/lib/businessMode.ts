import type {
  AppRoute,
  BusinessType,
  StoreFeatureFlags,
  StoreSettings,
  TenantLicense,
} from '../types/erp';

/**
 * Default feature-flag presets for each Owner-controlled business mode.
 * By default, stores start in `retail` (Retail Only) so retail and restaurant
 * features are NOT shown simultaneously unless the Owner explicitly chooses `hybrid`.
 */
export const DEFAULT_FEATURES_BY_MODE: Record<BusinessType, StoreFeatureFlags> = {
  retail: {
    retail: true,
    restaurant: false,
    wholesale: false,
    variants: true,
    barcodeScan: true,
    tableManagement: false,
    kitchenDisplay: false,
    modifiers: false,
    recipes: false,
    tips: false,
    splitBill: false,
    courseFiring: false,
    qrOrdering: false,
    kds: false,
    menuModifiers: false,
    splitBillAndTips: false,
  },
  restaurant: {
    retail: false,
    restaurant: true,
    wholesale: false,
    variants: false,
    barcodeScan: false,
    tableManagement: true,
    kitchenDisplay: true,
    modifiers: true,
    recipes: true,
    tips: true,
    splitBill: true,
    courseFiring: true,
    qrOrdering: true,
    kds: true,
    menuModifiers: true,
    splitBillAndTips: true,
  },
  hybrid: {
    retail: true,
    restaurant: true,
    wholesale: true,
    variants: true,
    barcodeScan: true,
    tableManagement: true,
    kitchenDisplay: true,
    modifiers: true,
    recipes: true,
    tips: true,
    splitBill: true,
    courseFiring: true,
    qrOrdering: true,
    kds: true,
    menuModifiers: true,
    splitBillAndTips: true,
  },
  wholesale: {
    retail: false,
    restaurant: false,
    wholesale: true,
    variants: true,
    barcodeScan: true,
    tableManagement: false,
    kitchenDisplay: false,
    modifiers: false,
    recipes: false,
    tips: false,
    splitBill: false,
    courseFiring: false,
    qrOrdering: false,
    kds: false,
    menuModifiers: false,
    splitBillAndTips: false,
  },
};

export interface BusinessModeMeta {
  id: BusinessType;
  label: string;
  shortLabel: string;
  labelMm: string;
  description: string;
  descriptionMm: string;
  badgeClass: string;
}

export const BUSINESS_MODE_ORDER: BusinessType[] = ['retail', 'restaurant', 'hybrid', 'wholesale'];

export const BUSINESS_MODE_META: Record<BusinessType, BusinessModeMeta> = {
  retail: {
    id: 'retail',
    label: 'Retail Only',
    shortLabel: 'Retail Only',
    labelMm: 'လက်လီသီးသန့် (Retail Only)',
    description: 'Retail POS, barcode scan, SKU variants, FIFO inventory, pricing & purchases. Restaurant menus hidden.',
    descriptionMm: 'လက်လီ POS၊ Barcode၊ ကုန်ပစ္စည်းစာရင်း၊ FIFO နှင့် အဝယ်များသာ ဖွင့်မည်။ စားသောက်ဆိုင်မီနူးများ ဖျောက်ထားမည်။',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
  },
  restaurant: {
    id: 'restaurant',
    label: 'Restaurant Only',
    shortLabel: 'Restaurant Only',
    labelMm: 'စားသောက်ဆိုင်သီးသန့် (Restaurant Only)',
    description: 'Tables & floor plan, KDS, modifiers, recipes, tips, split bill & QR ordering. Retail/wholesale hidden.',
    descriptionMm: 'စားပွဲ၊ KDS၊ မီနူး၊ Recipe၊ Tip နှင့် Split Bill များသာ ဖွင့်မည်။ လက်လီ/လက်ကား စနစ်များ ဖျောက်ထားမည်။',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  hybrid: {
    id: 'hybrid',
    label: 'Both (Hybrid)',
    shortLabel: 'Hybrid',
    labelMm: 'လက်လီ + စားသောက်ဆိုင် (Hybrid)',
    description: 'Full Retail | Wholesale | Restaurant POS toggles with all retail and restaurant modules enabled.',
    descriptionMm: 'လက်လီ၊ လက်ကား နှင့် စားသောက်ဆိုင် mode အားလုံးကို တစ်ပြိုင်နက် အသုံးပြုနိုင်မည်။',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  wholesale: {
    id: 'wholesale',
    label: 'Wholesale Only',
    shortLabel: 'Wholesale Only',
    labelMm: 'လက်ကားသီးသန့် (Wholesale Only)',
    description: 'Wholesale MOQ pricing, FIFO/FEFO lots, stock transfers & purchases. Retail & restaurant toggles hidden.',
    descriptionMm: 'လက်ကား MOQ ဈေးနှုန်း၊ FIFO/FEFO လက်ကျန်၊ ဂိုဒေါင်လွှဲပြောင်းမှုနှင့် အဝယ်များသာ ဖွင့်မည်။',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
  },
};

export interface FeatureFlagMeta {
  key:
    | 'retail'
    | 'restaurant'
    | 'wholesale'
    | 'tableManagement'
    | 'kitchenDisplay'
    | 'modifiers'
    | 'recipes'
    | 'tips'
    | 'splitBill'
    | 'courseFiring'
    | 'qrOrdering'
    | 'variants'
    | 'barcodeScan';
  label: string;
  labelMm: string;
  description: string;
  descriptionMm: string;
  modeHint: 'retail' | 'restaurant' | 'wholesale' | 'both';
}

export const FEATURE_FLAG_LIST: FeatureFlagMeta[] = [
  {
    key: 'retail',
    label: 'Retail Mode',
    labelMm: 'လက်လီစနစ် (Retail)',
    description: 'Standard walk-in retail pricing and checkout in POS Terminal.',
    descriptionMm: 'ပုံမှန် လက်လီဈေးနှုန်းဖြင့် POS ရောင်းချမှု ဖွင့်မည်။',
    modeHint: 'retail',
  },
  {
    key: 'wholesale',
    label: 'Wholesale Mode',
    labelMm: 'လက်ကားစနစ် (Wholesale)',
    description: 'Wholesale MOQ tiered pricing and bulk orders in POS Terminal.',
    descriptionMm: 'လက်ကား MOQ ဈေးနှုန်းဖြင့် အမြောက်အမြား ရောင်းချမှု ဖွင့်မည်။',
    modeHint: 'wholesale',
  },
  {
    key: 'restaurant',
    label: 'Restaurant Mode',
    labelMm: 'စားသောက်ဆိုင်စနစ် (Restaurant)',
    description: 'Dine-in, takeaway, delivery POS workflow with restaurant menu.',
    descriptionMm: 'ဆိုင်စား၊ ပါဆယ်၊ ပို့ဆောင်မှုနှင့် စားသောက်ဆိုင်မီနူး ဖွင့်မည်။',
    modeHint: 'restaurant',
  },
  {
    key: 'variants',
    label: 'Product Variants (Size / Color)',
    labelMm: 'ကုန်ပစ္စည်း အရွယ်အစား / အရောင်',
    description: 'Track SKU, barcode, price delta, and stock per variant.',
    descriptionMm: 'Variant အလိုက် SKU၊ Barcode၊ ဈေးနှုန်းနှင့် လက်ကျန်ထိန်းသိမ်းမည်။',
    modeHint: 'retail',
  },
  {
    key: 'barcodeScan',
    label: 'Fast Barcode Scan Checkout',
    labelMm: 'Barcode အမြန်စကင် ရောင်းချခြင်း',
    description: 'Scan SKU or variant barcodes directly into the POS cart.',
    descriptionMm: 'Barcode စကင်ဖတ်ပြီး Cart ထဲ တိုက်ရိုက်ထည့်ရောင်းမည်။',
    modeHint: 'both',
  },
  {
    key: 'tableManagement',
    label: 'Floor Plan & Table Management',
    labelMm: 'စားပွဲနှင့် နေရာစီမံခန့်ခွဲမှု',
    description: 'Live table statuses, transfer/merge, dine-in/takeaway/delivery.',
    descriptionMm: 'စားပွဲအခြေအနေ၊ စားပွဲပြောင်း/ပေါင်း၊ ဆိုင်စား/ပါဆယ်/ပို့ဆောင်မှု။',
    modeHint: 'restaurant',
  },
  {
    key: 'kitchenDisplay',
    label: 'Kitchen Display System (KDS)',
    labelMm: 'မီးဖိုချောင် မှာစာမျက်နှာ (KDS)',
    description: 'Station routing (Hot/Cold/Drinks/Grill/Bar) & wait-time SLA.',
    descriptionMm: 'မီးဖိုချောင် ဌာနအလိုက် ခွဲပို့ပြီး အချိန်စောင့်ကြည့်မည်။',
    modeHint: 'restaurant',
  },
  {
    key: 'modifiers',
    label: 'Menu Modifiers & Allergens',
    labelMm: 'မီနူး အရသာ / အပိုထည့်စရာများ',
    description: 'Configure spice levels, add-ons, allergens, and price impacts.',
    descriptionMm: 'အစပ်အဆင့်၊ အပိုထည့်စရာ၊ ဓာတ်မတည့်ပစ္စည်းနှင့် အပိုဈေးသတ်မှတ်မည်။',
    modeHint: 'restaurant',
  },
  {
    key: 'recipes',
    label: 'Recipes & Ingredient Deduction',
    labelMm: 'ဟင်းချက်ပစ္စည်းနှင့် Recipe စာရင်း',
    description: 'Auto-deduct ingredient stock per order with low-stock alerts.',
    descriptionMm: 'ရောင်းချတိုင်း ပါဝင်ပစ္စည်းအလိုအလျောက် နုတ်ယူပြီး နည်းလျှင် သတိပေးမည်။',
    modeHint: 'restaurant',
  },
  {
    key: 'tips',
    label: 'Tips & Service Charge',
    labelMm: 'Tip နှင့် ဝန်ဆောင်ခ',
    description: 'Add service charge percentage and staff tips at checkout.',
    descriptionMm: 'ငွေရှင်းရာတွင် ဝန်ဆောင်ခနှင့် ဝန်ထမ်း Tip ထည့်သွင်းနိုင်မည်။',
    modeHint: 'restaurant',
  },
  {
    key: 'splitBill',
    label: 'Split Bill',
    labelMm: 'ဘေလ်ခွဲရှင်းခြင်း (Split Bill)',
    description: 'Split restaurant bills by item, by amount, or evenly.',
    descriptionMm: 'ပစ္စည်းအလိုက် / ပမာဏအလိုက် / အညီအမျှ ဘေလ်ခွဲရှင်းမည်။',
    modeHint: 'restaurant',
  },
  {
    key: 'courseFiring',
    label: 'Course Firing (Fine Dining)',
    labelMm: 'အစဉ်လိုက် ချက်ပြုတ်ရန် (Course Firing)',
    description: 'Hold and fire Starter, Main, Dessert, and Drink courses.',
    descriptionMm: 'အစားအသောက်ကို Starter / Main / Dessert အလိုက် ခွဲလွှတ်မည်။',
    modeHint: 'restaurant',
  },
  {
    key: 'qrOrdering',
    label: 'QR Table & Online Order Hook',
    labelMm: 'QR စားပွဲမှာယူမှုနှင့် အွန်လိုင်းချိတ်ဆက်မှု',
    description: 'Table QR menus and delivery-platform webhook intake ready.',
    descriptionMm: 'စားပွဲ QR ဖြင့် မှာယူနိုင်ပြီး Delivery Platform များနှင့် ချိတ်ဆက်နိုင်မည်။',
    modeHint: 'restaurant',
  },
];

export function isValidBusinessType(value: unknown): value is BusinessType {
  return (
    value === 'retail' ||
    value === 'restaurant' ||
    value === 'hybrid' ||
    value === 'wholesale'
  );
}

export function resolveBusinessType(store?: Partial<StoreSettings> | null): BusinessType {
  return isValidBusinessType(store?.businessType) ? store.businessType : 'retail';
}

export function isModeLockedByPlatformOwner(license?: Partial<TenantLicense> | null): boolean {
  return Boolean(license && isValidBusinessType(license.businessType));
}

/**
 * Merges App Owner's authoritative tenantLicense business mode over the store document.
 * When the Platform Owner sets businessType/enabledFeatures in Rental Tenants,
 * it immediately governs the tenant's POS, sidebar, and routes.
 */
export function mergeStoreWithLicenseMode(
  store: StoreSettings | null,
  license?: Partial<TenantLicense> | null,
): StoreSettings | null {
  if (!store) return null;
  if (!license || !isValidBusinessType(license.businessType)) {
    return store;
  }
  return {
    ...store,
    businessType: license.businessType,
    enabledFeatures:
      license.enabledFeatures && typeof license.enabledFeatures === 'object'
        ? { ...DEFAULT_FEATURES_BY_MODE[license.businessType], ...license.enabledFeatures }
        : { ...DEFAULT_FEATURES_BY_MODE[license.businessType] },
  };
}

/**
 * Serializes a clean, canonical Firestore `enabledFeatures` payload containing
 * all requested flag names plus synced legacy aliases.
 */
export function buildEnabledFeaturesPayload(
  mode: BusinessType,
  overrides?: Partial<StoreFeatureFlags>,
): StoreFeatureFlags {
  const base = DEFAULT_FEATURES_BY_MODE[mode];
  const src = overrides ?? {};

  const boolOr = (val: unknown, fallback: boolean): boolean =>
    typeof val === 'boolean' ? val : fallback;

  const retail = boolOr(src.retail, base.retail);
  const restaurant = boolOr(src.restaurant, base.restaurant);
  const wholesale = boolOr(src.wholesale, base.wholesale);
  const kitchenDisplay = boolOr(src.kitchenDisplay, boolOr(src.kds, base.kitchenDisplay));
  const modifiers = boolOr(src.modifiers, boolOr(src.menuModifiers, base.modifiers));
  const tips = boolOr(src.tips, boolOr(src.splitBillAndTips, base.tips));
  const splitBill = boolOr(src.splitBill, boolOr(src.splitBillAndTips, base.splitBill));

  return {
    retail,
    restaurant,
    wholesale,
    variants: boolOr(src.variants, base.variants),
    barcodeScan: boolOr(src.barcodeScan, base.barcodeScan),
    tableManagement: boolOr(src.tableManagement, base.tableManagement),
    kitchenDisplay,
    modifiers,
    recipes: boolOr(src.recipes, base.recipes),
    tips,
    splitBill,
    courseFiring: boolOr(src.courseFiring, base.courseFiring),
    qrOrdering: boolOr(src.qrOrdering, base.qrOrdering),
    // Synced aliases
    kds: kitchenDisplay,
    menuModifiers: modifiers,
    splitBillAndTips: tips || splitBill,
  };
}

export function resolveStoreFeatures(
  store?: Partial<StoreSettings> | null,
): StoreFeatureFlags {
  const mode = resolveBusinessType(store);
  return buildEnabledFeaturesPayload(mode, store?.enabledFeatures);
}

export function isFeatureEnabled(
  store: Partial<StoreSettings> | null | undefined,
  flag: keyof StoreFeatureFlags,
): boolean {
  return resolveStoreFeatures(store)[flag];
}

export function getEnabledPosModes(store?: Partial<StoreSettings> | null): {
  businessType: BusinessType;
  retail: boolean;
  wholesale: boolean;
  restaurant: boolean;
  enabledCount: number;
  defaultMode: 'retail' | 'wholesale' | 'restaurant';
  label: string;
  labelMm: string;
} {
  const businessType = resolveBusinessType(store);
  const f = resolveStoreFeatures(store);
  const retail = Boolean(f.retail);
  const wholesale = Boolean(f.wholesale);
  const restaurant = Boolean(f.restaurant);
  const enabledCount = Number(retail) + Number(wholesale) + Number(restaurant);

  // Ensure POS always has at least one fallback mode active
  const safeRetail = enabledCount === 0 ? true : retail;
  const defaultMode: 'retail' | 'wholesale' | 'restaurant' = safeRetail
    ? 'retail'
    : wholesale
      ? 'wholesale'
      : 'restaurant';

  const meta = BUSINESS_MODE_META[businessType];
  return {
    businessType,
    retail: safeRetail,
    wholesale,
    restaurant,
    enabledCount: Math.max(1, enabledCount),
    defaultMode,
    label: meta.shortLabel,
    labelMm: meta.labelMm,
  };
}

/**
 * Restaurant-only routes hidden when Restaurant mode is disabled.
 */
export const RESTAURANT_ONLY_ROUTES: AppRoute[] = [
  'tables',
  'kitchen',
  'menu',
  'recipes',
  'qr_ordering',
];

/**
 * Retail/Wholesale-only routes hidden in Restaurant Only mode.
 */
export const RETAIL_ONLY_ROUTES: AppRoute[] = [
  'inventory',
  'stock_transfers',
  'barcodes',
  'pricing',
  'purchases',
];

/**
 * Route-to-feature-flag gate. Routes not listed here are shared across modes.
 */
export const ROUTE_FEATURE_REQUIREMENTS: Partial<Record<AppRoute, keyof StoreFeatureFlags>> = {
  tables: 'tableManagement',
  kitchen: 'kitchenDisplay',
  menu: 'modifiers',
  recipes: 'recipes',
  qr_ordering: 'qrOrdering',
  barcodes: 'barcodeScan',
};

export function isRouteEnabledForStore(
  route: AppRoute,
  store?: Partial<StoreSettings> | null,
): boolean {
  const features = resolveStoreFeatures(store);
  const mode = resolveBusinessType(store);
  const hasRestaurant = features.restaurant || mode === 'restaurant' || mode === 'hybrid';
  const hasRetailOrWholesale =
    features.retail || features.wholesale || mode === 'retail' || mode === 'wholesale' || mode === 'hybrid';

  if (RESTAURANT_ONLY_ROUTES.includes(route)) {
    if (!hasRestaurant) return false;
    const req = ROUTE_FEATURE_REQUIREMENTS[route];
    return req ? Boolean(features[req]) : true;
  }

  if (RETAIL_ONLY_ROUTES.includes(route)) {
    if (!hasRetailOrWholesale) return false;
    if (route === 'barcodes') return true;
    return true;
  }

  const requiredFlag = ROUTE_FEATURE_REQUIREMENTS[route];
  if (!requiredFlag) return true;
  return Boolean(features[requiredFlag]);
}
