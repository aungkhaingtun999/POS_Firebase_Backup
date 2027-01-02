import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Flame,
  GitMerge,
  Plus,
  ReceiptText,
  Sparkles,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { ApprovalPinModal } from '../components/ApprovalPinModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useCriticalAction } from '../components/CriticalActionModal';
import { RiskConfirmButton } from '../components/RiskConfirmButton';
import { OrderCheckoutModal } from '../components/restaurant/OrderCheckoutModal';
import { useUndoToast } from '../hooks/useUndoToast';
import { isSelfApproval } from '../lib/approvalPolicy';
import { formatMoney } from '../lib/format';
import {
  computeItemUnitPrice,
  COURSE_OPTIONS,
  formatWaitDuration,
  ORDER_TYPE_LABELS,
  TABLE_STATUS_META,
} from '../lib/restaurant';
import {
  findActiveTableOrder,
  getManualTableTransitions,
  getOrderUnpaidAmount,
  isOrderOpenAndUnpaid,
} from '../lib/tableStateMachine';
import { getCheckerCandidates, recordInlinePinApproval } from '../services/approvalService';
import {
  appendItemsToKitchenOrder,
  createKitchenOrder,
  deleteRestaurantTable,
  fireOrderCourse,
  mergeRestaurantTables,
  saveRestaurantTable,
  transferTableOrder,
  undoMarkTableClean,
  undoTableCleaningAfterSettle,
  updateTableStatus,
  voidKitchenOrder,
} from '../services/restaurantService';
import type {
  ApprovalActor,
  CourseType,
  KitchenOrder,
  LanguageCode,
  OrderType,
  Product,
  RestaurantTable,
  Sale,
  SelectedModifier,
  StoreMember,
  StoreSettings,
  TableStatus,
} from '../types/erp';

interface TablesViewProps {
  store: StoreSettings;
  tables: RestaurantTable[];
  orders: KitchenOrder[];
  products: Product[];
  defaultWarehouseId: string;
  lang: LanguageCode;
  actorName?: string;
  actorEmail?: string;
  members?: StoreMember[];
  maker?: ApprovalActor;
  ownerEmail?: string | null;
  canManageTables: boolean;
  canSettle: boolean;
  courseFiringEnabled: boolean;
  splitAndTipsEnabled: boolean;
  onSaleCompleted: (sale: Sale) => void;
}

