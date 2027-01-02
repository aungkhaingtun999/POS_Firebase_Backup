import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  OperationType,
  auth,
  commitOfflineSafe,
  db,
  handleFirestoreError,
} from '../lib/firebase';
import { generateDocCode, todayIsoDate } from '../lib/format';
import { assertTenantScope, generateIdempotencyKey } from '../lib/resilience';
import {
  computeIngredientDeductions,
  computeItemUnitPrice,
  computeRecipeCost,
  computeRestaurantOrderTotals,
  deriveOrderStatusFromItems,
} from '../lib/restaurant';
import {
  getOrderUnpaidAmount,
  isOrderOpenAndUnpaid,
  TableTransitionError,
  validateTableTransition,
  type TableTransitionSource,
} from '../lib/tableStateMachine';
import type {
  CourseType,
  CurrencyCode,
  Ingredient,
  KitchenOrder,
  KitchenOrderItem,
  KitchenOrderStatus,
  KitchenStation,
  ModifierGroup,
  OrderSource,
  OrderType,
  PaymentMethod,
  Product,
  RecipeIngredientLink,
  RestaurantTable,
  Sale,
  SaleItem,
  SelectedModifier,
  SplitPaymentPart,
  StoreSettings,
  TableStatus,
} from '../types/erp';

function subCol(storeId: string, name: string) {
  return collection(db, 'stores', assertTenantScope(storeId), name);
}

function makeOrderItemId(): string {
  return `itm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// ============================================================
// Table Management
// ============================================================

export interface SaveTableInput {
  id?: string;
  code: string;
  name: string;
  zone: string;
  seats: number;
  status?: TableStatus;
  sortOrder?: number;
  isActive?: boolean;
}

export async function saveRestaurantTable(storeId: string, input: SaveTableInput): Promise<string> {
  const cleanStoreId = assertTenantScope(storeId);
  const col = subCol(cleanStoreId, 'tables');
  const ref = input.id ? doc(col, input.id) : doc(col);
  const payload = stripUndefined({
    ownerId: cleanStoreId,
    code: input.code.trim().toUpperCase().slice(0, 24),
    name: input.name.trim().slice(0, 60),
    zone: input.zone.trim().slice(0, 40) || 'Main Hall',
    seats: Math.max(1, Math.min(40, Math.round(Number(input.seats) || 4))),
    status: input.status ?? 'free',
    sortOrder: Math.max(0, Math.round(Number(input.sortOrder) || 0)),
    isActive: input.isActive ?? true,
    updatedAt: serverTimestamp(),
    ...(input.id ? {} : { createdAt: serverTimestamp() }),
  });

  try {
    await commitOfflineSafe(
      input.id ? updateDoc(ref, payload) : setDoc(ref, payload),
      `Save table ${input.code}`,
    );
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, input.id ? OperationType.UPDATE : OperationType.CREATE, ref.path);
  }
}

/**
 * Authoritatively fetches any open/unpaid bill linked to a table (either via `activeOrderId`
 * or via a bounded `tableId` query) to prevent orphan open bills and stale UI bypasses.
 */
async function findAuthoritativeOpenOrderForTable(
  storeId: string,
  tableId: string,
  activeOrderId?: string,
): Promise<KitchenOrder | null> {
  if (activeOrderId) {
    const linkedSnap = await getDoc(doc(subCol(storeId, 'kitchenOrders'), activeOrderId));
    if (linkedSnap.exists()) {
      const linked = { id: linkedSnap.id, ...(linkedSnap.data() as Omit<KitchenOrder, 'id'>) };
      if (isOrderOpenAndUnpaid(linked)) {
        return linked;
      }
    }
  }
  const q = query(subCol(storeId, 'kitchenOrders'), where('tableId', '==', tableId), limit(10));
  const snap = await getDocs(q);
  for (const d of snap.docs) {
    const ord = { id: d.id, ...(d.data() as Omit<KitchenOrder, 'id'>) };
    if (isOrderOpenAndUnpaid(ord)) {
      return ord;
    }
  }
  return null;
}

export interface UpdateTableStatusExtras {
  clearOrder?: boolean;
  source?: TableTransitionSource;
  currency?: CurrencyCode;
}

export async function updateTableStatus(
  storeId: string,
  tableId: string,
  status: TableStatus,
  extras?: UpdateTableStatusExtras,
): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const ref = doc(subCol(cleanStoreId, 'tables'), tableId);
  const source: TableTransitionSource = extras?.source ?? 'manual';
  const currency: CurrencyCode = extras?.currency ?? 'MMK';

  // Authoritative server/Firestore check — never trust stale client UI state alone.
  const tableSnap = await getDoc(ref);
  if (!tableSnap.exists()) {
    throw new Error('Selected table no longer exists.');
  }
  const freshTable = { id: tableSnap.id, ...(tableSnap.data() as Omit<RestaurantTable, 'id'>) };
  const openOrder = await findAuthoritativeOpenOrderForTable(
    cleanStoreId,
    tableId,
    freshTable.activeOrderId,
  );

  const check = validateTableTransition({
    from: freshTable.status,
    to: status,
    activeOrder: openOrder,
    source,
    currency,
  });
  if (!check.ok) {
    throw new TableTransitionError(check.reason, check.code, check.unpaidAmount);
  }

  const patch: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  if (check.clearOrder || extras?.clearOrder) {
    // Defense-in-depth: never clear activeOrderId while an open unpaid bill exists.
    if (openOrder && source === 'manual') {
      throw new TableTransitionError(
        `Settle the bill first (Unpaid: ${getOrderUnpaidAmount(openOrder).toLocaleString('en-US')} ${currency === 'MMK' ? 'Ks' : currency})`,
        'UNPAID_BILL',
        getOrderUnpaidAmount(openOrder),
      );
    }
    patch.activeOrderId = '';
    patch.activeGuestCount = 0;
    patch.occupiedSinceMs = 0;
    patch.mergedWithTableIds = [];
  }

  try {
    await commitOfflineSafe(updateDoc(ref, patch), `Set table status → ${status}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, ref.path);
  }
}

/**
 * Reverts a table from Cleaning back to Occupied strictly for the 5s Undo action immediately
 * after bill settlement. The underlying order/sale stays Settled (never creates an orphan unpaid bill).
 */
export async function undoTableCleaningAfterSettle(
  storeId: string,
  tableId: string,
  snapshot: { orderId?: string; guestCount?: number; occupiedSinceMs?: number },
): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const ref = doc(subCol(cleanStoreId, 'tables'), tableId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const fresh = snap.data() as RestaurantTable;
  if (fresh.status !== 'cleaning') return;
  try {
    await commitOfflineSafe(
      updateDoc(ref, {
        status: 'occupied',
        activeOrderId: snapshot.orderId ?? '',
        activeGuestCount: snapshot.guestCount ?? 0,
        occupiedSinceMs: snapshot.occupiedSinceMs ?? Date.now(),
        updatedAt: serverTimestamp(),
      }),
      'Undo table Cleaning → Occupied',
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, ref.path);
  }
}

/**
 * Reverts a table from Free back to Cleaning strictly for the 5s Undo action after Mark Clean.
 */
export async function undoMarkTableClean(storeId: string, tableId: string): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const ref = doc(subCol(cleanStoreId, 'tables'), tableId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const fresh = snap.data() as RestaurantTable;
  if (fresh.status !== 'free') return;
  try {
    await commitOfflineSafe(
      updateDoc(ref, {
        status: 'cleaning',
        updatedAt: serverTimestamp(),
      }),
      'Undo Mark Clean → Cleaning',
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, ref.path);
  }
}

