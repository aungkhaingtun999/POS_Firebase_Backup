import { useMemo, useState } from 'react';
import {
  Bike,
  CheckCircle2,
  ChefHat,
  CreditCard,
  LayoutGrid,
  Loader2,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { OrderCheckoutModal } from './OrderCheckoutModal';
import { ProductImage } from '../ProductImage';
import { formatMoney } from '../../lib/format';
import {
  COURSE_OPTIONS,
  KITCHEN_STATIONS,
  TABLE_STATUS_META,
  computeItemUnitPrice,
  computeRestaurantOrderTotals,
} from '../../lib/restaurant';
import {
  appendItemsToKitchenOrder,
  createKitchenOrder,
} from '../../services/restaurantService';
import type {
  Category,
  CourseType,
  KitchenOrder,
  LanguageCode,
  OrderType,
  Product,
  RestaurantTable,
  Sale,
  SelectedModifier,
  StoreSettings,
} from '../../types/erp';

interface TicketLine {
  lineId: string;
  product: Product;
  qty: number;
  selectedModifiers: SelectedModifier[];
  note: string;
}

interface PosRestaurantModeProps {
  store: StoreSettings;
  categories: Category[];
  products: Product[];
  tables: RestaurantTable[];
  orders: KitchenOrder[];
  defaultWarehouseId: string;
  localImages: Record<string, string>;
  lang: LanguageCode;
  readOnly: boolean;
  actorName?: string;
  actorEmail?: string;
  courseFiringEnabled?: boolean;
  onOpenTables?: () => void;
  onOpenMenu?: () => void;
  onOpenKds?: () => void;
  onSaleCompleted: (sale: Sale) => void;
}

type RestaurantOrderType = Exclude<OrderType, 'retail' | 'qr_order'>;

export function PosRestaurantMode({
  store,
  categories,
  products,
  tables,
  orders,
  defaultWarehouseId,
  localImages,
  lang,
  readOnly,
  actorName,
  actorEmail,
  courseFiringEnabled = false,
  onOpenTables,
  onOpenMenu,
  onOpenKds,
  onSaleCompleted,
}: PosRestaurantModeProps) {
  const isMy = lang === 'my';
  const [search, setSearch] = useState('');
  const [courseFilter, setCourseFilter] = useState<'all' | CourseType>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [orderType, setOrderType] = useState<RestaurantOrderType>('dine_in');
  const [selectedTableId, setSelectedTableId] = useState<string>('');
  const [guestCount, setGuestCount] = useState<number>(2);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [orderNote, setOrderNote] = useState('');

  const [lines, setLines] = useState<TicketLine[]>([]);
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [serviceChargePct, setServiceChargePct] = useState<number>(store.serviceChargePct ?? 0);
  const [tipPct, setTipPct] = useState<number | null>(0);
  const [customTip, setCustomTip] = useState<string>('');

  // Modifier picker modal state
  const [pickingProduct, setPickingProduct] = useState<Product | null>(null);
  const [pickedMods, setPickedMods] = useState<SelectedModifier[]>([]);
  const [pickedQty, setPickedQty] = useState(1);
  const [pickedNote, setPickedNote] = useState('');
  const [pickerError, setPickerError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkoutOrder, setCheckoutOrder] = useState<KitchenOrder | null>(null);

  // Strictly restaurant menu items ONLY (never retail products)
  const menuItems = useMemo(
    () => products.filter((p) => p.isActive && p.itemType === 'menu'),
    [products],
  );

  const menuCategories = useMemo(() => {
    const usedIds = new Set(menuItems.map((p) => p.categoryId));
    return categories.filter((c) => usedIds.has(c.id));
  }, [categories, menuItems]);

  const activeTables = useMemo(
    () =>
      tables
        .filter((t) => t.isActive)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.code.localeCompare(b.code)),
    [tables],
  );

  const selectedTable = activeTables.find((t) => t.id === selectedTableId) ?? null;

  const activeTableOrder = useMemo(() => {
    if (orderType !== 'dine_in' || !selectedTable) return null;
    if (selectedTable.activeOrderId) {
      const match = orders.find(
        (o) =>
          o.id === selectedTable.activeOrderId &&
          o.paidStatus !== 'paid' &&
          o.paidStatus !== 'voided' &&
          o.status !== 'cancelled',
      );
      if (match) return match;
    }
    return (
      orders.find(
        (o) =>
          o.tableId === selectedTable.id &&
          o.paidStatus !== 'paid' &&
          o.paidStatus !== 'voided' &&
          o.status !== 'cancelled',
      ) ?? null
    );
  }, [orderType, selectedTable, orders]);

  const filteredMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menuItems.filter((p) => {
      if (courseFilter !== 'all' && (p.course ?? 'main') !== courseFilter) return false;
      if (categoryFilter !== 'all' && p.categoryId !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.nameMm?.toLowerCase().includes(q) ?? false) ||
        p.sku.toLowerCase().includes(q)
      );
    });
  }, [menuItems, courseFilter, categoryFilter, search]);

  const effectiveServiceChargePct = orderType === 'dine_in' ? serviceChargePct : 0;
  const tipPresets = store.defaultTipPresets?.length ? store.defaultTipPresets : [0, 5, 10, 15];

  const baseTotals = useMemo(
    () =>
      computeRestaurantOrderTotals({
        items: lines.map((l) => ({
          qty: l.qty,
          unitPrice: computeItemUnitPrice(l.product.retailPrice, l.selectedModifiers),
          status: 'pending' as const,
        })),
        discountAmount,
        serviceChargePct: effectiveServiceChargePct,
        taxRate: store.taxRate ?? 0,
        taxMode: store.taxMode ?? 'exclusive',
        tipAmount: 0,
      }),
    [lines, discountAmount, effectiveServiceChargePct, store.taxRate, store.taxMode],
  );

  const computedTipAmount = useMemo(() => {
    if (tipPct !== null) {
      return Math.round((Math.max(0, baseTotals.subtotal - baseTotals.discountAmount) * tipPct) / 100);
    }
    return Math.max(0, Math.round(Number(customTip) || 0));
  }, [tipPct, customTip, baseTotals.subtotal, baseTotals.discountAmount]);

  const grandTotal = baseTotals.total + computedTipAmount;

  const openModifierPicker = (product: Product) => {
    if (readOnly) return;
    if (!product.modifierGroups || product.modifierGroups.length === 0) {
      addLine(product, [], 1, '');
      return;
    }
    const defaults: SelectedModifier[] = [];
    for (const grp of product.modifierGroups) {
      const defOpt = grp.options.find((o) => o.isDefault) ?? (grp.required ? grp.options[0] : undefined);
      if (defOpt) {
        defaults.push({
          groupId: grp.id,
          groupName: grp.name,
          optionId: defOpt.id,
          optionName: defOpt.name,
          priceDelta: defOpt.priceDelta || 0,
        });
      }
    }
    setPickingProduct(product);
    setPickedMods(defaults);
    setPickedQty(1);
    setPickedNote('');
    setPickerError('');
  };

  const toggleModifierOption = (
    groupId: string,
    groupName: string,
    multiSelect: boolean,
    option: { id: string; name: string; priceDelta: number },
  ) => {
    setPickedMods((prev) => {
      const exists = prev.some((m) => m.groupId === groupId && m.optionId === option.id);
      if (multiSelect) {
        return exists
          ? prev.filter((m) => !(m.groupId === groupId && m.optionId === option.id))
          : [
              ...prev,
              {
                groupId,
                groupName,
                optionId: option.id,
                optionName: option.name,
                priceDelta: option.priceDelta || 0,
              },
            ];
      }
      const others = prev.filter((m) => m.groupId !== groupId);
      return exists
        ? others
        : [
            ...others,
            {
              groupId,
              groupName,
              optionId: option.id,
              optionName: option.name,
              priceDelta: option.priceDelta || 0,
            },
          ];
    });
  };

  const addLine = (
    product: Product,
    selectedModifiers: SelectedModifier[],
    qty: number,
    note: string,
  ) => {
    const cleanNote = note.trim();
    const modKey = selectedModifiers
      .map((m) => `${m.groupId}:${m.optionId}`)
      .sort()
      .join(',');
    const lineKey = `${product.id}|${modKey}|${cleanNote}`;
    setLines((prev) => {
      const existing = prev.find((l) => l.lineId === lineKey);
      if (existing) {
        return prev.map((l) => (l.lineId === lineKey ? { ...l, qty: l.qty + qty } : l));
      }
      return [...prev, { lineId: lineKey, product, qty, selectedModifiers, note: cleanNote }];
    });
    setError(null);
    setNotice(null);
  };

  const confirmModifierSelection = () => {
    if (!pickingProduct) return;
    for (const grp of pickingProduct.modifierGroups ?? []) {
      if (grp.required && !pickedMods.some((m) => m.groupId === grp.id)) {
        setPickerError(
          isMy ? `"${grp.nameMm || grp.name}" ကို ရွေးပေးပါ။` : `Please select "${grp.name}".`,
        );
        return;
      }
    }
    addLine(pickingProduct, pickedMods, Math.max(1, pickedQty), pickedNote);
    setPickingProduct(null);
  };

  const updateLineQty = (lineId: string, delta: number) => {
    setLines((prev) =>
      prev
        .map((l) => (l.lineId === lineId ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0),
    );
  };

  const clearTicket = () => {
    setLines([]);
    setDiscountAmount(0);
    setTipPct(0);
    setCustomTip('');
    setOrderNote('');
  };

  const handleOrderTypeChange = (next: RestaurantOrderType) => {
    setOrderType(next);
    setError(null);
    if (next !== 'dine_in') {
      setSelectedTableId('');
      setServiceChargePct(0);
    } else {
      setServiceChargePct(store.serviceChargePct ?? 0);
    }
  };

  const validateOrderContext = (): boolean => {
    if (lines.length === 0) {
      setError(isMy ? 'ဟင်းပွဲ အနည်းဆုံး ၁ ပွဲ ထည့်ပါ။' : 'Add at least one menu item to the order.');
      return false;
    }
    if (orderType === 'dine_in' && !selectedTable) {
      setError(
        activeTables.length === 0
          ? isMy
            ? 'စားပွဲမရှိသေးပါ။ Tables & Floor တွင် အရင်ထည့်ပါ သို့မဟုတ် Takeaway/Delivery ရွေးပါ။'
            : 'No tables configured yet. Add tables in Tables & Floor or choose Takeaway / Delivery.'
          : isMy
            ? 'Dine-in အတွက် စားပွဲတစ်ခု ရွေးပေးပါ။'
            : 'Please select a table for Dine-in orders.',
      );
      return false;
    }
    return true;
  };

  const submitKitchenOrder = async (): Promise<KitchenOrder | null> => {
    if (!validateOrderContext()) return null;
    const mappedLines = lines.map((l) => ({
      product: l.product,
      qty: l.qty,
      selectedModifiers: l.selectedModifiers,
      note: l.note || undefined,
    }));

    if (activeTableOrder) {
      const addedItems = await appendItemsToKitchenOrder(
        store.id,
        activeTableOrder,
        mappedLines,
        store,
        true,
      );
      return {
        ...activeTableOrder,
        items: [...activeTableOrder.items, ...addedItems],
      };
    }

    return createKitchenOrder(store.id, {
      orderType,
      source: 'pos',
      table: orderType === 'dine_in' ? selectedTable : null,
      guestCount: orderType === 'dine_in' ? guestCount : 1,
      customerName: customerName.trim() || undefined,
      customerPhone: customerPhone.trim() || undefined,
      deliveryAddress: orderType === 'delivery' ? deliveryAddress.trim() || undefined : undefined,
      note: orderNote.trim() || undefined,
      lines: mappedLines,
      courseFiringEnabled,
      store,
      actorName,
      actorEmail,
    });
  };

  const handleSendToKitchen = async () => {
    if (readOnly || submitting) return;
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const wasAppend = Boolean(activeTableOrder);
      const order = await submitKitchenOrder();
      if (!order) return;
      clearTicket();
      setNotice(
        wasAppend
          ? isMy
            ? `စားပွဲ ${selectedTable?.code} ၏ အော်ဒါ ${order.orderNo} သို့ ထပ်တိုးပြီး မီးဖိုချောင်ပို့ပြီးပါပြီ။`
            : `Added items to ${order.orderNo} (${selectedTable?.code}) and sent to KDS.`
          : isMy
            ? `အော်ဒါ ${order.orderNo} ကို မီးဖိုချောင် (KDS) သို့ ပို့ပြီးပါပြီ။`
            : `Order ${order.orderNo} sent to Kitchen Display (KDS).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send order to kitchen.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenCheckout = async () => {
    if (readOnly || submitting) return;
    setError(null);
    setNotice(null);
    if (lines.length === 0 && activeTableOrder) {
      setCheckoutOrder(activeTableOrder);
      return;
    }
    setSubmitting(true);
    try {
      const order = await submitKitchenOrder();
      if (!order) return;
      clearTicket();
      setCheckoutOrder(order);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare checkout.');
    } finally {
      setSubmitting(false);
    }
  };

  const courseCounts = useMemo(() => {
    const map: Record<string, number> = { all: menuItems.length };
    for (const c of COURSE_OPTIONS) map[c.id] = 0;
    for (const p of menuItems) {
      const key = p.course ?? 'main';
      map[key] = (map[key] ?? 0) + 1;
    }
    return map;
  }, [menuItems]);

  return (
    <>
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Restaurant Menu Catalog */}
        <div className="xl:col-span-8 space-y-4">
          {/* Search + Course / Menu Categories */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={isMy ? 'ဟင်းပွဲအမည် သို့မဟုတ် SKU ရှာရန်...' : 'Search menu dishes or SKU...'}
                  className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                />
              </div>
              {onOpenKds && (
                <button
                  type="button"
                  onClick={onOpenKds}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <ChefHat className="w-4 h-4" />
                  <span>{isMy ? 'မီးဖိုချောင် (KDS)' : 'Open KDS'}</span>
                </button>
              )}
              {onOpenMenu && (
                <button
                  type="button"
                  onClick={onOpenMenu}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <UtensilsCrossed className="w-3.5 h-3.5" />
                  <span>{isMy ? 'မီနူး စီမံရန်' : 'Menu & Modifiers'}</span>
                </button>
              )}
            </div>

            {/* Course Tabs: Starter, Main Dish, Dessert, Drinks */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => {
                  setCourseFilter('all');
                  setCategoryFilter('all');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  courseFilter === 'all' && categoryFilter === 'all'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                }`}
              >
                {isMy ? 'အားလုံး' : 'All'} ({courseCounts.all})
              </button>
              {COURSE_OPTIONS.map((c) => {
                const label =
                  c.id === 'main'
                    ? isMy
                      ? 'ပင်မဟင်းလျာ'
                      : 'Main Dish'
                    : c.id === 'drink'
                      ? isMy
                        ? 'အအေး/သောက်စရာ'
                        : 'Drinks'
                      : isMy
                        ? c.labelMm
                        : c.label;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setCourseFilter(c.id);
                      setCategoryFilter('all');
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      courseFilter === c.id
                        ? 'bg-emerald-700 text-white'
                        : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label} ({courseCounts[c.id] ?? 0})
                  </button>
                );
              })}
              {menuCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setCategoryFilter(cat.id);
                    setCourseFilter('all');
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === cat.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isMy && cat.nameMm ? cat.nameMm : cat.name}
                </button>
              ))}
            </div>
          </div>

          {/* Empty State when no restaurant menu items exist */}
          {menuItems.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl py-16 px-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto">
                <UtensilsCrossed className="w-6 h-6 text-emerald-700" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-slate-900">
                  {isMy ? 'စားသောက်ဆိုင် မီနူးပစ္စည်း မရှိသေးပါ' : 'No restaurant menu items yet'}
                </h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {isMy
                    ? 'Retail ကုန်ပစ္စည်းများကို Restaurant mode တွင် ဖော်ပြမထားပါ။ Menu & Modifiers တွင် ဟင်းပွဲများ၊ အစပ်အဆင့်နှင့် အပိုထည့်စရာများ ထည့်သွင်းပါ။'
                    : 'Retail products are kept separate from Restaurant mode. Add dishes, courses, spice levels, and add-ons in Menu & Modifiers to start taking orders.'}
                </p>
              </div>
              {onOpenMenu && (
                <button
                  type="button"
                  onClick={onOpenMenu}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{isMy ? 'Menu & Modifiers သို့ သွားမည်' : 'Go to Menu & Modifiers'}</span>
                </button>
              )}
            </div>
          ) : filteredMenu.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl py-14 text-center space-y-2">
              <UtensilsCrossed className="w-7 h-7 text-slate-300 mx-auto" />
              <div className="text-sm font-medium text-slate-900">
                {isMy ? 'ကိုက်ညီသော ဟင်းပွဲမတွေ့ပါ' : 'No matching menu items'}
              </div>
              <p className="text-xs text-slate-500">
                {isMy ? 'ရှာဖွေမှု သို့မဟုတ် Category ကို ပြန်ရှင်းကြည့်ပါ။' : 'Try clearing your search or selecting All courses.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3.5">
              {filteredMenu.map((dish) => {
                const stationMeta = KITCHEN_STATIONS.find((s) => s.id === (dish.station ?? 'hot'));
                const modCount = dish.modifierGroups?.length ?? 0;
                return (
                  <button
                    key={dish.id}
                    type="button"
                    onClick={() => openModifierPicker(dish)}
                    className="group text-left bg-white border border-slate-200 hover:border-emerald-700 rounded-xl overflow-hidden flex flex-col transition-colors cursor-pointer"
                  >
                    <div className="aspect-[4/3] w-full bg-slate-100 overflow-hidden relative flex items-center justify-center">
                      <ProductImage
                        product={dish}
                        localSrc={localImages[dish.id]}
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                        iconClassName="w-8 h-8 text-slate-300"
                      />
                      <span className="absolute top-2 left-2 px-2 py-0.5 text-[10px] font-medium rounded bg-slate-900/75 text-white">
                        {isMy ? stationMeta?.labelMm : stationMeta?.label}
                      </span>
                    </div>
                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <div className="text-sm font-medium text-slate-900 line-clamp-2 leading-snug">
                          {isMy && dish.nameMm ? dish.nameMm : dish.name}
                        </div>
                        {dish.allergens && dish.allergens.length > 0 && (
                          <div className="text-[10px] text-amber-700 mt-1 truncate">
                            {dish.allergens.join(', ')}
                          </div>
                        )}
                      </div>
                      <div className="flex items-end justify-between gap-2 pt-1">
                        <span className="text-sm font-semibold font-mono tabular-nums text-slate-900">
                          {formatMoney(dish.retailPrice, store.currency)}
                        </span>
                        {modCount > 0 && (
                          <span className="text-[10px] font-medium text-emerald-700 shrink-0">
                            {isMy ? `ရွေးချယ်စရာ ${modCount}` : `${modCount} option${modCount > 1 ? 's' : ''}`}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Order Ticket, Table Selector, KDS & Split Checkout */}
        <div className="xl:col-span-4 bg-white border-2 border-emerald-600/40 rounded-xl flex flex-col xl:sticky xl:top-20 max-h-[calc(100vh-6rem)]">
          <div className="px-4 py-3 border-b border-emerald-200 bg-emerald-50/70 flex items-center justify-between rounded-t-[10px]">
            <div className="flex items-center gap-2">
              <UtensilsCrossed className="w-4 h-4 text-emerald-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                {isMy ? 'အော်ဒါ လက်မှတ်' : 'Order Ticket'}
              </h3>
              <span className="text-xs text-slate-500 tabular-nums">({lines.length})</span>
            </div>
            {lines.length > 0 && (
              <button
                type="button"
                onClick={clearTicket}
                className="text-xs text-slate-500 hover:text-red-700 cursor-pointer"
              >
                {isMy ? 'ရှင်းမည်' : 'Clear'}
              </button>
            )}
          </div>

          {/* Order Type + Table Selector */}
          <div className="px-4 py-3 border-b border-slate-100 space-y-2.5 text-xs">
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'dine_in', label: isMy ? 'ဆိုင်စား' : 'Dine-in', icon: UtensilsCrossed },
                  { id: 'takeaway', label: isMy ? 'ပါဆယ်' : 'Takeaway', icon: ShoppingBag },
                  { id: 'delivery', label: isMy ? 'ပို့ဆောင်' : 'Delivery', icon: Bike },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleOrderTypeChange(id)}
                  className={`inline-flex items-center justify-center gap-1 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                    orderType === id
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {orderType === 'dine_in' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-medium text-slate-600">
                    {isMy ? 'စားပွဲ ရွေးရန်' : 'Select Table'}
                  </label>
                  {onOpenTables && (
                    <button
                      type="button"
                      onClick={onOpenTables}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:underline cursor-pointer"
                    >
                      <LayoutGrid className="w-3 h-3" />
                      <span>{isMy ? 'Tables & Floor' : 'Tables & Floor'}</span>
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={selectedTableId}
                    onChange={(e) => setSelectedTableId(e.target.value)}
                    className="col-span-2 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                  >
                    <option value="">
                      {activeTables.length === 0
                        ? isMy
                          ? 'စားပွဲမရှိသေးပါ'
                          : 'No tables configured'
                        : isMy
                          ? '-- စားပွဲရွေးပါ --'
                          : '-- Choose table --'}
                    </option>
                    {activeTables.map((tb) => {
                      const statusMeta = TABLE_STATUS_META[tb.status];
                      return (
                        <option key={tb.id} value={tb.id}>
                          {tb.code} · {tb.name} ({tb.seats}p · {isMy ? statusMeta.labelMm : statusMeta.label})
                        </option>
                      );
                    })}
                  </select>
                  <div className="flex items-center gap-1 px-2 bg-slate-50 border border-slate-200 rounded-lg">
                    <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={guestCount}
                      onChange={(e) => setGuestCount(Math.max(1, Number(e.target.value) || 1))}
                      title={isMy ? 'ဧည့်သည်အရေအတွက်' : 'Guest count'}
                      className="w-full py-1.5 bg-transparent text-xs font-mono tabular-nums text-center focus:outline-none"
                    />
                  </div>
                </div>

                {activeTableOrder && (
                  <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg flex items-center justify-between gap-2 text-[11px] text-amber-950">
                    <span className="truncate font-medium">
                      {isMy ? 'ဖွင့်ထားသော အော်ဒါ:' : 'Open ticket:'} {activeTableOrder.orderNo} (
                      {activeTableOrder.items.length} items)
                    </span>
                    <button
                      type="button"
                      onClick={() => setCheckoutOrder(activeTableOrder)}
                      className="font-semibold text-amber-900 underline whitespace-nowrap cursor-pointer"
                    >
                      {isMy ? 'ဘေလ်ရှင်း' : 'Settle'}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder={isMy ? 'အမည် (Optional)' : 'Customer name'}
                    className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                  <input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder={isMy ? 'ဖုန်းနံပါတ်' : 'Phone'}
                    className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-emerald-700"
                  />
                </div>
                {orderType === 'delivery' && (
                  <input
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.target.value)}
                    placeholder={isMy ? 'ပို့ဆောင်ရမည့် လိပ်စာ' : 'Delivery address'}
                    className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                )}
              </div>
            )}
          </div>

          {/* Ticket Lines */}
          <div className="flex-1 overflow-y-auto px-4 py-2 divide-y divide-slate-100 min-h-[120px]">
            {lines.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                {isMy
                  ? 'မီနူးမှ ဟင်းပွဲများကို နှိပ်ပြီး အော်ဒါထည့်ပါ။'
                  : 'Tap dishes from the menu to build an order.'}
              </div>
            ) : (
              lines.map((line) => {
                const unitPrice = computeItemUnitPrice(
                  line.product.retailPrice,
                  line.selectedModifiers,
                );
                return (
                  <div key={line.lineId} className="py-2.5 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 truncate">
                          {isMy && line.product.nameMm ? line.product.nameMm : line.product.name}
                        </div>
                        {line.selectedModifiers.length > 0 && (
                          <div className="text-[10px] text-emerald-700">
                            {line.selectedModifiers.map((m) => m.optionName).join(', ')}
                          </div>
                        )}
                        {line.note && (
                          <div className="text-[10px] text-amber-700 italic">Note: {line.note}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setLines((prev) => prev.filter((l) => l.lineId !== line.lineId))
                        }
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateLineQty(line.lineId, -1)}
                          className="w-7 h-7 flex items-center justify-center rounded border border-slate-200 hover:bg-slate-100 cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-8 text-center text-xs font-mono tabular-nums font-semibold">
                          {line.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateLineQty(line.lineId, 1)}
                          className="w-7 h-7 flex items-center justify-center rounded border border-slate-200 hover:bg-slate-100 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                      <span className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                        {formatMoney(unitPrice * line.qty, store.currency)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Totals, Service Charge, Tips & Action Buttons */}
          <div className="p-4 border-t border-slate-200 bg-slate-50/70 space-y-3 rounded-b-xl text-xs">
            <input
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              placeholder={isMy ? 'မီးဖိုချောင် မှာကြားချက် (Optional)' : 'Kitchen note (optional)'}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] focus:outline-none focus:border-emerald-700"
            />

            <div className="space-y-1.5 tabular-nums">
              <div className="flex justify-between text-slate-600">
                <span>{isMy ? 'စုစုပေါင်း' : 'Subtotal'}</span>
                <span className="font-mono">{formatMoney(baseTotals.subtotal, store.currency)}</span>
              </div>

              <div className="flex items-center justify-between gap-2 text-slate-600">
                <span>{isMy ? 'လျှော့ဈေး' : 'Discount'}</span>
                <input
                  type="number"
                  min={0}
                  value={discountAmount || ''}
                  onChange={(e) => setDiscountAmount(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0"
                  className="w-24 px-2 py-1 text-right font-mono bg-white border border-slate-200 rounded"
                />
              </div>

              {orderType === 'dine_in' && (
                <div className="flex items-center justify-between gap-2 text-slate-600">
                  <span>{isMy ? 'ဝန်ဆောင်ခ (%)' : 'Service Charge (%)'}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={30}
                      step="0.5"
                      value={serviceChargePct || ''}
                      onChange={(e) =>
                        setServiceChargePct(Math.max(0, Math.min(30, Number(e.target.value) || 0)))
                      }
                      placeholder="0"
                      className="w-16 px-2 py-1 text-right font-mono bg-white border border-slate-200 rounded"
                    />
                    <span className="font-mono text-[11px] text-slate-500 min-w-[54px] text-right">
                      {formatMoney(baseTotals.serviceChargeAmount, store.currency)}
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between text-slate-600">
                  <span>{isMy ? 'Tip (မုန့်ဖိုး)' : 'Tip'}</span>
                  <span className="font-mono">{formatMoney(computedTipAmount, store.currency)}</span>
                </div>
                <div className="flex items-center gap-1">
                  {tipPresets.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => {
                        setTipPct(pct);
                        setCustomTip('');
                      }}
                      className={`flex-1 py-1 text-[10px] font-semibold rounded border cursor-pointer ${
                        tipPct === pct
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                  <input
                    type="number"
                    min={0}
                    value={customTip}
                    onChange={(e) => {
                      setTipPct(null);
                      setCustomTip(e.target.value);
                    }}
                    placeholder={isMy ? 'ကိုယ်တိုင်' : 'Custom'}
                    className="w-20 px-1.5 py-1 text-[10px] text-right font-mono bg-white border border-slate-200 rounded"
                  />
                </div>
              </div>

              {baseTotals.taxAmount > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>
                    {store.taxLabel || 'Tax'} ({store.taxRate}%)
                  </span>
                  <span className="font-mono">{formatMoney(baseTotals.taxAmount, store.currency)}</span>
                </div>
              )}

              <div className="flex justify-between text-base font-semibold text-slate-900 pt-2 border-t border-slate-200">
                <span>{isMy ? 'ပေးချေရန်' : 'Total'}</span>
                <span className="font-mono">{formatMoney(grandTotal, store.currency)}</span>
              </div>
            </div>

            {notice && (
              <div className="p-2 text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>{notice}</span>
              </div>
            )}

            {error && (
              <div className="p-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                disabled={readOnly || submitting || lines.length === 0}
                onClick={() => void handleSendToKitchen()}
                className="w-full py-2.5 px-3 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ChefHat className="w-4 h-4" />
                )}
                <span>
                  {activeTableOrder
                    ? isMy
                      ? 'မီးဖိုချောင် အော်ဒါထပ်တိုးမည် (KDS)'
                      : 'Add & Send to Kitchen (KDS)'
                    : isMy
                      ? 'မီးဖိုချောင်သို့ ပို့မည် (KDS)'
                      : 'Send to Kitchen (KDS)'}
                </span>
              </button>

              <button
                type="button"
                disabled={readOnly || submitting || (lines.length === 0 && !activeTableOrder)}
                onClick={() => void handleOpenCheckout()}
                className="w-full py-2 px-3 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-50 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <CreditCard className="w-4 h-4" />
                <span>
                  {lines.length === 0 && activeTableOrder
                    ? isMy
                      ? `ဘေလ်ရှင်းမည် / Split Bill · ${activeTableOrder.orderNo}`
                      : `Settle / Split Bill · ${activeTableOrder.orderNo}`
                    : isMy
                      ? `ငွေရှင်း / Split Bill · ${formatMoney(grandTotal, store.currency)}`
                      : `Checkout / Split Bill · ${formatMoney(grandTotal, store.currency)}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Modifier Picker Modal */}
      {pickingProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {isMy && pickingProduct.nameMm ? pickingProduct.nameMm : pickingProduct.name}
                </h3>
                <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                  {formatMoney(
                    computeItemUnitPrice(pickingProduct.retailPrice, pickedMods),
                    store.currency,
                  )}{' '}
                  each
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickingProduct(null)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[60vh] overflow-y-auto">
              {(pickingProduct.modifierGroups ?? []).map((grp) => (
                <div key={grp.id} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {isMy && grp.nameMm ? grp.nameMm : grp.name}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {grp.required ? (isMy ? 'မဖြစ်မနေ' : 'Required') : isMy ? 'ရွေးနိုင်' : 'Optional'}
                      {grp.multiSelect ? (isMy ? ' · အများရွေး' : ' · Multi') : ''}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {grp.options.map((opt) => {
                      const active = pickedMods.some(
                        (m) => m.groupId === grp.id && m.optionId === opt.id,
                      );
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            toggleModifierOption(grp.id, grp.name, grp.multiSelect, opt)
                          }
                          className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-emerald-50 border-emerald-600 text-emerald-950 font-semibold'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <div className="truncate">{isMy && opt.nameMm ? opt.nameMm : opt.name}</div>
                          {opt.priceDelta > 0 && (
                            <div className="text-[10px] font-mono text-emerald-700">
                              +{formatMoney(opt.priceDelta, store.currency)}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              <div className="space-y-1.5">
                <label className="block font-semibold text-slate-900">
                  {isMy ? 'အထူးမှာကြားချက်' : 'Special Instructions'}
                </label>
                <input
                  value={pickedNote}
                  onChange={(e) => setPickedNote(e.target.value)}
                  placeholder={isMy ? 'ဥပမာ- ဆားလျှော့၊ ကြက်သွန်မထည့်' : 'e.g. No cilantro, less oil'}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">
                  {isMy ? 'အရေအတွက်' : 'Quantity'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPickedQty((q) => Math.max(1, q - 1))}
                    className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center hover:bg-slate-50 cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-8 text-center text-sm font-mono font-semibold tabular-nums">
                    {pickedQty}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPickedQty((q) => q + 1)}
                    className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center hover:bg-slate-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {pickerError && (
                <div className="p-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {pickerError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPickingProduct(null)}
                className="px-3.5 py-2 text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                {isMy ? 'ပယ်ဖျက်' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={confirmModifierSelection}
                className="px-4 py-2 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
              >
                {isMy ? 'ထည့်မည်' : 'Add to Order'} ·{' '}
                {formatMoney(
                  computeItemUnitPrice(pickingProduct.retailPrice, pickedMods) * pickedQty,
                  store.currency,
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Split Bill / Tips / Service Charge Checkout Modal */}
      {checkoutOrder && (
        <OrderCheckoutModal
          order={checkoutOrder}
          store={store}
          products={products}
          defaultWarehouseId={defaultWarehouseId}
          lang={lang}
          actorName={actorName}
          actorEmail={actorEmail}
          allowSplitAndTips
          initialDiscountAmount={discountAmount || undefined}
          initialServiceChargePct={effectiveServiceChargePct}
          initialTipAmount={computedTipAmount || undefined}
          onClose={() => setCheckoutOrder(null)}
          onSettled={({ sale, fullyPaid }) => {
            setCheckoutOrder(null);
            setNotice(
              fullyPaid
                ? isMy
                  ? `ဘေလ်ရှင်းပြီးပါပြီ (${sale.invoiceNo})`
                  : `Bill settled (${sale.invoiceNo}).`
                : isMy
                  ? `တစ်စိတ်တစ်ပိုင်း ငွေရှင်းပြီးပါပြီ (${sale.invoiceNo})`
                  : `Partial payment recorded (${sale.invoiceNo}).`,
            );
            onSaleCompleted(sale);
          }}
        />
      )}
    </>
  );
}
