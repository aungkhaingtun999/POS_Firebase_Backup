import type {
  AppRoute,
  BusinessType,
  StoreFeatureFlags,
  StoreSettings,
} from '../types/erp';

/**
 * Default feature-flag presets for each business mode.
 * Individual flags can be toggled in Store Settings without changing code.
 */
export const DEFAULT_FEATURES_BY_MODE: Record<BusinessType, StoreFeatureFlags> = {
  retail: {
    variants: true,
    barcodeScan: true,
    menuModifiers: false,
    tableManagement: false,
    kds: false,
    courseFiring: false,
    splitBillAndTips: false,
    recipes: false,
    qrOrdering: false,
  },
  restaurant: {
    variants: false,
    barcodeScan: false,
    menuModifiers: true,
    tableManagement: true,
    kds: true,
    courseFiring: true,
    splitBillAndTips: true,
    recipes: true,
    qrOrdering: true,
  },
};

export interface FeatureFlagMeta {
  key: keyof StoreFeatureFlags;
  label: string;
  labelMm: string;
  description: string;
  descriptionMm: string;
  modeHint: 'retail' | 'restaurant' | 'both';
}

export const FEATURE_FLAG_LIST: FeatureFlagMeta[] = [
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
    key: 'menuModifiers',
    label: 'Menu Modifiers & Allergens',
    labelMm: 'မီနူး အရသာ / အပိုထည့်စရာများ',
    description: 'Configure spice levels, add-ons, allergens, and price impacts.',
    descriptionMm: 'အစပ်အဆင့်၊ အပိုထည့်စရာ၊ ဓာတ်မတည့်ပစ္စည်းနှင့် အပိုဈေးသတ်မှတ်မည်။',
    modeHint: 'restaurant',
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
    key: 'kds',
    label: 'Kitchen Display System (KDS)',
    labelMm: 'မီးဖိုချောင် မှာစာမျက်နှာ (KDS)',
    description: 'Station routing (Hot/Cold/Drinks/Grill/Bar) & wait-time SLA.',
    descriptionMm: 'မီးဖိုချောင် ဌာနအလိုက် ခွဲပို့ပြီး အချိန်စောင့်ကြည့်မည်။',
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
    key: 'splitBillAndTips',
    label: 'Split Bill, Tips & Service Charge',
    labelMm: 'ဘေလ်ခွဲ၊ Tip နှင့် ဝန်ဆောင်ခ',
    description: 'Split bills by item or amount, add service charge and staff tips.',
    descriptionMm: 'ပစ္စည်းအလိုက် / ပမာဏအလိုက် ဘေလ်ခွဲပြီး Tip နှင့် ဝန်ဆောင်ခ ထည့်မည်။',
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
    key: 'qrOrdering',
    label: 'QR Table & Online Order Hook',
    labelMm: 'QR စားပွဲမှာယူမှုနှင့် အွန်လိုင်းချိတ်ဆက်မှု',
    description: 'Table QR menus and delivery-platform webhook intake ready.',
    descriptionMm: 'စားပွဲ QR ဖြင့် မှာယူနိုင်ပြီး Delivery Platform များနှင့် ချိတ်ဆက်နိုင်မည်။',
    modeHint: 'restaurant',
  },
];

export function resolveBusinessType(store?: Partial<StoreSettings> | null): BusinessType {
  return store?.businessType === 'restaurant' ? 'restaurant' : 'retail';
}

export function resolveStoreFeatures(
  store?: Partial<StoreSettings> | null,
): StoreFeatureFlags {
  const mode = resolveBusinessType(store);
  const base = DEFAULT_FEATURES_BY_MODE[mode];
  const overrides = store?.enabledFeatures;
  if (!overrides || typeof overrides !== 'object') {
    return { ...base };
  }
  return {
    variants: typeof overrides.variants === 'boolean' ? overrides.variants : base.variants,
    barcodeScan:
      typeof overrides.barcodeScan === 'boolean' ? overrides.barcodeScan : base.barcodeScan,
    menuModifiers:
      typeof overrides.menuModifiers === 'boolean' ? overrides.menuModifiers : base.menuModifiers,
    tableManagement:
      typeof overrides.tableManagement === 'boolean'
        ? overrides.tableManagement
        : base.tableManagement,
    kds: typeof overrides.kds === 'boolean' ? overrides.kds : base.kds,
    courseFiring:
      typeof overrides.courseFiring === 'boolean' ? overrides.courseFiring : base.courseFiring,
    splitBillAndTips:
      typeof overrides.splitBillAndTips === 'boolean'
        ? overrides.splitBillAndTips
        : base.splitBillAndTips,
    recipes: typeof overrides.recipes === 'boolean' ? overrides.recipes : base.recipes,
    qrOrdering:
      typeof overrides.qrOrdering === 'boolean' ? overrides.qrOrdering : base.qrOrdering,
  };
}

export function isFeatureEnabled(
  store: Partial<StoreSettings> | null | undefined,
  flag: keyof StoreFeatureFlags,
): boolean {
  return resolveStoreFeatures(store)[flag];
}

/**
 * Route-to-feature-flag gate. Routes not listed here are shared by both modes.
 */
export const ROUTE_FEATURE_REQUIREMENTS: Partial<Record<AppRoute, keyof StoreFeatureFlags>> = {
  tables: 'tableManagement',
  kitchen: 'kds',
  menu: 'menuModifiers',
  recipes: 'recipes',
  qr_ordering: 'qrOrdering',
  barcodes: 'barcodeScan',
};

export function isRouteEnabledForStore(
  route: AppRoute,
  store?: Partial<StoreSettings> | null,
): boolean {
  const requiredFlag = ROUTE_FEATURE_REQUIREMENTS[route];
  if (!requiredFlag) return true;
  // Barcodes page remains accessible in retail mode even if fast scan toggle is adjusted
  if (route === 'barcodes' && resolveBusinessType(store) === 'retail') return true;
  return isFeatureEnabled(store, requiredFlag);
}