export async function deleteRestaurantTable(storeId: string, tableId: string): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const ref = doc(subCol(cleanStoreId, 'tables'), tableId);
  const tableSnap = await getDoc(ref);
  if (tableSnap.exists()) {
    const freshTable = { id: tableSnap.id, ...(tableSnap.data() as Omit<RestaurantTable, 'id'>) };
    const openOrder = await findAuthoritativeOpenOrderForTable(
      cleanStoreId,
      tableId,
      freshTable.activeOrderId,
    );
    if (openOrder) {
      throw new TableTransitionError(
        'Cannot delete a table with an open unpaid bill.',
        'UNPAID_BILL',
        getOrderUnpaidAmount(openOrder),
      );
    }
  }
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, ref.path);
  }
}

/**
 * Atomically transfers an active order from one table to another free table.
 */
export async function transferTableOrder(
  storeId: string,
  fromTable: RestaurantTable,
  toTable: RestaurantTable,
  order: KitchenOrder,
  currency: CurrencyCode = 'MMK',
): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const toRef = doc(subCol(cleanStoreId, 'tables'), toTable.id);
  const toSnap = await getDoc(toRef);
  if (!toSnap.exists()) {
    throw new Error('Destination table no longer exists.');
  }
  const freshDest = { id: toSnap.id, ...(toSnap.data() as Omit<RestaurantTable, 'id'>) };
  const destOpenOrder = await findAuthoritativeOpenOrderForTable(
    cleanStoreId,
    freshDest.id,
    freshDest.activeOrderId,
  );
  const destCheck = validateTableTransition({
    from: freshDest.status,
    to: 'occupied',
    activeOrder: destOpenOrder,
    source: 'table_transfer',
    currency,
  });
  if (!destCheck.ok) {
    throw new TableTransitionError(destCheck.reason, destCheck.code, destCheck.unpaidAmount);
  }

  const batch = writeBatch(db);
  const fromRef = doc(subCol(cleanStoreId, 'tables'), fromTable.id);
  const orderRef = doc(subCol(cleanStoreId, 'kitchenOrders'), order.id);

  batch.update(fromRef, {
    status: 'free',
    activeOrderId: '',
    activeGuestCount: 0,
    occupiedSinceMs: 0,
    mergedWithTableIds: [],
    updatedAt: serverTimestamp(),
  });
  batch.update(toRef, {
    status: 'occupied',
    activeOrderId: order.id,
    activeGuestCount: order.guestCount,
    occupiedSinceMs: fromTable.occupiedSinceMs || order.createdAtMs || Date.now(),
    updatedAt: serverTimestamp(),
  });
  batch.update(orderRef, {
    tableId: toTable.id,
    tableName: `${toTable.code} · ${toTable.name}`,
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  });

  try {
    await commitOfflineSafe(batch.commit(), `Transfer ${fromTable.code} → ${toTable.code}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${cleanStoreId}/tables`);
  }
}

/**
 * Atomically merges a secondary table into a primary table, combining active order items when both have orders.
 */
