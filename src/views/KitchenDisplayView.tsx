import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChefHat,
  Clock,
  Flame,
  MoreVertical,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useUndoToast } from '../hooks/useUndoToast';
import {
  formatWaitDuration,
  getWaitSeverity,
  KITCHEN_STATIONS,
  ORDER_SOURCE_LABELS,
  ORDER_STATUS_META,
  ORDER_TYPE_LABELS,
} from '../lib/restaurant';
import {
  restoreKitchenOrder,
  toggleKitchenOrderItemStatus,
  updateKitchenOrderStatus,
} from '../services/restaurantService';
import type {
  KitchenOrder,
  KitchenOrderStatus,
  KitchenStation,
  LanguageCode,
} from '../types/erp';

interface KitchenDisplayViewProps {
  storeId: string;
  orders: KitchenOrder[];
  lang: LanguageCode;
}

export function KitchenDisplayView({ storeId, orders, lang }: KitchenDisplayViewProps) {
  const isMy = lang === 'my';
  const { showUndoToast } = useUndoToast();
  const [stationFilter, setStationFilter] = useState<'all' | KitchenStation>('all');
  const [showServed, setShowServed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<KitchenOrder | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Tick local wait-time display every 10 seconds with zero Firestore reads
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 10000);
    return () => clearInterval(id);
  }, []);

  // Close ticket overflow menu when clicking outside
  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = () => setOpenMenuId(null);
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, [openMenuId]);

  const visibleOrders = useMemo(() => {
    return orders
      .filter((o) => {
        if (o.status === 'cancelled' || o.paidStatus === 'voided') return false;
        if (!showServed && o.status === 'served') return false;
        const firedItems = o.items.filter((i) => i.fired && i.status !== 'cancelled');
        if (firedItems.length === 0) return false;
        if (stationFilter !== 'all') {
          return firedItems.some((i) => i.station === stationFilter);
        }
        return true;
      })
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
  }, [orders, stationFilter, showServed]);

  const counts = useMemo(() => {
    let pending = 0;
    let preparing = 0;
    let ready = 0;
    for (const o of orders) {
      if (o.status === 'pending') pending += 1;
      else if (o.status === 'preparing') preparing += 1;
      else if (o.status === 'ready') ready += 1;
    }
    return { pending, preparing, ready };
  }, [orders]);

  const advanceOrder = async (order: KitchenOrder, nextStatus: KitchenOrderStatus) => {
    setBusyId(order.id);
    try {
      await updateKitchenOrderStatus(
        storeId,
        order,
        nextStatus,
        stationFilter === 'all' ? undefined : stationFilter,
      );
    } finally {
      setBusyId(null);
    }
  };

  const confirmCancelTicket = async () => {
    if (!cancelTarget) return;
    const target = cancelTarget;
    const snapshot: KitchenOrder = {
      ...target,
      items: target.items.map((i) => ({ ...i })),
    };
    setCancelling(true);
    setBusyId(target.id);
    try {
      await updateKitchenOrderStatus(storeId, target, 'cancelled');
      setCancelTarget(null);
      showUndoToast({
        message: isMy
          ? `မှာစာ ${target.orderNo} ကို ပယ်ဖျက်လိုက်ပါပြီ။`
          : `Ticket ${target.orderNo} cancelled.`,
        undoLabel: isMy ? 'ပြန်ယူမည်' : 'Undo',
        onUndo: () => restoreKitchenOrder(storeId, snapshot),
      });
    } finally {
      setCancelling(false);
      setBusyId(null);
    }
  };

  const cycleItem = async (
    order: KitchenOrder,
    itemId: string,
    current: KitchenOrderStatus,
  ) => {
    const next = ORDER_STATUS_META[current]?.next;
    if (!next) return;
    setBusyId(`${order.id}_${itemId}`);
    try {
      await toggleKitchenOrderItemStatus(storeId, order, itemId, next);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
            <ChefHat className="w-5 h-5 text-teal-700" />
            <span>{isMy ? 'မီးဖိုချောင် မှာစာမျက်နှာ (KDS)' : 'Kitchen Display System'}</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {counts.pending} {isMy ? 'စောင့်ဆိုင်း' : 'pending'} · {counts.preparing}{' '}
            {isMy ? 'ချက်ပြုတ်နေဆဲ' : 'preparing'} · {counts.ready}{' '}
            {isMy ? 'အဆင်သင့်' : 'ready'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowServed((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
            showServed
              ? 'bg-slate-900 border-slate-900 text-white'
              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>{showServed ? (isMy ? 'တင်ကျွေးပြီး ဖျောက်မည်' : 'Hide Served') : (isMy ? 'တင်ကျွေးပြီး ပြန်ကြည့်မည်' : 'Recall Served')}</span>
        </button>
      </div>

      {/* Station Routing Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
        <button
          type="button"
          onClick={() => setStationFilter('all')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
            stationFilter === 'all'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          {isMy ? 'အားလုံး' : 'All Stations'}
        </button>
        {KITCHEN_STATIONS.map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => setStationFilter(st.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
              stationFilter === st.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {isMy ? st.labelMm : st.label}
          </button>
        ))}
      </div>

      {visibleOrders.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
          <div className="text-sm font-medium text-slate-900">
            {isMy ? 'မီးဖိုချောင် မှာစာ အားလုံး ပြီးစီးပါပြီ' : 'Kitchen queue is clear'}
          </div>
          <p className="text-xs text-slate-500">
            {isMy
              ? 'စားပွဲမှာစာ သို့မဟုတ် QR မှာစာ အသစ်ဝင်လာပါက ဤနေရာတွင် ချက်ချင်းပြသပါမည်။'
              : 'New dine-in, takeaway, delivery, and QR orders appear here instantly.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {visibleOrders.map((order) => {
            const severity = getWaitSeverity(order.createdAtMs, nowMs);
            const items = order.items.filter(
              (i) =>
                i.fired &&
                i.status !== 'cancelled' &&
                (stationFilter === 'all' || i.station === stationFilter),
            );
            const heldItems = order.items.filter((i) => !i.fired && i.status !== 'cancelled');
            const meta = ORDER_STATUS_META[order.status];
            const borderCls =
              order.status === 'ready'
                ? 'border-emerald-500'
                : order.status === 'served'
                  ? 'border-slate-300 opacity-75'
                  : severity === 'urgent'
                    ? 'border-red-500'
                    : severity === 'warning'
                      ? 'border-amber-400'
                      : 'border-slate-200';
            const headerCls =
              order.status === 'ready'
                ? 'bg-emerald-700 text-white'
                : severity === 'urgent' && order.status !== 'served'
                  ? 'bg-red-700 text-white'
                  : severity === 'warning' && order.status !== 'served'
                    ? 'bg-amber-600 text-white'
                    : 'bg-slate-900 text-white';

            return (
              <div
                key={order.id}
                className={`bg-white border-2 ${borderCls} rounded-xl overflow-hidden flex flex-col`}
              >
                <div className={`px-4 py-3 ${headerCls} flex items-start justify-between gap-2`}>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">
                      {order.tableName || ORDER_TYPE_LABELS[order.orderType][lang]}
                    </div>
                    <div className="text-[11px] opacity-90 mt-0.5">
                      {order.orderNo} · {ORDER_SOURCE_LABELS[order.source]}
                      {order.externalOrderRef ? ` · #${order.externalOrderRef}` : ''}
                    </div>
                  </div>
                  <div className="flex items-start gap-1.5 shrink-0">
                    <div className="text-right tabular-nums">
                      <div className="inline-flex items-center gap-1 text-xs font-semibold">
                        <Clock className="w-3.5 h-3.5" />
                        <span>{formatWaitDuration(order.createdAtMs, nowMs)}</span>
                      </div>
                      <div className="text-[10px] uppercase tracking-wide opacity-90">
                        {isMy ? meta.labelMm : meta.label}
                      </div>
                    </div>
                    {order.status !== 'served' && (
                      <div className="relative" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          aria-label={isMy ? 'အခြားလုပ်ဆောင်ချက်များ' : 'More ticket actions'}
                          onClick={() => setOpenMenuId((cur) => (cur === order.id ? null : order.id))}
                          className="p-1 rounded-md text-white/85 hover:text-white hover:bg-white/15 cursor-pointer"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                        {openMenuId === order.id && (
                          <div className="absolute right-0 mt-1 w-44 bg-white border border-slate-200 rounded-lg shadow-lg py-1 z-20">
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId(null);
                                setCancelTarget(order);
                              }}
                              className="w-full px-3 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50 flex items-center gap-2 cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>{isMy ? 'မှာစာ ပယ်ဖျက်မည်' : 'Cancel Ticket'}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="p-3.5 divide-y divide-slate-100 flex-1">
                  {items.map((item) => {
                    const itemMeta = ORDER_STATUS_META[item.status];
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={busyId === `${order.id}_${item.id}` || !itemMeta.next}
                        onClick={() => void cycleItem(order, item.id, item.status)}
                        className="w-full py-2.5 text-left flex items-start justify-between gap-3 hover:bg-slate-50 rounded px-1 -mx-1 cursor-pointer disabled:cursor-default"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-teal-800">
                              {item.qty}×
                            </span>
                            <span
                              className={
                                item.status === 'served' ? 'line-through text-slate-400' : ''
                              }
                            >
                              {isMy && item.nameMm ? item.nameMm : item.name}
                            </span>
                          </div>
                          {item.selectedModifiers && item.selectedModifiers.length > 0 && (
                            <div className="text-[11px] text-slate-600 pl-6">
                              {item.selectedModifiers.map((m) => m.optionName).join(', ')}
                            </div>
                          )}
                          {item.note && (
                            <div className="text-[11px] text-amber-800 pl-6 font-medium">
                              Note: {item.note}
                            </div>
                          )}
                          <div className="text-[10px] text-slate-400 pl-6 mt-0.5 uppercase tracking-wide">
                            {item.station} · {item.course}
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-medium shrink-0 ${
                            item.status === 'ready'
                              ? 'text-emerald-700'
                              : item.status === 'preparing'
                                ? 'text-amber-700'
                                : item.status === 'served'
                                  ? 'text-slate-400'
                                  : 'text-slate-600'
                          }`}
                        >
                          {isMy ? itemMeta.labelMm : itemMeta.label}
                        </span>
                      </button>
                    );
                  })}

                  {heldItems.length > 0 && (
                    <div className="pt-2.5 text-[11px] text-slate-500">
                      {isMy ? 'မလွှတ်သေးသော Course:' : 'Held courses:'}{' '}
                      {heldItems.map((h) => `${h.qty}× ${h.name} (${h.course})`).join(', ')}
                    </div>
                  )}
                </div>

                {order.status !== 'served' && meta.next && (
                  <div className="px-3.5 py-3 border-t border-slate-100 bg-slate-50 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => void advanceOrder(order, meta.next!)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                    >
                      <Flame className="w-3.5 h-3.5" />
                      <span>{meta.nextLabel}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={
          cancelTarget
            ? isMy
              ? `မှာစာ ${cancelTarget.orderNo} ကို ပယ်ဖျက်မည်လား?`
              : `Cancel Ticket ${cancelTarget.orderNo}?`
            : ''
        }
        message={
          cancelTarget
            ? isMy
              ? `မှာစာ ${cancelTarget.orderNo}${cancelTarget.tableName ? ` (${cancelTarget.tableName})` : ''} ကို မီးဖိုချောင်မှ ဖယ်ရှားပြီး စားပွဲကို လွတ်လပ်အောင် ပြန်ထားပါမည်။ ဤလုပ်ဆောင်ချက်ကို ပြန်ပြင်၍မရပါ။`
              : `Ticket ${cancelTarget.orderNo}${cancelTarget.tableName ? ` (${cancelTarget.tableName})` : ''} will be removed from KDS and its table freed. This cannot be undone.`
            : ''
        }
        confirmLabel={isMy ? 'မှာစာ ပယ်ဖျက်မည်' : 'Cancel Ticket'}
        cancelLabel={isMy ? 'မလုပ်ပါ' : 'Keep Ticket'}
        variant="danger"
        busy={cancelling}
        onConfirm={confirmCancelTicket}
        onCancel={() => {
          if (!cancelling) setCancelTarget(null);
        }}
      />
    </div>
  );
}