export function TablesView({
  store,
  tables,
  orders,
  products,
  defaultWarehouseId,
  lang,
  actorName,
  actorEmail,
  members = [],
  maker,
  ownerEmail,
  canManageTables,
  canSettle,
  courseFiringEnabled,
  splitAndTipsEnabled,
  onSaleCompleted,
}: TablesViewProps) {
  const isMy = lang === 'my';
  const { showUndoToast } = useUndoToast();
  const confirmAction = useCriticalAction();
  const [tab, setTab] = useState<'floor' | 'takeaway' | 'delivery' | 'qr_order'>('floor');
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [newOrderType, setNewOrderType] = useState<Exclude<OrderType, 'retail'>>('dine_in');
  const [guestCount, setGuestCount] = useState(2);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [draftLines, setDraftLines] = useState<
    { product: Product; qty: number; selectedModifiers: SelectedModifier[]; note?: string }[]
  >([]);
  const [modPickerProduct, setModPickerProduct] = useState<Product | null>(null);
  const [pickedMods, setPickedMods] = useState<SelectedModifier[]>([]);
  const [itemNote, setItemNote] = useState('');
  const [checkoutOrder, setCheckoutOrder] = useState<KitchenOrder | null>(null);
  const [transferMode, setTransferMode] = useState<{ type: 'transfer' | 'merge'; table: RestaurantTable; order: KitchenOrder | null } | null>(null);
  const [targetTableId, setTargetTableId] = useState('');
  const [addTableOpen, setAddTableOpen] = useState(false);
  const [tblCode, setTblCode] = useState('');
  const [tblName, setTblName] = useState('');
  const [tblZone, setTblZone] = useState('Main Hall');
  const [tblSeats, setTblSeats] = useState(4);
  const [pendingStatusChange, setPendingStatusChange] = useState<{
    table: RestaurantTable;
    nextStatus: TableStatus;
    isMarkClean: boolean;
  } | null>(null);
  const [voidConfirmOrder, setVoidConfirmOrder] = useState<KitchenOrder | null>(null);
  const [voidPinOrder, setVoidPinOrder] = useState<KitchenOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusError, setStatusError] = useState('');

  // Always derive selectedTable from live Firestore snapshot so status/activeOrderId never go stale.
  const selectedTable = useMemo(
    () => (selectedTableId ? tables.find((t) => t.id === selectedTableId) ?? null : null),
    [tables, selectedTableId],
  );
  const orderById = useMemo(() => new Map(orders.map((o) => [o.id, o])), [orders]);
  const activeMenu = useMemo(() => products.filter((p) => p.isActive), [products]);

  const zones = useMemo(() => {
    const map = new Map<string, RestaurantTable[]>();
    const sorted = [...tables].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    for (const t of sorted) {
      const list = map.get(t.zone) ?? [];
      list.push(t);
      map.set(t.zone, list);
    }
    return Array.from(map.entries());
  }, [tables]);

  const openOrdersByType = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.orderType === tab &&
          o.paidStatus !== 'paid' &&
          o.paidStatus !== 'voided' &&
          o.status !== 'cancelled',
      ),
    [orders, tab],
  );

  // Also detect any open unpaid bill referencing selectedTable.id even if activeOrderId is stale/missing.
  const selectedOrder = useMemo(
    () => findActiveTableOrder(selectedTable, orders),
    [selectedTable, orders],
  );
  const selectedOrderUnpaid = isOrderOpenAndUnpaid(selectedOrder);
  const selectedUnpaidAmount = getOrderUnpaidAmount(selectedOrder);
  const transitionMap = useMemo(
    () =>
      selectedTable
        ? getManualTableTransitions(selectedTable, selectedOrder, store.currency)
        : null,
    [selectedTable, selectedOrder, store.currency],
  );

  const effectiveMaker: ApprovalActor = useMemo(
    () =>
      maker ?? {
        userId: actorEmail || 'staff',
        name: actorName || 'Staff',
        email: actorEmail || '',
        role: 'cashier',
      },
    [maker, actorEmail, actorName],
  );

  const formatDisplayError = (err: unknown): { message: string; detail?: string } => {
    const raw = err instanceof Error ? err.message : 'Action could not be completed.';
    if (raw.startsWith('{') && raw.includes('"operationType"')) {
      try {
        const parsed = JSON.parse(raw) as {
          error?: string;
          operationType?: string;
          path?: string | null;
        };
        const msg = parsed.error || 'Permission or database error.';
        const detailParts = [parsed.operationType, parsed.path].filter(Boolean);
        return { message: msg, detail: detailParts.length > 0 ? detailParts.join(' · ') : undefined };
      } catch {
        // Fall through to raw message
      }
    }
    return { message: raw };
  };

  const reportError = (err: unknown) => {
    const formatted = formatDisplayError(err);
    const display = formatted.detail ? `${formatted.message}\n${formatted.detail}` : formatted.message;
    setStatusError(display);
    showUndoToast({ message: formatted.message, durationMs: 5000 });
  };

  const openOrderComposer = (
    orderType: Exclude<OrderType, 'retail'>,
    table: RestaurantTable | null = null,
  ) => {
    setStatusError('');
    setNewOrderType(orderType);
    setSelectedTableId(table ? table.id : selectedTableId);
    setDraftLines([]);
    setGuestCount(table?.seats ? Math.min(4, table.seats) : 2);
    setCustomerName('');
    setCustomerPhone('');
    setDeliveryAddress('');
    setError('');
    setOrderModalOpen(true);
  };

  const addProductToDraft = (product: Product) => {
    if (product.modifierGroups && product.modifierGroups.length > 0) {
      const defaults: SelectedModifier[] = [];
      for (const grp of product.modifierGroups) {
        const def = grp.options.find((o) => o.isDefault);
        if (def) {
          defaults.push({
            groupId: grp.id,
            groupName: grp.name,
            optionId: def.id,
            optionName: def.name,
            priceDelta: def.priceDelta,
          });
        }
      }
      setPickedMods(defaults);
      setItemNote('');
      setModPickerProduct(product);
      return;
    }
    setDraftLines((prev) => {
      const existing = prev.find((l) => l.product.id === product.id && l.selectedModifiers.length === 0 && !l.note);
      if (existing) {
        return prev.map((l) => (l === existing ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...prev, { product, qty: 1, selectedModifiers: [] }];
    });
  };

  const confirmModifierPick = () => {
    if (!modPickerProduct) return;
    setDraftLines((prev) => [
      ...prev,
      {
        product: modPickerProduct,
        qty: 1,
        selectedModifiers: pickedMods,
        note: itemNote.trim() || undefined,
      },
    ]);
    setModPickerProduct(null);
  };

  const handleSubmitOrder = async () => {
    if (draftLines.length === 0) {
      setError('Add at least one item.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const existingOrder =
        newOrderType === 'dine_in' && selectedTable
          ? findActiveTableOrder(selectedTable, orders)
          : null;
      if (existingOrder && isOrderOpenAndUnpaid(existingOrder)) {
        await appendItemsToKitchenOrder(store.id, existingOrder, draftLines, store, true);
      } else {
        await createKitchenOrder(store.id, {
          orderType: newOrderType,
          table: newOrderType === 'dine_in' ? selectedTable : null,
          guestCount,
          customerName,
          customerPhone,
          deliveryAddress,
          lines: draftLines,
          courseFiringEnabled,
          store,
          actorName,
          actorEmail,
        });
      }
      setOrderModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send order.';
      setError(msg);
      setStatusError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmStatusChange = async () => {
    if (!pendingStatusChange) return;
    const { table, nextStatus, isMarkClean } = pendingStatusChange;
    setBusy(true);
    setStatusError('');
    try {
      await updateTableStatus(store.id, table.id, nextStatus, {
        source: 'manual',
        currency: store.currency,
      });
      setPendingStatusChange(null);
      if (isMarkClean) {
        showUndoToast({
          message: isMy
            ? `စားပွဲ ${table.code} ကို သန့်ရှင်းပြီး (လွတ်) အဖြစ် ပြောင်းလိုက်ပါပြီ။`
            : `Table ${table.code} marked Clean (Free).`,
          undoLabel: isMy ? 'ပြန်ယူမည်' : 'Undo',
          onUndo: () => undoMarkTableClean(store.id, table.id),
        });
      } else {
        showUndoToast({
          message: isMy
            ? `စားပွဲ ${table.code} ကို ${TABLE_STATUS_META[nextStatus].labelMm} သို့ ပြောင်းလိုက်ပါပြီ။`
            : `Table ${table.code} set to ${TABLE_STATUS_META[nextStatus].label}.`,
          durationMs: 4000,
        });
      }
    } catch (err) {
      setPendingStatusChange(null);
      reportError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await saveRestaurantTable(store.id, {
        code: tblCode,
        name: tblName || tblCode,
        zone: tblZone,
        seats: tblSeats,
        sortOrder: tables.length + 1,
      });
      setAddTableOpen(false);
      setTblCode('');
      setTblName('');
    } finally {
      setBusy(false);
    }
  };

  const handleTransferOrMerge = async () => {
    if (!transferMode || !targetTableId) return;
    const target = tables.find((t) => t.id === targetTableId);
    if (!target) return;
    setBusy(true);
    setStatusError('');
    try {
      if (transferMode.type === 'transfer' && transferMode.order) {
        await transferTableOrder(
          store.id,
          transferMode.table,
          target,
          transferMode.order,
          store.currency,
        );
      } else {
        const targetOrder = target.activeOrderId ? orderById.get(target.activeOrderId) ?? null : null;
        await mergeRestaurantTables(
          store.id,
          target,
          transferMode.table,
          targetOrder,
          transferMode.order,
          store,
        );
      }
      setTransferMode(null);
      setTargetTableId('');
      setSelectedTableId(target.id);
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleFireCourse = async (order: KitchenOrder, course: CourseType) => {
    setBusy(true);
    try {
      await fireOrderCourse(store.id, order, course);
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleVoidOrderConfirmed = async () => {
    if (!voidConfirmOrder) return;
    const targetOrder = voidConfirmOrder;
    setVoidConfirmOrder(null);
    const hasEligibleChecker = getCheckerCandidates(store, members, ownerEmail).some(
      (c) => !isSelfApproval(effectiveMaker.userId, c.userId),
    );
    if (hasEligibleChecker) {
      setVoidPinOrder(targetOrder);
      return;
    }
    const check = await confirmAction({
      severity: 'critical',
      title: isMy ? `မှာစာ ${targetOrder.orderNo} ကို ပယ်ဖျက်မည်လား?` : `Void Bill ${targetOrder.orderNo}?`,
      description: isMy
        ? 'ငွေမရှင်းရသေးသော မှာစာကို Void ပြုလုပ်ပြီး စားပွဲကို ပြန်လွှတ်ပါမည်။'
        : 'No separate Manager/Owner PIN checker is configured on this store. Confirm void with an audit reason.',
      target: targetOrder.orderNo,
      action: 'RESTAURANT_ORDER_VOID',
      entity: 'kitchenOrder',
      storeId: store.id,
      beforeAfter: `unpaid=${formatMoney(getOrderUnpaidAmount(targetOrder), store.currency)} → voided`,
      confirmLabel: isMy ? 'Void ပြုလုပ်မည်' : 'Void Order',
      minCommentLength: 3,
    });
    if (!check.confirmed) return;
    setBusy(true);
    try {
      const nextStatus = await voidKitchenOrder(store.id, {
        order: targetOrder,
        reason: check.comment || 'Manager void',
        checkerName: effectiveMaker.name,
        checkerRole: effectiveMaker.role,
      });
      showUndoToast({
        message: nextStatus
          ? `Order ${targetOrder.orderNo} voided. Table marked ${TABLE_STATUS_META[nextStatus].label}.`
          : `Order ${targetOrder.orderNo} voided.`,
        durationMs: 5000,
      });
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            {isMy ? 'စားပွဲနှင့် နေရာစီမံခန့်ခွဲမှု' : 'Tables & Floor Plan'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {isMy
              ? 'ဆိုင်စား၊ ပါဆယ်၊ ပို့ဆောင်မှုနှင့် QR မှာစာများကို တစ်နေရာတည်းမှ စီမံပါ။'
              : 'Manage dine-in tables, transfer/merge checks, fire courses, takeaway & delivery orders.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openOrderComposer(tab === 'floor' ? 'takeaway' : tab, null)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{isMy ? 'မှာစာအသစ်' : 'New Order'}</span>
          </button>
          {canManageTables && (
            <button
              type="button"
              onClick={() => setAddTableOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{isMy ? 'စားပွဲထည့်ရန်' : 'Add Table'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {(
          [
            { id: 'floor', label: isMy ? 'ဆိုင်စား စားပွဲများ' : 'Floor Plan' },
            { id: 'takeaway', label: isMy ? 'ပါဆယ်' : 'Takeaway' },
            { id: 'delivery', label: isMy ? 'ပို့ဆောင်မှု' : 'Delivery' },
            { id: 'qr_order', label: isMy ? 'QR မှာစာ' : 'QR Orders' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === item.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'floor' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          <div className="lg:col-span-2 space-y-5">
            {zones.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
                No tables yet. Click <strong>Add Table</strong> or load restaurant sample data in Settings.
              </div>
            ) : (
              zones.map(([zoneName, zoneTables]) => (
                <div key={zoneName} className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                    {zoneName}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
                    {zoneTables.map((tbl) => {
                      const meta = TABLE_STATUS_META[tbl.status] ?? TABLE_STATUS_META.free;
                      const ord = findActiveTableOrder(tbl, orders);
                      const unpaid = isOrderOpenAndUnpaid(ord);
                      const unpaidBal = getOrderUnpaidAmount(ord);
                      const isSel = selectedTable?.id === tbl.id;
                      return (
                        <button
                          key={tbl.id}
                          type="button"
                          onClick={() => {
                            setSelectedTableId(tbl.id);
                            setStatusError('');
                          }}
                          className={`p-3.5 text-left rounded-xl border-2 transition-colors cursor-pointer ${meta.border} ${meta.bg} ${
                            isSel ? 'ring-2 ring-slate-900 ring-offset-1' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-base font-bold text-slate-900">{tbl.code}</span>
                            <span className={`text-[11px] font-medium ${meta.text}`}>
                              {isMy ? meta.labelMm : meta.label}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 truncate mt-0.5">
                            {tbl.name}
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-slate-600 mt-3 pt-2 border-t border-slate-200/70 tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <Users className="w-3 h-3" />
                              {tbl.activeGuestCount || tbl.seats}
                            </span>
                            {unpaid ? (
                              <span className="font-semibold text-amber-800">
                                {formatMoney(unpaidBal, store.currency)}
                              </span>
                            ) : ord ? (
                              <span className="font-semibold text-emerald-700">Paid</span>
                            ) : (
                              <span>{tbl.occupiedSinceMs ? formatWaitDuration(tbl.occupiedSinceMs) : `${tbl.seats} seats`}</span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Selected Table Detail Panel */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4 text-xs sticky top-4">
            {!selectedTable ? (
              <div className="py-8 text-center text-slate-500">
                {isMy ? 'စားပွဲတစ်ခုကို ရွေးချယ်ပါ။' : 'Select a table to manage its order or status.'}
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      {selectedTable.code} · {selectedTable.name}
                    </h3>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {selectedTable.zone} · {selectedTable.seats} seats
                    </div>
                  </div>
                  {canManageTables && selectedTable.status === 'free' && !selectedOrderUnpaid && (
                    <RiskConfirmButton
                      variant="danger"
                      confirmTitle={`Delete table ${selectedTable.code}?`}
                      confirmMessage={`Remove "${selectedTable.code} · ${selectedTable.name}" from your floor plan. This cannot be undone.`}
                      confirmLabel="Delete Table"
                      onAction={async () => {
                        try {
                          await deleteRestaurantTable(store.id, selectedTable.id);
                          setSelectedTableId(null);
                        } catch (err) {
                          reportError(err);
                        }
                      }}
                      className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </RiskConfirmButton>
                  )}
                </div>

                {/* Unpaid Bill Lock Warning Banner (also covers legacy non-occupied tables holding an open bill) */}
                {selectedOrderUnpaid && (
                  <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-lg flex items-start gap-2 text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="min-w-0 leading-snug font-medium">
                      {isMy
                        ? `ငွေမရှင်းရသေးပါ: ${formatMoney(selectedUnpaidAmount, store.currency)} — စားပွဲမပိတ်မီ ဘေလ်ရှင်းပါ။`
                        : `Unpaid bill: ${formatMoney(selectedUnpaidAmount, store.currency)} — settle before closing table.`}
                    </div>
                  </div>
                )}

                {/* Transition / Service Error Banner */}
                {statusError && (
                  <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg flex items-start justify-between gap-2 text-red-700 overflow-hidden">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      {statusError.split('\n').map((line, idx) => (
                        <div
                          key={idx}
                          className={
                            idx === 0
                              ? 'leading-snug font-medium break-words'
                              : 'text-[10px] font-mono text-red-600 break-all'
                          }
                        >
                          {line}
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setStatusError('')}
                      aria-label="Dismiss error"
                      className="p-0.5 text-red-500 hover:text-red-800 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Guarded Status Switcher */}
                <div className="grid grid-cols-2 gap-1.5">
                  {(['free', 'occupied', 'cleaning', 'reserved'] as TableStatus[]).map((st) => {
                    const isCurrent = selectedTable.status === st;
                    const transition = transitionMap?.[st];
                    const blockedByUnpaid =
                      !isCurrent && selectedTable.status === 'occupied' && selectedOrderUnpaid;
                    const disabled = isCurrent || busy || blockedByUnpaid || (transition ? !transition.ok : false);
                    return (
                      <button
                        key={st}
                        type="button"
                        disabled={disabled}
                        title={
                          isCurrent
                            ? 'Current status'
                            : transition && !transition.ok
                              ? transition.reason
                              : `Switch table to ${TABLE_STATUS_META[st].label}`
                        }
                        onClick={() => {
                          if (!transition || !transition.ok) {
                            reportError(new Error(transition?.reason || 'Invalid status transition.'));
                            return;
                          }
                          setPendingStatusChange({
                            table: selectedTable,
                            nextStatus: st,
                            isMarkClean: selectedTable.status === 'cleaning' && st === 'free',
                          });
                        }}
                        className={`py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${
                          isCurrent
                            ? 'bg-slate-900 border-slate-900 text-white cursor-default'
                            : disabled
                              ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed opacity-70'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer'
                        }`}
                      >
                        {isMy ? TABLE_STATUS_META[st].labelMm : TABLE_STATUS_META[st].label}
                      </button>
                    );
                  })}
                </div>

                {/* Primary Mark Clean CTA for Cleaning tables */}
                {selectedTable.status === 'cleaning' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setPendingStatusChange({
                        table: selectedTable,
                        nextStatus: 'free',
                        isMarkClean: true,
                      })
                    }
                    className="w-full py-2.5 px-3 inline-flex items-center justify-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white rounded-lg font-medium cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{isMy ? 'သန့်ရှင်းပြီး (Free ထားမည်)' : 'Mark Clean (Set Free)'}</span>
                  </button>
                )}

                {selectedOrder ? (
                  <div className="space-y-3 border-t border-slate-200 pt-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="font-semibold text-slate-900">{selectedOrder.orderNo}</span>
                        <span
                          className={`ml-2 text-[10px] font-semibold uppercase tracking-wide ${
                            selectedOrderUnpaid ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {selectedOrder.paidStatus}
                        </span>
                      </div>
                      <span className="font-mono font-semibold text-teal-800 tabular-nums">
                        {selectedOrderUnpaid
                          ? formatMoney(selectedUnpaidAmount, store.currency)
                          : formatMoney(selectedOrder.total, store.currency)}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100 max-h-52 overflow-y-auto">
                      {selectedOrder.items
                        .filter((i) => i.status !== 'cancelled')
                        .map((i) => (
                          <div key={i.id} className="py-1.5 flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-slate-900 font-medium truncate">
                                {i.qty}× {i.name}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {i.course} · {i.fired ? i.status : 'HOLD'}
                              </div>
                            </div>
                            <span className="font-mono text-slate-700 shrink-0">
                              {formatMoney(i.qty * i.unitPrice, store.currency)}
                            </span>
                          </div>
                        ))}
                    </div>

                    {/* Course Firing */}
                    {courseFiringEnabled && selectedOrderUnpaid && (
                      <div className="flex flex-wrap gap-1.5">
                        {COURSE_OPTIONS.map((c) => {
                          const hasHeld = selectedOrder.items.some(
                            (i) => i.course === c.id && !i.fired && i.status !== 'cancelled',
                          );
                          if (!hasHeld) return null;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              disabled={busy}
                              onClick={() => void handleFireCourse(selectedOrder, c.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-amber-600 text-white rounded-md cursor-pointer"
                            >
                              <Flame className="w-3 h-3" />
                              Fire {c.label}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Primary Pay / Split CTA when bill is unpaid */}
                    {selectedOrderUnpaid && canSettle && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setCheckoutOrder(selectedOrder)}
                        className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-3 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white rounded-lg font-semibold cursor-pointer"
                      >
                        <ReceiptText className="w-4 h-4" />
                        <span>
                          {isMy
                            ? `ဘေလ်ရှင်း / ခွဲရှင်း · ${formatMoney(selectedUnpaidAmount, store.currency)}`
                            : `Pay / Split · ${formatMoney(selectedUnpaidAmount, store.currency)}`}
                        </span>
                      </button>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => openOrderComposer('dine_in', selectedTable)}
                        className="py-2 px-3 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg font-medium cursor-pointer"
                      >
                        + Add Items
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTargetTableId('');
                          setTransferMode({ type: 'transfer', table: selectedTable, order: selectedOrder });
                        }}
                        className="inline-flex items-center justify-center gap-1 py-2 px-3 border border-slate-200 rounded-lg hover:bg-slate-50 font-medium cursor-pointer"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        Transfer
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setTargetTableId('');
                          setTransferMode({ type: 'merge', table: selectedTable, order: selectedOrder });
                        }}
                        className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-[11px] border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                      >
                        <GitMerge className="w-3 h-3" />
                        Merge
                      </button>
                      {selectedOrderUnpaid && selectedOrder.paidStatus === 'unpaid' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setVoidConfirmOrder(selectedOrder)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>{isMy ? 'Void မှာစာ' : 'Void Order'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : selectedTable.status !== 'cleaning' ? (
                  <button
                    type="button"
                    onClick={() => openOrderComposer('dine_in', selectedTable)}
                    className="w-full py-2.5 bg-teal-700 hover:bg-teal-800 text-white rounded-lg font-medium cursor-pointer"
                  >
                    {isMy ? 'စားပွဲမှာစာ ဖွင့်မည်' : 'Open Table Order'}
                  </button>
                ) : (
                  <p className="text-[11px] text-slate-500 text-center">
                    {isMy
                      ? 'မှာစာအသစ်ဖွင့်ရန် Mark Clean ကို အရင်နှိပ်ပါ။'
                      : 'Mark table Clean (Free) before opening a new order.'}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {openOrdersByType.length === 0 ? (
            <div className="col-span-full bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
              No active {ORDER_TYPE_LABELS[tab].en.toLowerCase()} orders.
            </div>
          ) : (
            openOrdersByType.map((ord) => (
              <div
                key={ord.id}
                className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <div className="font-semibold text-slate-900">{ord.orderNo}</div>
                    <div className="text-[11px] text-slate-500">
                      {ord.customerName || ORDER_TYPE_LABELS[ord.orderType].en}
                      {ord.externalOrderRef ? ` · #${ord.externalOrderRef}` : ''}
                    </div>
                  </div>
                  <span className="font-mono font-semibold text-teal-800">
                    {formatMoney(ord.total - ord.paidAmount, store.currency)}
                  </span>
                </div>
                <div className="text-[11px] text-slate-600 space-y-0.5">
                  {ord.items.slice(0, 4).map((i) => (
                    <div key={i.id}>
                      {i.qty}× {i.name}
                    </div>
                  ))}
                  {ord.items.length > 4 && <div>+{ord.items.length - 4} more</div>}
                </div>
                {canSettle && (
                  <button
                    type="button"
                    onClick={() => setCheckoutOrder(ord)}
                    className="w-full py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-lg font-medium cursor-pointer"
                  >
                    Settle Bill
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Order Composer Modal */}
      {orderModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl shadow-xl my-auto overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {newOrderType === 'dine_in' && selectedTable
                  ? `${selectedTable.code} · ${selectedTable.name}`
                  : ORDER_TYPE_LABELS[newOrderType][lang]}
              </h2>
              <button
                type="button"
                onClick={() => setOrderModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-5 max-h-[72vh] overflow-y-auto">
              <div className="md:col-span-3 p-4 border-r border-slate-200 grid grid-cols-2 sm:grid-cols-3 gap-2.5 content-start">
                {activeMenu.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => addProductToDraft(item)}
                    className="p-3 text-left border border-slate-200 hover:border-teal-600 rounded-lg bg-white hover:bg-teal-50/40 cursor-pointer text-xs"
                  >
                    <div className="font-medium text-slate-900 line-clamp-2">
                      {isMy && item.nameMm ? item.nameMm : item.name}
                    </div>
                    <div className="text-teal-800 font-mono font-semibold mt-1">
                      {formatMoney(item.retailPrice, store.currency)}
                    </div>
                    {item.modifierGroups && item.modifierGroups.length > 0 && (
                      <div className="text-[10px] text-slate-500 mt-0.5 inline-flex items-center gap-0.5">
                        <Sparkles className="w-2.5 h-2.5" /> Options
                      </div>
                    )}
                  </button>
                ))}
              </div>
              <div className="md:col-span-2 p-4 space-y-3 text-xs bg-slate-50/60">
                {newOrderType === 'dine_in' ? (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Guests</label>
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={guestCount}
                      onChange={(e) => setGuestCount(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input
                      placeholder="Customer name"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg"
                    />
                    <input
                      placeholder="Phone"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg"
                    />
                    {newOrderType === 'delivery' && (
                      <input
                        placeholder="Delivery address"
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg"
                      />
                    )}
                  </div>
                )}

                <div className="divide-y divide-slate-200 max-h-60 overflow-y-auto">
                  {draftLines.map((line, idx) => (
                    <div key={`${line.product.id}_${idx}`} className="py-2 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900">
                          {line.qty}× {line.product.name}
                        </div>
                        {line.selectedModifiers.length > 0 && (
                          <div className="text-[10px] text-slate-500">
                            {line.selectedModifiers.map((m) => m.optionName).join(', ')}
                          </div>
                        )}
                        {line.note && (
                          <div className="text-[10px] text-amber-800">Note: {line.note}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono">
                          {formatMoney(
                            computeItemUnitPrice(line.product.retailPrice, line.selectedModifiers) *
                              line.qty,
                            store.currency,
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftLines((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {draftLines.length === 0 && (
                    <div className="py-8 text-center text-slate-400">Tap menu items to add</div>
                  )}
                </div>

                {error && <div className="text-red-700">{error}</div>}
                <button
                  type="button"
                  disabled={busy || draftLines.length === 0}
                  onClick={() => void handleSubmitOrder()}
                  className="w-full py-2.5 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white rounded-lg font-medium cursor-pointer"
                >
                  {busy ? 'Sending...' : 'Send Order to Kitchen'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modifier Picker Modal */}
      {modPickerProduct && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">{modPickerProduct.name}</h3>
              <button type="button" onClick={() => setModPickerProduct(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {(modPickerProduct.modifierGroups ?? []).map((grp) => (
              <div key={grp.id} className="space-y-1.5">
                <div className="font-medium text-slate-800">
                  {grp.name} {grp.required ? '*' : ''}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {grp.options.map((opt) => {
                    const selected = pickedMods.some(
                      (m) => m.groupId === grp.id && m.optionId === opt.id,
                    );
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setPickedMods((prev) => {
                            if (grp.multiSelect) {
                              return selected
                                ? prev.filter((m) => !(m.groupId === grp.id && m.optionId === opt.id))
                                : [
                                    ...prev,
                                    {
                                      groupId: grp.id,
                                      groupName: grp.name,
                                      optionId: opt.id,
                                      optionName: opt.name,
                                      priceDelta: opt.priceDelta,
                                    },
                                  ];
                            }
                            return [
                              ...prev.filter((m) => m.groupId !== grp.id),
                              {
                                groupId: grp.id,
                                groupName: grp.name,
                                optionId: opt.id,
                                optionName: opt.name,
                                priceDelta: opt.priceDelta,
                              },
                            ];
                          });
                        }}
                        className={`px-3 py-1.5 rounded-lg border cursor-pointer ${
                          selected
                            ? 'bg-teal-700 border-teal-700 text-white'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        {opt.name}
                        {opt.priceDelta > 0 ? ` (+${formatMoney(opt.priceDelta, store.currency)})` : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <input
              type="text"
              value={itemNote}
              onChange={(e) => setItemNote(e.target.value)}
              placeholder="Kitchen note (e.g. no coriander)"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
            />
            <button
              type="button"
              onClick={confirmModifierPick}
              className="w-full py-2.5 bg-teal-700 hover:bg-teal-800 text-white rounded-lg font-medium cursor-pointer"
            >
              Add · {formatMoney(computeItemUnitPrice(modPickerProduct.retailPrice, pickedMods), store.currency)}
            </button>
          </div>
        </div>
      )}

      {/* Transfer / Merge Modal */}
      {transferMode && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-4 text-xs">
            <h3 className="text-base font-semibold text-slate-900 capitalize">
              {transferMode.type} {transferMode.table.code}
            </h3>
            <select
              value={targetTableId}
              onChange={(e) => setTargetTableId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
            >
              <option value="">Select destination table...</option>
              {tables
                .filter(
                  (t) =>
                    t.id !== transferMode.table.id &&
                    (transferMode.type === 'merge' || t.status === 'free'),
                )
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} · {t.name} ({t.status})
                  </option>
                ))}
            </select>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTransferMode(null)}
                className="px-3 py-2 border border-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!targetTableId || busy}
                onClick={() => void handleTransferOrMerge()}
                className="px-4 py-2 text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Table Modal */}
      {addTableOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateTable}
            className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-3 text-xs"
          >
            <h3 className="text-base font-semibold text-slate-900">Add Table</h3>
            <input
              required
              placeholder="Code (e.g. T5)"
              value={tblCode}
              onChange={(e) => setTblCode(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono"
            />
            <input
              placeholder="Display Name (e.g. Corner Booth)"
              value={tblName}
              onChange={(e) => setTblName(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                placeholder="Zone"
                value={tblZone}
                onChange={(e) => setTblZone(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
              />
              <input
                type="number"
                min={1}
                max={40}
                value={tblSeats}
                onChange={(e) => setTblSeats(Number(e.target.value) || 4)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setAddTableOpen(false)} className="px-3 py-2 border border-slate-200 rounded-lg cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-4 py-2 text-white bg-teal-700 rounded-lg cursor-pointer">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Checkout / Split Bill Modal */}
      {checkoutOrder && (
        <OrderCheckoutModal
          order={checkoutOrder}
          store={store}
          products={products}
          defaultWarehouseId={defaultWarehouseId}
          lang={lang}
          actorName={actorName}
          actorEmail={actorEmail}
          allowSplitAndTips={splitAndTipsEnabled}
          onClose={() => setCheckoutOrder(null)}
          onSettled={({ sale, fullyPaid }) => {
            const settledOrder = checkoutOrder;
            const tableId = settledOrder.tableId;
            const prevTable = tableId ? tables.find((t) => t.id === tableId) : undefined;
            setCheckoutOrder(null);
            setStatusError('');
            if (fullyPaid && tableId) {
              const undoSnap = {
                orderId: settledOrder.id,
                guestCount: settledOrder.guestCount || prevTable?.activeGuestCount || 1,
                occupiedSinceMs: prevTable?.occupiedSinceMs || settledOrder.createdAtMs || Date.now(),
              };
              showUndoToast({
                message: isMy
                  ? 'ဘေလ်ရှင်းပြီးပါပြီ။ စားပွဲကို သန့်ရှင်းရေး အဖြစ်သတ်မှတ်လိုက်ပါပြီ။'
                  : 'Bill settled. Table marked Cleaning.',
                undoLabel: isMy ? 'ပြန်ယူမည်' : 'Undo',
                durationMs: 5000,
                onUndo: () => undoTableCleaningAfterSettle(store.id, tableId, undoSnap),
              });
            } else if (!fullyPaid) {
              const remaining = Math.max(0, getOrderUnpaidAmount(settledOrder) - sale.total);
              showUndoToast({
                message: isMy
                  ? `တစ်စိတ်တစ်ပိုင်း ငွေရှင်းပြီး။ ကျန်ငွေ ${formatMoney(remaining, store.currency)} — စားပွဲဆက်ဖွင့်ထားပါမည်။`
                  : `Partial payment recorded. Remaining: ${formatMoney(remaining, store.currency)} — table remains Occupied.`,
                durationMs: 5000,
              });
            }
            onSaleCompleted(sale);
          }}
        />
      )}

      {/* Manual Status Change Confirmation Modal */}
      <ConfirmDialog
        open={Boolean(pendingStatusChange)}
        title={
          pendingStatusChange
            ? pendingStatusChange.isMarkClean
              ? isMy
                ? `စားပွဲ ${pendingStatusChange.table.code} ကို သန့်ရှင်းပြီး အဖြစ်ပြောင်းမည်လား?`
                : `Mark Table ${pendingStatusChange.table.code} Clean?`
              : isMy
                ? `စားပွဲ ${pendingStatusChange.table.code} အခြေအနေ ပြောင်းမည်လား?`
                : `Change ${pendingStatusChange.table.code} to ${TABLE_STATUS_META[pendingStatusChange.nextStatus].label}?`
            : ''
        }
        message={
          pendingStatusChange
            ? pendingStatusChange.isMarkClean
              ? `Table ${pendingStatusChange.table.code} will transition from Cleaning → Free and become ready for new guests.`
              : `Confirm status change: ${TABLE_STATUS_META[pendingStatusChange.table.status].label} → ${TABLE_STATUS_META[pendingStatusChange.nextStatus].label}.`
            : ''
        }
        confirmLabel={
          pendingStatusChange?.isMarkClean
            ? isMy
              ? 'သန့်ရှင်းပြီး (Free)'
              : 'Mark Clean'
            : isMy
              ? 'အတည်ပြုမည်'
              : 'Confirm Change'
        }
        cancelLabel={isMy ? 'မလုပ်ပါ' : 'Cancel'}
        variant={pendingStatusChange?.nextStatus === 'cleaning' ? 'warning' : 'default'}
        busy={busy}
        onConfirm={handleConfirmStatusChange}
        onCancel={() => {
          if (!busy) setPendingStatusChange(null);
        }}
      />

      {/* Explicit Order Void Step 1: Confirmation */}
      <ConfirmDialog
        open={Boolean(voidConfirmOrder)}
        title={
          voidConfirmOrder
            ? isMy
              ? `မှာစာ ${voidConfirmOrder.orderNo} ကို Void ပြုလုပ်မည်လား?`
              : `Void Unpaid Order ${voidConfirmOrder.orderNo}?`
            : ''
        }
        message={
          voidConfirmOrder
            ? `Unpaid bill (${formatMoney(getOrderUnpaidAmount(voidConfirmOrder), store.currency)}) will be voided and the table released. Owner/Manager PIN is required when configured. This cannot be undone.`
            : ''
        }
        confirmLabel={isMy ? 'ဆက်လက် Void မည်' : 'Continue to Void'}
        cancelLabel={isMy ? 'မလုပ်ပါ' : 'Keep Order'}
        variant="danger"
        onConfirm={handleVoidOrderConfirmed}
        onCancel={() => setVoidConfirmOrder(null)}
      />

      {/* Explicit Order Void Step 2: Owner/Manager PIN Verification */}
      {voidPinOrder && (
        <ApprovalPinModal
          store={store}
          members={members}
          ownerEmail={ownerEmail}
          maker={effectiveMaker}
          branchId={defaultWarehouseId}
          actionType="VOID"
          entityType="cart"
          entityId={voidPinOrder.id}
          entityRef={voidPinOrder.orderNo}
          summary={`Void unpaid table order ${voidPinOrder.orderNo} (${formatMoney(getOrderUnpaidAmount(voidPinOrder), store.currency)})`}
          payloadJson={JSON.stringify({
            orderNo: voidPinOrder.orderNo,
            tableId: voidPinOrder.tableId,
            unpaidAmount: getOrderUnpaidAmount(voidPinOrder),
          })}
          reasons={['Owner/Manager PIN required to void an open dining bill.']}
          severity="critical"
          diffRows={[]}
          allowQueue={false}
          onApprovedByPin={async (checker, finalReason, checkerNote) => {
            const target = voidPinOrder;
            setVoidPinOrder(null);
            setStatusError('');
            setBusy(true);
            try {
              await recordInlinePinApproval({
                store,
                branchId: defaultWarehouseId || 'wh_main',
                actionType: 'VOID',
                entityType: 'cart',
                entityId: target.id,
                entityRef: target.orderNo,
                summary: `Void unpaid table order ${target.orderNo}`,
                payloadJson: JSON.stringify({
                  orderNo: target.orderNo,
                  unpaidAmount: getOrderUnpaidAmount(target),
                }),
                reason: finalReason,
                maker: effectiveMaker,
                checker,
                checkerNote,
                markExecuted: true,
              });
              const nextStatus = await voidKitchenOrder(store.id, {
                order: target,
                reason: finalReason,
                checkerName: checker.name,
                checkerRole: checker.role,
              });
              showUndoToast({
                message: nextStatus
                  ? `Order ${target.orderNo} voided by ${checker.name}. Table marked ${TABLE_STATUS_META[nextStatus].label}.`
                  : `Order ${target.orderNo} voided by ${checker.name}.`,
                durationMs: 5000,
              });
            } catch (err) {
              reportError(err);
            } finally {
              setBusy(false);
            }
          }}
          onSubmittedToQueue={() => setVoidPinOrder(null)}
          onClose={() => setVoidPinOrder(null)}
        />
      )}
    </div>
  );
}