export async function mergeRestaurantTables(
  storeId: string,
  primaryTable: RestaurantTable,
  secondaryTable: RestaurantTable,
  primaryOrder: KitchenOrder | null,
  secondaryOrder: KitchenOrder | null,
  store: StoreSettings,
): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const batch = writeBatch(db);
  const primaryRef = doc(subCol(cleanStoreId, 'tables'), primaryTable.id);
  const secondaryRef = doc(subCol(cleanStoreId, 'tables'), secondaryTable.id);
  const mergedIds = Array.from(
    new Set([...(primaryTable.mergedWithTableIds ?? []), secondaryTable.id]),
  );

  if (primaryOrder && secondaryOrder) {
    const combinedItems = [...primaryOrder.items, ...secondaryOrder.items];
    const totals = computeRestaurantOrderTotals({
      items: combinedItems,
      discountAmount: primaryOrder.discountAmount + secondaryOrder.discountAmount,
      serviceChargePct: primaryOrder.serviceChargePct ?? store.serviceChargePct ?? 0,
      taxRate: store.taxRate ?? 0,
      taxMode: store.taxMode ?? 'exclusive',
      tipAmount: primaryOrder.tipAmount + secondaryOrder.tipAmount,
    });
    const combinedGuests = primaryOrder.guestCount + secondaryOrder.guestCount;

    batch.update(doc(subCol(cleanStoreId, 'kitchenOrders'), primaryOrder.id), {
      items: combinedItems,
      guestCount: combinedGuests,
      status: deriveOrderStatusFromItems(combinedItems),
      subtotal: totals.subtotal,
      discountAmount: totals.discountAmount,
      serviceChargeAmount: totals.serviceChargeAmount,
      taxAmount: totals.taxAmount,
      total: totals.total,
      note: [primaryOrder.note, `Merged from ${secondaryTable.code}`].filter(Boolean).join(' · '),
      updatedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(subCol(cleanStoreId, 'kitchenOrders'), secondaryOrder.id), {
      status: 'cancelled',
      paidStatus: 'voided',
      note: `Merged into ${primaryOrder.orderNo} (${primaryTable.code})`,
      closedAtMs: Date.now(),
      updatedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
    batch.update(primaryRef, {
      activeGuestCount: combinedGuests,
      mergedWithTableIds: mergedIds,
      updatedAt: serverTimestamp(),
    });
  } else if (!primaryOrder && secondaryOrder) {
    batch.update(doc(subCol(cleanStoreId, 'kitchenOrders'), secondaryOrder.id), {
      tableId: primaryTable.id,
      tableName: `${primaryTable.code} · ${primaryTable.name}`,
      updatedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
    batch.update(primaryRef, {
      status: 'occupied',
      activeOrderId: secondaryOrder.id,
      activeGuestCount: secondaryOrder.guestCount,
      occupiedSinceMs: secondaryTable.occupiedSinceMs || Date.now(),
      mergedWithTableIds: mergedIds,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.update(primaryRef, {
      mergedWithTableIds: mergedIds,
      updatedAt: serverTimestamp(),
    });
  }

  batch.update(secondaryRef, {
    status: 'free',
    activeOrderId: '',
    activeGuestCount: 0,
    occupiedSinceMs: 0,
    mergedWithTableIds: [],
    updatedAt: serverTimestamp(),
  });

  try {
    await commitOfflineSafe(batch.commit(), `Merge ${secondaryTable.code} into ${primaryTable.code}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${cleanStoreId}/tables`);
  }
}

// ============================================================
// Kitchen & Table Orders (KDS)
// ============================================================

export interface NewOrderLineInput {
  product: Product;
  qty: number;
  selectedModifiers?: SelectedModifier[];
  note?: string;
  fireImmediately?: boolean;
}

export interface CreateKitchenOrderInput {
  orderType: Exclude<OrderType, 'retail'>;
  source?: OrderSource;
  externalOrderRef?: string;
  table?: RestaurantTable | null;
  guestCount?: number;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  note?: string;
  lines: NewOrderLineInput[];
  courseFiringEnabled?: boolean;
  store: StoreSettings;
  actorName?: string;
  actorEmail?: string;
}

export async function createKitchenOrder(
  storeId: string,
  input: CreateKitchenOrderInput,
): Promise<KitchenOrder> {
  const cleanStoreId = assertTenantScope(storeId);
  const nowMs = Date.now();

  if (input.table) {
    const tblSnap = await getDoc(doc(subCol(cleanStoreId, 'tables'), input.table.id));
    if (!tblSnap.exists()) {
      throw new Error('Selected table no longer exists.');
    }
    const freshTable = { id: tblSnap.id, ...(tblSnap.data() as Omit<RestaurantTable, 'id'>) };
    const existingOpen = await findAuthoritativeOpenOrderForTable(
      cleanStoreId,
      freshTable.id,
      freshTable.activeOrderId,
    );
    const transitionCheck = validateTableTransition({
      from: freshTable.status,
      to: 'occupied',
      activeOrder: existingOpen,
      source: 'order_opened',
      currency: input.store.currency,
    });
    if (!transitionCheck.ok) {
      throw new TableTransitionError(
        transitionCheck.reason,
        transitionCheck.code,
        transitionCheck.unpaidAmount,
      );
    }
  }

  const orderRef = doc(subCol(cleanStoreId, 'kitchenOrders'));
  const orderNo = generateDocCode(
    input.orderType === 'dine_in' ? 'TBL' : input.orderType === 'takeaway' ? 'TWY' : input.orderType === 'qr_order' ? 'QRO' : 'DLV',
  );

  const items: KitchenOrderItem[] = input.lines.map((line) => {
    const course: CourseType = line.product.course ?? 'main';
    const station: KitchenStation = line.product.station ?? 'hot';
    const fired = input.courseFiringEnabled
      ? line.fireImmediately !== false && (course === 'drink' || course === 'starter')
      : true;
    return stripUndefined({
      id: makeOrderItemId(),
      productId: line.product.id,
      name: line.product.name,
      nameMm: line.product.nameMm,
      sku: line.product.sku,
      qty: Math.max(1, Number(line.qty) || 1),
      unitPrice: computeItemUnitPrice(line.product.retailPrice, line.selectedModifiers),
      unitCost: line.product.lastCost || 0,
      station,
      course,
      selectedModifiers: line.selectedModifiers?.length ? line.selectedModifiers : undefined,
      note: line.note?.trim().slice(0, 140) || undefined,
      status: 'pending' as KitchenOrderStatus,
      fired,
      paidQty: 0,
      addedAtMs: nowMs,
    }) as unknown as KitchenOrderItem;
  });

  // Always fire at least all items if nothing was auto-fired (e.g. only mains ordered without holding)
  if (!items.some((i) => i.fired)) {
    items.forEach((i) => {
      i.fired = true;
    });
  }

  const firedCourses = Array.from(new Set(items.filter((i) => i.fired).map((i) => i.course)));
  const svcPct =
    input.orderType === 'dine_in' || input.orderType === 'qr_order'
      ? Math.max(0, Number(input.store.serviceChargePct) || 0)
      : 0;
  const totals = computeRestaurantOrderTotals({
    items,
    discountAmount: 0,
    serviceChargePct: svcPct,
    taxRate: input.store.taxRate ?? 0,
    taxMode: input.store.taxMode ?? 'exclusive',
    tipAmount: 0,
  });

  const payload = stripUndefined({
    ownerId: cleanStoreId,
    orderNo,
    orderType: input.orderType,
    source: input.source ?? 'pos',
    externalOrderRef: input.externalOrderRef?.slice(0, 64),
    tableId: input.table?.id,
    tableName: input.table ? `${input.table.code} · ${input.table.name}` : undefined,
    guestCount: Math.max(1, Math.round(Number(input.guestCount) || 1)),
    customerName: input.customerName?.trim().slice(0, 80),
    customerPhone: input.customerPhone?.trim().slice(0, 40),
    deliveryAddress: input.deliveryAddress?.trim().slice(0, 200),
    waiterName: input.actorName || auth.currentUser?.displayName || undefined,
    waiterEmail: input.actorEmail || auth.currentUser?.email || undefined,
    items,
    status: 'pending',
    firedCourses,
    paidStatus: 'unpaid',
    saleIds: [],
    subtotal: totals.subtotal,
    discountAmount: totals.discountAmount,
    serviceChargePct: svcPct,
    serviceChargeAmount: totals.serviceChargeAmount,
    taxAmount: totals.taxAmount,
    tipAmount: 0,
    total: totals.total,
    paidAmount: 0,
    note: input.note?.trim().slice(0, 240),
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const batch = writeBatch(db);
  batch.set(orderRef, payload);
  if (input.table) {
    batch.update(doc(subCol(cleanStoreId, 'tables'), input.table.id), {
      status: 'occupied',
      activeOrderId: orderRef.id,
      activeGuestCount: payload.guestCount,
      occupiedSinceMs: nowMs,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await commitOfflineSafe(batch.commit(), `Open order ${orderNo}`);
    return { id: orderRef.id, ...(payload as Omit<KitchenOrder, 'id'>) };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, orderRef.path);
  }
}

export async function appendItemsToKitchenOrder(
  storeId: string,
  order: KitchenOrder,
  newLines: NewOrderLineInput[],
  store: StoreSettings,
  fireImmediately = true,
): Promise<KitchenOrderItem[]> {
  const cleanStoreId = assertTenantScope(storeId);
  const nowMs = Date.now();
  const added: KitchenOrderItem[] = newLines.map((line) =>
    stripUndefined({
      id: makeOrderItemId(),
      productId: line.product.id,
      name: line.product.name,
      nameMm: line.product.nameMm,
      sku: line.product.sku,
      qty: Math.max(1, Number(line.qty) || 1),
      unitPrice: computeItemUnitPrice(line.product.retailPrice, line.selectedModifiers),
      unitCost: line.product.lastCost || 0,
      station: line.product.station ?? 'hot',
      course: line.product.course ?? 'main',
      selectedModifiers: line.selectedModifiers?.length ? line.selectedModifiers : undefined,
      note: line.note?.trim().slice(0, 140) || undefined,
      status: 'pending' as KitchenOrderStatus,
      fired: fireImmediately,
      paidQty: 0,
      addedAtMs: nowMs,
    }) as unknown as KitchenOrderItem,
  );
  const items = [...order.items, ...added];
  const firedCourses = Array.from(new Set(items.filter((i) => i.fired).map((i) => i.course)));
  const totals = computeRestaurantOrderTotals({
    items,
    discountAmount: order.discountAmount,
    serviceChargePct: order.serviceChargePct,
    taxRate: store.taxRate ?? 0,
    taxMode: store.taxMode ?? 'exclusive',
    tipAmount: order.tipAmount,
  });

  const ref = doc(subCol(cleanStoreId, 'kitchenOrders'), order.id);
  try {
    await commitOfflineSafe(
      updateDoc(ref, {
        items,
        firedCourses,
        status: deriveOrderStatusFromItems(items),
        subtotal: totals.subtotal,
        serviceChargeAmount: totals.serviceChargeAmount,
        taxAmount: totals.taxAmount,
        total: totals.total,
        updatedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      }),
      `Add items to ${order.orderNo}`,
    );
    return added;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, ref.path);
  }
}

export async function fireOrderCourse(
  storeId: string,
  order: KitchenOrder,
  course: CourseType,
): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const nowMs = Date.now();
  const nextItems = order.items.map((item) =>
    item.course === course && !item.fired
      ? { ...item, fired: true, addedAtMs: nowMs }
      : item,
  );
  const firedCourses = Array.from(new Set([...(order.firedCourses ?? []), course]));
  const ref = doc(subCol(cleanStoreId, 'kitchenOrders'), order.id);
  try {
    await commitOfflineSafe(
      updateDoc(ref, {
        items: nextItems,
        firedCourses,
        status: deriveOrderStatusFromItems(nextItems),
        updatedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      }),
      `Fire ${course} on ${order.orderNo}`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, ref.path);
  }
}

/**
 * Updates either an entire order (or a single station's items) in one batched write.
 */
export async function updateKitchenOrderStatus(
  storeId: string,
  order: KitchenOrder,
  nextStatus: KitchenOrderStatus,
  stationFilter?: KitchenStation,
): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  if (nextStatus === 'cancelled' && (order.paidStatus === 'paid' || order.paidStatus === 'partial')) {
    throw new Error(
      `Order ${order.orderNo} already has recorded payments (${order.paidStatus}). Use Refund / Void in Sales & Refunds instead.`,
    );
  }
  const nowMs = Date.now();
  const nextItems = order.items.map((item) => {
    if (item.status === 'cancelled' || !item.fired) return item;
    if (stationFilter && item.station !== stationFilter) return item;
    if (nextStatus === 'preparing' && item.status === 'pending') {
      return { ...item, status: 'preparing' as KitchenOrderStatus, startedAtMs: nowMs };
    }
    if (nextStatus === 'ready' && (item.status === 'pending' || item.status === 'preparing')) {
      return {
        ...item,
        status: 'ready' as KitchenOrderStatus,
        startedAtMs: item.startedAtMs ?? nowMs,
        readyAtMs: nowMs,
      };
    }
    if (nextStatus === 'served' && item.status !== 'served') {
      return {
        ...item,
        status: 'served' as KitchenOrderStatus,
        startedAtMs: item.startedAtMs ?? nowMs,
        readyAtMs: item.readyAtMs ?? nowMs,
        servedAtMs: nowMs,
      };
    }
    if (nextStatus === 'cancelled') {
      return { ...item, status: 'cancelled' as KitchenOrderStatus };
    }
    return item;
  });

  const derived = nextStatus === 'cancelled' ? 'cancelled' : deriveOrderStatusFromItems(nextItems);
  const patch: Record<string, unknown> = {
    items: nextItems,
    status: derived,
    updatedAtMs: nowMs,
    updatedAt: serverTimestamp(),
  };
  if (derived === 'preparing' && !order.startedAtMs) patch.startedAtMs = nowMs;
  if (derived === 'ready' && !order.readyAtMs) patch.readyAtMs = nowMs;
  if (derived === 'served' && !order.servedAtMs) patch.servedAtMs = nowMs;
  if (nextStatus === 'cancelled') {
    patch.paidStatus = 'voided';
    patch.closedAtMs = nowMs;
  }

  const batch = writeBatch(db);
  batch.update(doc(subCol(cleanStoreId, 'kitchenOrders'), order.id), patch);
  if (nextStatus === 'cancelled' && order.tableId) {
    batch.update(doc(subCol(cleanStoreId, 'tables'), order.tableId), {
      status: 'free',
      activeOrderId: '',
      activeGuestCount: 0,
      occupiedSinceMs: 0,
      mergedWithTableIds: [],
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await commitOfflineSafe(batch.commit(), `KDS ${order.orderNo} → ${nextStatus}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${cleanStoreId}/kitchenOrders/${order.id}`);
  }
}

export interface VoidKitchenOrderInput {
  order: KitchenOrder;
  reason: string;
  checkerName?: string;
  checkerRole?: string;
  nextTableStatus?: 'free' | 'cleaning';
}

/**
 * Explicitly voids an unpaid kitchen order/bill (after Owner/Manager PIN or audit confirmation)
 * and atomically releases the associated table so no orphan open bill remains.
 */
export async function voidKitchenOrder(
  storeId: string,
  input: VoidKitchenOrderInput,
): Promise<TableStatus | null> {
  const cleanStoreId = assertTenantScope(storeId);
  const { order, reason, checkerName, checkerRole } = input;
  if (order.paidStatus === 'paid' || order.paidStatus === 'partial') {
    throw new Error(
      `Order ${order.orderNo} has recorded payments (${order.paidStatus}). Process a Refund in Sales & Refunds instead.`,
    );
  }
  const nowMs = Date.now();
  const nextItems = order.items.map(
    (item) =>
      stripUndefined({
        ...item,
        status: 'cancelled' as KitchenOrderStatus,
      }) as unknown as KitchenOrderItem,
  );
  const auditSuffix = `VOID: ${reason.trim()}${checkerName ? ` (by ${checkerName}${checkerRole ? `/${checkerRole}` : ''})` : ''}`;
  const note = [order.note, auditSuffix].filter(Boolean).join(' · ').slice(0, 240);

  const hasServedItems = order.items.some((i) => i.status === 'served' || i.status === 'ready');
  const nextTableStatus: TableStatus = input.nextTableStatus ?? (hasServedItems ? 'cleaning' : 'free');

  const orderRef = doc(subCol(cleanStoreId, 'kitchenOrders'), order.id);
  const tableRef = order.tableId ? doc(subCol(cleanStoreId, 'tables'), order.tableId) : null;
  let shouldUpdateTable = false;
  if (tableRef) {
    try {
      const tableSnap = await getDoc(tableRef);
      shouldUpdateTable = tableSnap.exists();
    } catch {
      // If table read fails offline, still attempt atomic table release alongside order void.
      shouldUpdateTable = true;
    }
  }

  const batch = writeBatch(db);
  batch.update(orderRef, {
    items: nextItems,
    status: 'cancelled',
    paidStatus: 'voided',
    note,
    closedAtMs: nowMs,
    updatedAtMs: nowMs,
    updatedAt: serverTimestamp(),
  });
  if (tableRef && shouldUpdateTable) {
    batch.update(tableRef, {
      status: nextTableStatus,
      activeOrderId: '',
      activeGuestCount: 0,
      occupiedSinceMs: 0,
      mergedWithTableIds: [],
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await commitOfflineSafe(batch.commit(), `Void order ${order.orderNo}`);
    return shouldUpdateTable ? nextTableStatus : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, orderRef.path);
  }
}

export async function toggleKitchenOrderItemStatus(
  storeId: string,
  order: KitchenOrder,
  itemId: string,
  nextStatus: KitchenOrderStatus,
): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const nowMs = Date.now();
  const nextItems = order.items.map((item) => {
    if (item.id !== itemId) return item;
    return stripUndefined({
      ...item,
      status: nextStatus,
      startedAtMs:
        nextStatus === 'preparing' || nextStatus === 'ready' || nextStatus === 'served'
          ? item.startedAtMs ?? nowMs
          : item.startedAtMs,
      readyAtMs:
        nextStatus === 'ready' || nextStatus === 'served'
          ? item.readyAtMs ?? nowMs
          : item.readyAtMs,
      servedAtMs: nextStatus === 'served' ? nowMs : item.servedAtMs,
    }) as unknown as KitchenOrderItem;
  });
  const derived = deriveOrderStatusFromItems(nextItems);
  const ref = doc(subCol(cleanStoreId, 'kitchenOrders'), order.id);
  try {
    await commitOfflineSafe(
      updateDoc(ref, {
        items: nextItems,
        status: derived,
        ...(derived === 'ready' && !order.readyAtMs ? { readyAtMs: nowMs } : {}),
        ...(derived === 'served' && !order.servedAtMs ? { servedAtMs: nowMs } : {}),
        updatedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      }),
      `Update item status on ${order.orderNo}`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, ref.path);
  }
}

// ============================================================
// Checkout / Split Bill / Tips / Service Charge + Recipe Deduction
// ============================================================

export interface SettleKitchenOrderInput {
  order: KitchenOrder;
  store: StoreSettings;
  products: Product[];
  defaultWarehouseId: string;
  paymentMethod: PaymentMethod;
  splitPayments?: SplitPaymentPart[];
  paymentRef?: string;
  discountAmount?: number;
  serviceChargePct?: number;
  tipAmount?: number;
  cashReceived?: number;
  splitBillMode: 'none' | 'by_item' | 'by_amount';
  /** For split by item: map of kitchenOrderItem.id -> qty paying now */
  selectedItemQtys?: Record<string, number>;
  /** For split by amount: exact partial payment amount */
  customAmount?: number;
  /** Keep table open until full balance settled */
  keepTableOpen?: boolean;
  actorName?: string;
  actorEmail?: string;
}

export async function settleKitchenOrder(
  storeId: string,
  input: SettleKitchenOrderInput,
): Promise<{ sale: Sale; fullyPaid: boolean }> {
  const cleanStoreId = assertTenantScope(storeId);
  const nowMs = Date.now();
  const { order, store, products } = input;
  if (order.paidStatus === 'paid') {
    throw new Error(`Order ${order.orderNo} is already settled.`);
  }
  if (order.paidStatus === 'voided' || order.status === 'cancelled') {
    throw new Error(`Order ${order.orderNo} was voided/cancelled and cannot be settled.`);
  }
  const activeItems = order.items.filter((i) => i.status !== 'cancelled');

  const svcPct =
    input.serviceChargePct !== undefined
      ? Math.max(0, Math.min(30, input.serviceChargePct))
      : order.serviceChargePct ?? store.serviceChargePct ?? 0;
  const discountAmount =
    input.discountAmount !== undefined
      ? Math.max(0, Math.round(input.discountAmount))
      : order.discountAmount;
  const tipAmount = Math.max(0, Math.round(input.tipAmount ?? 0));

  const fullTotals = computeRestaurantOrderTotals({
    items: activeItems,
    discountAmount,
    serviceChargePct: svcPct,
    taxRate: store.taxRate ?? 0,
    taxMode: store.taxMode ?? 'exclusive',
    tipAmount: order.tipAmount + tipAmount,
  });

  let billItems: KitchenOrderItem[] = activeItems;
  let saleSubtotal = fullTotals.subtotal;
  let saleDiscount = fullTotals.discountAmount;
  let saleSvc = fullTotals.serviceChargeAmount;
  let saleTax = fullTotals.taxAmount;
  let saleTotal = fullTotals.total - order.paidAmount;
  let nextItems = order.items;
  let nextPaidAmount = fullTotals.total;
  let fullyPaid = true;

  if (input.splitBillMode === 'by_item' && input.selectedItemQtys) {
    const picked: KitchenOrderItem[] = [];
    nextItems = order.items.map((item) => {
      const reqQty = Math.max(0, Math.round(input.selectedItemQtys?.[item.id] ?? 0));
      const unpaid = Math.max(0, item.qty - (item.paidQty ?? 0));
      const payNow = Math.min(unpaid, reqQty);
      if (payNow > 0) {
        picked.push({ ...item, qty: payNow });
      }
      return { ...item, paidQty: (item.paidQty ?? 0) + payNow };
    });
    if (picked.length === 0) {
      throw new Error('Select at least one item to pay.');
    }
    const partialTotals = computeRestaurantOrderTotals({
      items: picked,
      discountAmount: 0,
      serviceChargePct: svcPct,
      taxRate: store.taxRate ?? 0,
      taxMode: store.taxMode ?? 'exclusive',
      tipAmount,
    });
    billItems = picked;
    saleSubtotal = partialTotals.subtotal;
    saleDiscount = 0;
    saleSvc = partialTotals.serviceChargeAmount;
    saleTax = partialTotals.taxAmount;
    saleTotal = partialTotals.total;
    nextPaidAmount = Math.min(fullTotals.total, order.paidAmount + saleTotal);
    fullyPaid = nextItems
      .filter((i) => i.status !== 'cancelled')
      .every((i) => (i.paidQty ?? 0) >= i.qty);
  } else if (input.splitBillMode === 'by_amount' && input.customAmount) {
    const remaining = Math.max(0, fullTotals.total - order.paidAmount);
    const payAmt = Math.min(remaining, Math.max(1, Math.round(input.customAmount)));
    saleTotal = payAmt;
    saleSubtotal = Math.max(0, payAmt - tipAmount);
    saleDiscount = 0;
    saleSvc = 0;
    saleTax = 0;
    nextPaidAmount = order.paidAmount + payAmt;
    fullyPaid = nextPaidAmount >= fullTotals.total;
  } else {
    saleTotal = Math.max(0, fullTotals.total - order.paidAmount);
    nextPaidAmount = fullTotals.total;
    fullyPaid = true;
    nextItems = order.items.map((item) => ({ ...item, paidQty: item.qty }));
  }

  const saleItems: SaleItem[] = billItems.map((i) => ({
    productId: i.productId,
    sku: i.sku,
    name:
      i.selectedModifiers && i.selectedModifiers.length > 0
        ? `${i.name} (${i.selectedModifiers.map((m) => m.optionName).join(', ')})`
        : i.name,
    qty: i.qty,
    unitPrice: i.unitPrice,
    discount: 0,
    lineTotal: Math.round(i.qty * i.unitPrice),
    unitCogs: i.unitCost || 0,
    lineCogs: Math.round(i.qty * (i.unitCost || 0)),
  }));
  const totalCogs = saleItems.reduce((sum, s) => sum + s.lineCogs, 0);
  const grossProfit = Math.round(saleSubtotal - saleDiscount - totalCogs);
  const saleRef = doc(subCol(cleanStoreId, 'sales'));
  const invoiceNo = generateDocCode('RST');

  const salePayload = stripUndefined({
    ownerId: cleanStoreId,
    invoiceNo,
    warehouseId: input.defaultWarehouseId,
    customerName: order.customerName || order.tableName || 'Dine-In Guest',
    cashierName: input.actorName || auth.currentUser?.displayName || 'Cashier',
    cashierEmail: input.actorEmail || auth.currentUser?.email || '',
    pricingTier: 'retail',
    saleType: 'retail',
    items: saleItems,
    subtotal: saleSubtotal,
    discountAmount: saleDiscount,
    discountType: 'amount',
    discountValue: saleDiscount,
    taxRate: store.taxRate ?? 0,
    taxMode: store.taxMode ?? 'exclusive',
    taxLabel: store.taxLabel || 'Commercial Tax',
    taxableAmount: Math.max(0, saleSubtotal - saleDiscount + saleSvc),
    taxExempt: false,
    taxAmount: saleTax,
    total: saleTotal,
    totalCogs,
    grossProfit,
    refundedAmount: 0,
    paymentMethod: input.paymentMethod,
    splitPayments: input.splitPayments,
    paymentRef: input.paymentRef?.trim().slice(0, 80) || undefined,
    cashReceived: input.cashReceived,
    changeGiven:
      input.paymentMethod === 'cash' && input.cashReceived
        ? Math.max(0, input.cashReceived - saleTotal)
        : undefined,
    status: 'completed',
    orderType: order.orderType,
    tableId: order.tableId,
    tableName: order.tableName,
    kitchenOrderId: order.id,
    serviceChargeAmount: saleSvc,
    tipAmount,
    guestCount: order.guestCount,
    splitBillMode: input.splitBillMode,
    externalOrderRef: order.externalOrderRef,
    idempotencyKey: generateIdempotencyKey('rst_sale'),
    saleDate: todayIsoDate(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const batch = writeBatch(db);
  batch.set(saleRef, salePayload);

  // Automatic ingredient/recipe deduction (only deduct once on full settlement or per paid item)
  if (input.splitBillMode === 'by_item' || order.paidAmount === 0) {
    const deductSource = input.splitBillMode === 'by_item' ? billItems : activeItems;
    const deductions = computeIngredientDeductions(deductSource, products);
    for (const [ingId, d] of deductions.entries()) {
      batch.update(doc(subCol(cleanStoreId, 'ingredients'), ingId), {
        stock: increment(-d.qty),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // Update kitchen order settlement state
  const orderPatch: Record<string, unknown> = {
    items: nextItems,
    subtotal: fullTotals.subtotal,
    discountAmount: fullTotals.discountAmount,
    serviceChargePct: svcPct,
    serviceChargeAmount: fullTotals.serviceChargeAmount,
    taxAmount: fullTotals.taxAmount,
    tipAmount: (order.tipAmount || 0) + tipAmount,
    total: fullTotals.total,
    paidAmount: nextPaidAmount,
    paidStatus: fullyPaid ? 'paid' : 'partial',
    saleIds: [...(order.saleIds ?? []), saleRef.id],
    updatedAtMs: nowMs,
    updatedAt: serverTimestamp(),
  };
  if (fullyPaid) {
    orderPatch.closedAtMs = nowMs;
  }
  batch.update(doc(subCol(cleanStoreId, 'kitchenOrders'), order.id), orderPatch);

  // Free table -> cleaning when fully paid
  if (fullyPaid && order.tableId && !input.keepTableOpen) {
    batch.update(doc(subCol(cleanStoreId, 'tables'), order.tableId), {
      status: 'cleaning',
      activeOrderId: '',
      activeGuestCount: 0,
      occupiedSinceMs: 0,
      mergedWithTableIds: [],
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await commitOfflineSafe(batch.commit(), `Settle order ${order.orderNo} (${invoiceNo})`);
    return {
      sale: { id: saleRef.id, ...(salePayload as Omit<Sale, 'id'>) },
      fullyPaid,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, saleRef.path);
  }
}

// ============================================================
// Ingredients & Recipes
// ============================================================

export interface SaveIngredientInput {
  id?: string;
  sku: string;
  name: string;
  nameMm?: string;
  unit: string;
  stock: number;
  minStock: number;
  unitCost: number;
  supplierName?: string;
  category?: string;
  isActive?: boolean;
}

export async function saveIngredient(storeId: string, input: SaveIngredientInput): Promise<string> {
  const cleanStoreId = assertTenantScope(storeId);
  const col = subCol(cleanStoreId, 'ingredients');
  const ref = input.id ? doc(col, input.id) : doc(col);
  const payload = stripUndefined({
    ownerId: cleanStoreId,
    sku: input.sku.trim().toUpperCase().slice(0, 48),
    name: input.name.trim().slice(0, 100),
    nameMm: input.nameMm?.trim().slice(0, 120),
    unit: input.unit.trim().slice(0, 24) || 'g',
    stock: Math.max(0, Number(input.stock) || 0),
    minStock: Math.max(0, Number(input.minStock) || 0),
    unitCost: Math.max(0, Number(input.unitCost) || 0),
    supplierName: input.supplierName?.trim().slice(0, 100),
    category: input.category?.trim().slice(0, 60),
    isActive: input.isActive ?? true,
    updatedAt: serverTimestamp(),
    ...(input.id ? {} : { createdAt: serverTimestamp() }),
  });
  try {
    await commitOfflineSafe(
      input.id ? updateDoc(ref, payload) : setDoc(ref, payload),
      `Save ingredient ${input.name}`,
    );
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, input.id ? OperationType.UPDATE : OperationType.CREATE, ref.path);
  }
}

export async function adjustIngredientStock(
  storeId: string,
  ingredientId: string,
  delta: number,
): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const ref = doc(subCol(cleanStoreId, 'ingredients'), ingredientId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const cur = Number((snap.data() as Ingredient).stock) || 0;
    const next = Math.max(0, Number((cur + delta).toFixed(3)));
    await commitOfflineSafe(
      updateDoc(ref, { stock: next, updatedAt: serverTimestamp() }),
      `Adjust ingredient stock`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, ref.path);
  }
}

export async function deleteIngredient(storeId: string, ingredientId: string): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const ref = doc(subCol(cleanStoreId, 'ingredients'), ingredientId);
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, ref.path);
  }
}

/**
 * Restores a cancelled KDS ticket to its exact pre-cancel status, items, paidStatus, and table link.
 * Used by the 5-second Undo toast after cancelling a kitchen ticket.
 */
export async function restoreKitchenOrder(
  storeId: string,
  snapshot: KitchenOrder,
): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const nowMs = Date.now();
  const batch = writeBatch(db);
  const orderPatch: Record<string, unknown> = {
    items: snapshot.items,
    status: snapshot.status,
    paidStatus: snapshot.paidStatus || 'unpaid',
    closedAtMs: snapshot.closedAtMs ?? 0,
    updatedAtMs: nowMs,
    updatedAt: serverTimestamp(),
  };
  batch.update(doc(subCol(cleanStoreId, 'kitchenOrders'), snapshot.id), orderPatch);
  if (snapshot.tableId) {
    batch.update(doc(subCol(cleanStoreId, 'tables'), snapshot.tableId), {
      status: 'occupied',
      activeOrderId: snapshot.id,
      activeGuestCount: snapshot.guestCount ?? 1,
      occupiedSinceMs: snapshot.createdAtMs || nowMs,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await commitOfflineSafe(batch.commit(), `Undo cancel KDS ${snapshot.orderNo}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${cleanStoreId}/kitchenOrders/${snapshot.id}`);
  }
}

/**
 * Restores a deleted ingredient using its ORIGINAL document ID so linked dish recipes remain valid.
 */
export async function restoreIngredient(
  storeId: string,
  snapshot: Ingredient,
): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const ref = doc(subCol(cleanStoreId, 'ingredients'), snapshot.id);
  const payload = stripUndefined({
    ownerId: cleanStoreId,
    sku: snapshot.sku.trim().toUpperCase().slice(0, 48),
    name: snapshot.name.trim().slice(0, 100),
    nameMm: snapshot.nameMm?.trim().slice(0, 120),
    unit: snapshot.unit.trim().slice(0, 24) || 'g',
    stock: Math.max(-1_000_000, Number(snapshot.stock) || 0),
    minStock: Math.max(0, Number(snapshot.minStock) || 0),
    unitCost: Math.max(0, Number(snapshot.unitCost) || 0),
    supplierName: snapshot.supplierName?.trim().slice(0, 100),
    category: snapshot.category?.trim().slice(0, 60),
    isActive: snapshot.isActive ?? true,
    createdAt: snapshot.createdAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await commitOfflineSafe(setDoc(ref, payload), `Restore ingredient ${snapshot.name}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, ref.path);
  }
}

export async function deleteMenuItem(storeId: string, productId: string): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const ref = doc(subCol(cleanStoreId, 'products'), productId);
  try {
    await commitOfflineSafe(deleteDoc(ref), `Delete menu item ${productId}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, ref.path);
  }
}

/**
 * Restores a deleted menu item with its original Firestore document ID and embedded config.
 */
export async function restoreMenuItem(storeId: string, snapshot: Product): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const ref = doc(subCol(cleanStoreId, 'products'), snapshot.id);
  const payload = stripUndefined({
    ownerId: cleanStoreId,
    sku: snapshot.sku,
    barcode: snapshot.barcode,
    name: snapshot.name,
    nameMm: snapshot.nameMm,
    categoryId: snapshot.categoryId,
    unit: snapshot.unit,
    retailPrice: snapshot.retailPrice,
    wholesalePrice: snapshot.wholesalePrice,
    lastCost: snapshot.lastCost,
    stock: snapshot.stock,
    minStock: snapshot.minStock,
    imageUrl: snapshot.imageUrl,
    brand: snapshot.brand,
    batchNo: snapshot.batchNo,
    mfgDate: snapshot.mfgDate,
    expiryDate: snapshot.expiryDate,
    location: snapshot.location,
    supplierName: snapshot.supplierName,
    description: snapshot.description,
    isActive: snapshot.isActive,
    itemType: snapshot.itemType ?? 'menu',
    variants: snapshot.variants,
    station: snapshot.station,
    course: snapshot.course,
    allergens: snapshot.allergens,
    prepTimeMinutes: snapshot.prepTimeMinutes,
    modifierGroups: snapshot.modifierGroups,
    recipe: snapshot.recipe,
    createdAt: snapshot.createdAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await commitOfflineSafe(setDoc(ref, payload), `Restore menu item ${snapshot.name}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, ref.path);
  }
}

export async function updateMenuItemConfig(
  storeId: string,
  productId: string,
  config: {
    itemType?: 'retail' | 'menu';
    station?: KitchenStation;
    course?: CourseType;
    allergens?: string[];
    prepTimeMinutes?: number;
    modifierGroups?: ModifierGroup[];
    recipe?: RecipeIngredientLink[];
    ingredientsForCost?: Ingredient[];
  },
): Promise<void> {
  const cleanStoreId = assertTenantScope(storeId);
  const ref = doc(subCol(cleanStoreId, 'products'), productId);
  const patch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (config.itemType !== undefined) patch.itemType = config.itemType;
  if (config.station !== undefined) patch.station = config.station;
  if (config.course !== undefined) patch.course = config.course;
  if (config.allergens !== undefined) patch.allergens = config.allergens.slice(0, 12);
  if (config.prepTimeMinutes !== undefined) {
    patch.prepTimeMinutes = Math.max(1, Math.min(180, Math.round(config.prepTimeMinutes)));
  }
  if (config.modifierGroups !== undefined) patch.modifierGroups = config.modifierGroups.slice(0, 10);
  if (config.recipe !== undefined) {
    patch.recipe = config.recipe.slice(0, 25);
    if (config.ingredientsForCost && config.recipe.length > 0) {
      patch.lastCost = computeRecipeCost(
        { recipe: config.recipe, lastCost: 0 } as Product,
        config.ingredientsForCost,
      );
    }
  }

  try {
    await commitOfflineSafe(updateDoc(ref, patch), `Update menu configuration`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, ref.path);
  }
}

// ============================================================
// Sample Data Seeder (Restaurant Mode)
// ============================================================

export async function seedRestaurantSampleData(
  storeId: string,
  defaultCategoryId?: string,
): Promise<{ tablesCreated: number; ingredientsCreated: number; menuItemsCreated: number }> {
  const cleanStoreId = assertTenantScope(storeId);
  const existingTables = await getDocs(query(subCol(cleanStoreId, 'tables'), limit(5)));
  const existingIngredients = await getDocs(query(subCol(cleanStoreId, 'ingredients'), limit(5)));

  const batch = writeBatch(db);
  let tablesCreated = 0;
  let ingredientsCreated = 0;
  let menuItemsCreated = 0;

  // 1. Ensure a Restaurant category exists
  let catId = defaultCategoryId;
  if (!catId) {
    const catSnap = await getDocs(
      query(subCol(cleanStoreId, 'categories'), where('name', '==', 'Signature Dishes'), limit(1)),
    );
    if (!catSnap.empty) {
      catId = catSnap.docs[0].id;
    } else {
      const catRef = doc(subCol(cleanStoreId, 'categories'));
      catId = catRef.id;
      batch.set(catRef, {
        ownerId: cleanStoreId,
        name: 'Signature Dishes',
        nameMm: 'အထူးဟင်းလျာများ',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // 2. Seed Ingredients (if none exist)
  const ingIds: Record<string, string> = {};
  if (existingIngredients.empty) {
    const sampleIngredients: Omit<SaveIngredientInput, 'id'>[] = [
      { sku: 'ING-NOODLE', name: 'Rice Noodles', nameMm: 'ဆန်ခေါက်ဆွဲ', unit: 'g', stock: 12000, minStock: 2500, unitCost: 4, category: 'Dry Goods' },
      { sku: 'ING-CHICK', name: 'Chicken Breast', nameMm: 'ကြက်ရင်ပုံသား', unit: 'g', stock: 8000, minStock: 1800, unitCost: 14, category: 'Meat' },
      { sku: 'ING-PORK', name: 'Pork Belly', nameMm: 'ဝက်သုံးထပ်သား', unit: 'g', stock: 1500, minStock: 2000, unitCost: 16, category: 'Meat' },
      { sku: 'ING-COFFEE', name: 'Roasted Coffee Beans', nameMm: 'ကော်ဖီစေ့', unit: 'g', stock: 3500, minStock: 800, unitCost: 22, category: 'Beverage' },
      { sku: 'ING-MILK', name: 'Condensed Milk', nameMm: 'နို့ဆီ', unit: 'ml', stock: 2400, minStock: 1000, unitCost: 5, category: 'Dairy' },
      { sku: 'ING-TEALEAF', name: 'Fermented Tea Leaf', nameMm: 'လက်ဖက်စို', unit: 'g', stock: 2200, minStock: 600, unitCost: 12, category: 'Produce' },
    ];
    for (const ing of sampleIngredients) {
      const ref = doc(subCol(cleanStoreId, 'ingredients'));
      ingIds[ing.sku] = ref.id;
      batch.set(ref, {
        ownerId: cleanStoreId,
        ...ing,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      ingredientsCreated += 1;
    }
  }

  // 3. Seed Floor-Plan Tables (if none exist)
  if (existingTables.empty) {
    const sampleTables: Omit<SaveTableInput, 'id'>[] = [
      { code: 'T1', name: 'Window Seat 1', zone: 'Main Hall', seats: 2, sortOrder: 1 },
      { code: 'T2', name: 'Center Table 2', zone: 'Main Hall', seats: 4, sortOrder: 2 },
      { code: 'T3', name: 'Family Table 3', zone: 'Main Hall', seats: 6, sortOrder: 3 },
      { code: 'T4', name: 'Booth 4', zone: 'Main Hall', seats: 4, sortOrder: 4 },
      { code: 'TR1', name: 'Garden 1', zone: 'Terrace', seats: 4, sortOrder: 5 },
      { code: 'TR2', name: 'Garden 2', zone: 'Terrace', seats: 4, sortOrder: 6 },
      { code: 'V1', name: 'VIP Suite A', zone: 'VIP Room', seats: 8, sortOrder: 7 },
      { code: 'V2', name: 'VIP Suite B', zone: 'VIP Room', seats: 10, sortOrder: 8 },
    ];
    for (const t of sampleTables) {
      const ref = doc(subCol(cleanStoreId, 'tables'));
      batch.set(ref, {
        ownerId: cleanStoreId,
        code: t.code,
        name: t.name,
        zone: t.zone,
        seats: t.seats,
        status: 'free',
        sortOrder: t.sortOrder,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tablesCreated += 1;
    }
  }

  // 4. Seed Menu Dishes with Modifiers, Allergens, Stations, Courses & Recipes
  const existingMenu = await getDocs(
    query(subCol(cleanStoreId, 'products'), where('itemType', '==', 'menu'), limit(2)),
  );
  if (existingMenu.empty) {
    const spiceGroup: ModifierGroup = {
      id: 'mod_spice',
      name: 'Spice Level',
      nameMm: 'အစပ်အဆင့်',
      required: true,
      multiSelect: false,
      options: [
        { id: 'sp_mild', name: 'Mild', nameMm: 'မစပ်', priceDelta: 0, isDefault: true },
        { id: 'sp_med', name: 'Medium', nameMm: 'အလယ်အလတ်', priceDelta: 0 },
        { id: 'sp_hot', name: 'Extra Spicy', nameMm: 'အစပ်ပြင်း', priceDelta: 0 },
      ],
    };
    const addonGroup: ModifierGroup = {
      id: 'mod_addons',
      name: 'Add-Ons',
      nameMm: 'အပိုထည့်စရာ',
      required: false,
      multiSelect: true,
      options: [
        { id: 'ao_egg', name: 'Soft Boiled Egg', nameMm: 'ကြက်ဥပြုတ်', priceDelta: 1000 },
        { id: 'ao_meat', name: 'Extra Meat', nameMm: 'အသားအပို', priceDelta: 2500 },
        { id: 'ao_noodle', name: 'Extra Noodle', nameMm: 'ခေါက်ဆွဲအပို', priceDelta: 1500 },
      ],
    };
    const sampleDishes = [
      {
        sku: 'MENU-SHAN-01',
        name: 'Shan Chicken Noodles',
        nameMm: 'ရှမ်းခေါက်ဆွဲ (ကြက်သား)',
        unit: 'bowl',
        retailPrice: 6500,
        lastCost: 2200,
        station: 'hot' as KitchenStation,
        course: 'main' as CourseType,
        allergens: ['nuts', 'soy'],
        prepTimeMinutes: 10,
        modifierGroups: [spiceGroup, addonGroup],
        recipe: ingIds['ING-NOODLE']
          ? [
              { ingredientId: ingIds['ING-NOODLE'], ingredientName: 'Rice Noodles', unit: 'g', qtyPerUnit: 180 },
              { ingredientId: ingIds['ING-CHICK'], ingredientName: 'Chicken Breast', unit: 'g', qtyPerUnit: 110 },
            ]
          : [],
      },
      {
        sku: 'MENU-LPHT-01',
        name: 'Tea Leaf Salad (Laphet Thoke)',
        nameMm: 'လက်ဖက်သုပ်',
        unit: 'plate',
        retailPrice: 5500,
        lastCost: 1600,
        station: 'cold' as KitchenStation,
        course: 'starter' as CourseType,
        allergens: ['nuts', 'shellfish'],
        prepTimeMinutes: 6,
        modifierGroups: [spiceGroup],
        recipe: ingIds['ING-TEALEAF']
          ? [{ ingredientId: ingIds['ING-TEALEAF'], ingredientName: 'Fermented Tea Leaf', unit: 'g', qtyPerUnit: 65 }]
          : [],
      },
      {
        sku: 'MENU-GRL-01',
        name: 'Charcoal Grilled Pork Belly',
        nameMm: 'ဝက်သုံးထပ်သားကင်',
        unit: 'plate',
        retailPrice: 12500,
        lastCost: 4800,
        station: 'grill' as KitchenStation,
        course: 'main' as CourseType,
        allergens: ['pork', 'soy'],
        prepTimeMinutes: 18,
        modifierGroups: [spiceGroup],
        recipe: ingIds['ING-PORK']
          ? [{ ingredientId: ingIds['ING-PORK'], ingredientName: 'Pork Belly', unit: 'g', qtyPerUnit: 250 }]
          : [],
      },
      {
        sku: 'MENU-DRK-01',
        name: 'Iced Myanmar Coffee',
        nameMm: 'ကော်ဖီအေး',
        unit: 'cup',
        retailPrice: 3500,
        lastCost: 850,
        station: 'drinks' as KitchenStation,
        course: 'drink' as CourseType,
        allergens: ['dairy'],
        prepTimeMinutes: 4,
        modifierGroups: [
          {
            id: 'mod_sweet',
            name: 'Sweetness',
            nameMm: 'အချိုအဆင့်',
            required: false,
            multiSelect: false,
            options: [
              { id: 'sw_norm', name: 'Normal', priceDelta: 0, isDefault: true },
              { id: 'sw_less', name: 'Less Sweet', priceDelta: 0 },
              { id: 'sw_none', name: 'No Sugar', priceDelta: 0 },
            ],
          },
        ],
        recipe: ingIds['ING-COFFEE']
          ? [
              { ingredientId: ingIds['ING-COFFEE'], ingredientName: 'Roasted Coffee Beans', unit: 'g', qtyPerUnit: 18 },
              { ingredientId: ingIds['ING-MILK'], ingredientName: 'Condensed Milk', unit: 'ml', qtyPerUnit: 40 },
            ]
          : [],
      },
      {
        sku: 'MENU-DST-01',
        name: 'Coconut Sticky Rice Mango',
        nameMm: 'သရက်သီးကောက်ညှင်းဆမ်း',
        unit: 'plate',
        retailPrice: 6000,
        lastCost: 1900,
        station: 'cold' as KitchenStation,
        course: 'dessert' as CourseType,
        allergens: [],
        prepTimeMinutes: 5,
        modifierGroups: [],
        recipe: [],
      },
    ];

    for (const dish of sampleDishes) {
      const ref = doc(subCol(cleanStoreId, 'products'));
      batch.set(ref, {
        ownerId: cleanStoreId,
        sku: dish.sku,
        name: dish.name,
        nameMm: dish.nameMm,
        categoryId: catId,
        unit: dish.unit,
        retailPrice: dish.retailPrice,
        wholesalePrice: dish.retailPrice,
        lastCost: dish.lastCost,
        stock: 999,
        minStock: 10,
        isActive: true,
        itemType: 'menu',
        station: dish.station,
        course: dish.course,
        allergens: dish.allergens,
        prepTimeMinutes: dish.prepTimeMinutes,
        modifierGroups: dish.modifierGroups,
        recipe: dish.recipe,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      menuItemsCreated += 1;
    }
  }

  if (tablesCreated === 0 && ingredientsCreated === 0 && menuItemsCreated === 0) {
    return { tablesCreated: 0, ingredientsCreated: 0, menuItemsCreated: 0 };
  }

  try {
    await commitOfflineSafe(batch.commit(), 'Seed restaurant sample data');
    return { tablesCreated, ingredientsCreated, menuItemsCreated };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${cleanStoreId}`);
  }
}
