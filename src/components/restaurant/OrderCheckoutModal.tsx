import { useMemo, useState } from 'react';
import { CreditCard, ReceiptText, Users, X } from 'lucide-react';
import { formatMoney, PAYMENT_METHOD_LABELS } from '../../lib/format';
import {
  computeRestaurantOrderTotals,
  splitAmountEvenly,
} from '../../lib/restaurant';
import { settleKitchenOrder } from '../../services/restaurantService';
import type {
  KitchenOrder,
  LanguageCode,
  PaymentMethod,
  Product,
  Sale,
  StoreSettings,
} from '../../types/erp';

interface OrderCheckoutModalProps {
  order: KitchenOrder;
  store: StoreSettings;
  products: Product[];
  defaultWarehouseId: string;
  lang: LanguageCode;
  actorName?: string;
  actorEmail?: string;
  allowSplitAndTips: boolean;
  initialDiscountAmount?: number;
  initialServiceChargePct?: number;
  initialTipAmount?: number;
  onClose: () => void;
  onSettled: (result: { sale: Sale; fullyPaid: boolean }) => void;
}

const METHODS: PaymentMethod[] = [
  'cash',
  'kbzpay',
  'wavepay',
  'ayapay',
  'cbpay',
  'mmqr',
  'bank',
];

export function OrderCheckoutModal({
  order,
  store,
  products,
  defaultWarehouseId,
  lang,
  actorName,
  actorEmail,
  allowSplitAndTips,
  initialDiscountAmount,
  initialServiceChargePct,
  initialTipAmount,
  onClose,
  onSettled,
}: OrderCheckoutModalProps) {
  const isMy = lang === 'my';
  const [splitMode, setSplitMode] = useState<'none' | 'by_item' | 'by_amount'>('none');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paymentRef, setPaymentRef] = useState('');
  const [discountAmount, setDiscountAmount] = useState(
    initialDiscountAmount ?? order.discountAmount ?? 0,
  );
  const [serviceChargePct, setServiceChargePct] = useState(
    initialServiceChargePct ?? order.serviceChargePct ?? store.serviceChargePct ?? 0,
  );
  const [tipAmount, setTipAmount] = useState(initialTipAmount ?? 0);
  const [cashReceived, setCashReceived] = useState<string>('');
  const [splitWays, setSplitWays] = useState(2);
  const [customAmount, setCustomAmount] = useState<string>('');
  const [selectedQtys, setSelectedQtys] = useState<Record<string, number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const tipPresets = store.defaultTipPresets?.length ? store.defaultTipPresets : [0, 5, 10, 15];
  const activeItems = useMemo(
    () => order.items.filter((i) => i.status !== 'cancelled'),
    [order.items],
  );

  const fullTotals = useMemo(
    () =>
      computeRestaurantOrderTotals({
        items: activeItems,
        discountAmount,
        serviceChargePct,
        taxRate: store.taxRate ?? 0,
        taxMode: store.taxMode ?? 'exclusive',
        tipAmount: 0,
      }),
    [activeItems, discountAmount, serviceChargePct, store.taxRate, store.taxMode],
  );

  const remainingBalance = Math.max(0, fullTotals.total - (order.paidAmount || 0));

  const itemSplitSubtotal = useMemo(() => {
    return activeItems.reduce((sum, item) => {
      const unpaid = Math.max(0, item.qty - (item.paidQty ?? 0));
      const qty = Math.min(unpaid, Math.max(0, selectedQtys[item.id] ?? 0));
      return sum + qty * item.unitPrice;
    }, 0);
  }, [activeItems, selectedQtys]);

  const itemSplitTotals = useMemo(() => {
    const picked = activeItems
      .map((i) => ({
        ...i,
        qty: Math.min(Math.max(0, i.qty - (i.paidQty ?? 0)), Math.max(0, selectedQtys[i.id] ?? 0)),
      }))
      .filter((i) => i.qty > 0);
    return computeRestaurantOrderTotals({
      items: picked,
      discountAmount: 0,
      serviceChargePct,
      taxRate: store.taxRate ?? 0,
      taxMode: store.taxMode ?? 'exclusive',
      tipAmount,
    });
  }, [activeItems, selectedQtys, serviceChargePct, store.taxRate, store.taxMode, tipAmount]);

  const evenShares = useMemo(
    () => splitAmountEvenly(remainingBalance, splitWays),
    [remainingBalance, splitWays],
  );

  const payableNow = useMemo(() => {
    if (splitMode === 'by_item') return itemSplitTotals.total;
    if (splitMode === 'by_amount') {
      const parsed = Math.round(Number(customAmount) || evenShares[0] || remainingBalance);
      return Math.min(remainingBalance, Math.max(0, parsed)) + tipAmount;
    }
    return remainingBalance + tipAmount;
  }, [splitMode, itemSplitTotals.total, customAmount, evenShares, remainingBalance, tipAmount]);

  const cashNum = Number(cashReceived) || 0;
  const changeDue = paymentMethod === 'cash' && cashNum > payableNow ? cashNum - payableNow : 0;

  const handleConfirm = async () => {
    setError('');
    if (splitMode === 'by_item' && itemSplitSubtotal <= 0) {
      setError(isMy ? 'ငွေရှင်းမည့် ဟင်းပွဲကို ရွေးပါ။' : 'Select at least one item to pay.');
      return;
    }
    if (payableNow <= 0 && remainingBalance > 0) {
      setError(isMy ? 'မှန်ကန်သော ငွေပမာဏ ထည့်ပါ။' : 'Enter a valid payment amount.');
      return;
    }
    if (paymentMethod === 'cash' && cashNum > 0 && cashNum < payableNow) {
      setError(isMy ? 'လက်ခံငွေ မလုံလောက်ပါ။' : 'Cash received is less than total due.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await settleKitchenOrder(store.id, {
        order,
        store,
        products,
        defaultWarehouseId,
        paymentMethod,
        paymentRef: paymentRef.trim() || undefined,
        discountAmount,
        serviceChargePct,
        tipAmount,
        cashReceived: paymentMethod === 'cash' ? (cashNum > 0 ? cashNum : payableNow) : undefined,
        splitBillMode: splitMode,
        selectedItemQtys: splitMode === 'by_item' ? selectedQtys : undefined,
        customAmount:
          splitMode === 'by_amount'
            ? Math.min(remainingBalance, Math.max(1, Math.round(Number(customAmount) || evenShares[0] || remainingBalance)))
            : undefined,
        actorName,
        actorEmail,
      });
      onSettled(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed. Please retry.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {isMy ? 'ဘေလ်ရှင်းရန်' : 'Settle Bill'} · {order.orderNo}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {order.tableName || order.customerName || order.orderType} · {order.guestCount}{' '}
              {isMy ? 'ဦး' : 'guests'}
              {order.paidAmount > 0 &&
                ` · Paid ${formatMoney(order.paidAmount, store.currency)}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/60 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto text-xs">
          {allowSplitAndTips && (
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg font-medium">
              {(
                [
                  { id: 'none', label: isMy ? 'အပြည့်ရှင်းမည်' : 'Full Bill' },
                  { id: 'by_item', label: isMy ? 'ပစ္စည်းအလိုက်ခွဲ' : 'Split by Item' },
                  { id: 'by_amount', label: isMy ? 'ပမာဏအလိုက်ခွဲ' : 'Split by Amount' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSplitMode(tab.id)}
                  className={`py-2 rounded-md transition-colors cursor-pointer ${
                    splitMode === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {splitMode === 'by_item' && (
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
              {activeItems.map((item) => {
                const unpaid = Math.max(0, item.qty - (item.paidQty ?? 0));
                const picked = selectedQtys[item.id] ?? 0;
                return (
                  <div key={item.id} className="px-3 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{item.name}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {formatMoney(item.unitPrice, store.currency)} · {unpaid} remaining
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={picked <= 0}
                        onClick={() =>
                          setSelectedQtys((prev) => ({
                            ...prev,
                            [item.id]: Math.max(0, (prev[item.id] ?? 0) - 1),
                          }))
                        }
                        className="w-7 h-7 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      >
                        -
                      </button>
                      <span className="w-6 text-center font-mono font-semibold">{picked}</span>
                      <button
                        type="button"
                        disabled={picked >= unpaid}
                        onClick={() =>
                          setSelectedQtys((prev) => ({
                            ...prev,
                            [item.id]: Math.min(unpaid, (prev[item.id] ?? 0) + 1),
                          }))
                        }
                        className="w-7 h-7 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {splitMode === 'by_amount' && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-slate-700 font-medium">
                  <Users className="w-4 h-4 text-teal-700" />
                  <span>{isMy ? 'အညီအမျှ ခွဲယူမည့်ဦးရေ' : 'Even Split Ways'}</span>
                </div>
                <div className="flex items-center gap-1">
                  {[2, 3, 4, 5, 6].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => {
                        setSplitWays(w);
                        setCustomAmount(String(splitAmountEvenly(remainingBalance, w)[0]));
                      }}
                      className={`px-2.5 py-1 rounded border text-xs cursor-pointer ${
                        splitWays === w
                          ? 'bg-teal-700 border-teal-700 text-white'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>
              <div className="text-[11px] text-slate-600 tabular-nums">
                {splitWays} shares: {evenShares.map((s) => formatMoney(s, store.currency)).join(' + ')}
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isMy ? 'ယခုပေးချေမည့် ပမာဏ' : 'Amount to Pay Now'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={remainingBalance}
                  value={customAmount}
                  onChange={(e) => setCustomAmount(e.target.value)}
                  placeholder={String(evenShares[0] || remainingBalance)}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-teal-700"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {isMy ? 'လျှော့ဈေး' : 'Bill Discount'} ({store.currency})
              </label>
              <input
                type="number"
                min={0}
                max={fullTotals.subtotal}
                value={discountAmount}
                onChange={(e) => setDiscountAmount(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-teal-700"
              />
            </div>
            {allowSplitAndTips && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isMy ? 'ဝန်ဆောင်ခ (%)' : 'Service Charge (%)'}
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  step="0.5"
                  value={serviceChargePct}
                  onChange={(e) =>
                    setServiceChargePct(Math.max(0, Math.min(30, Number(e.target.value) || 0)))
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-teal-700"
                />
              </div>
            )}
          </div>

          {allowSplitAndTips && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="font-medium text-slate-700">
                  {isMy ? 'Tip / ဘောက်ဆူးငွေ' : 'Staff Tip'}
                </label>
                <div className="flex items-center gap-1">
                  {tipPresets.map((pct) => {
                    const presetAmt = Math.round((fullTotals.afterDiscount * pct) / 100);
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setTipAmount(presetAmt)}
                        className={`px-2 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                          tipAmount === presetAmt
                            ? 'bg-teal-700 border-teal-700 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {pct === 0 ? 'No Tip' : `${pct}%`}
                      </button>
                    );
                  })}
                </div>
              </div>
              <input
                type="number"
                min={0}
                value={tipAmount}
                onChange={(e) => setTipAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                placeholder="Custom tip amount"
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-teal-700"
              />
            </div>
          )}

          {/* Totals Summary */}
          <div className="p-3.5 bg-slate-900 text-white rounded-xl space-y-1.5 tabular-nums">
            <div className="flex justify-between text-slate-300">
              <span>{isMy ? 'စုစုပေါင်း' : 'Subtotal'}</span>
              <span>{formatMoney(fullTotals.subtotal, store.currency)}</span>
            </div>
            {fullTotals.discountAmount > 0 && (
              <div className="flex justify-between text-amber-300">
                <span>{isMy ? 'လျှော့ဈေး' : 'Discount'}</span>
                <span>-{formatMoney(fullTotals.discountAmount, store.currency)}</span>
              </div>
            )}
            {fullTotals.serviceChargeAmount > 0 && (
              <div className="flex justify-between text-slate-300">
                <span>
                  {isMy ? 'ဝန်ဆောင်ခ' : 'Service Charge'} ({serviceChargePct}%)
                </span>
                <span>{formatMoney(fullTotals.serviceChargeAmount, store.currency)}</span>
              </div>
            )}
            {fullTotals.taxAmount > 0 && (
              <div className="flex justify-between text-slate-300">
                <span>
                  {store.taxLabel || 'Tax'} ({store.taxRate}%)
                </span>
                <span>{formatMoney(fullTotals.taxAmount, store.currency)}</span>
              </div>
            )}
            {tipAmount > 0 && (
              <div className="flex justify-between text-teal-300">
                <span>{isMy ? 'Tip ငွေ' : 'Tip'}</span>
                <span>{formatMoney(tipAmount, store.currency)}</span>
              </div>
            )}
            <div className="pt-2 mt-1 border-t border-slate-700 flex justify-between text-base font-semibold">
              <span>{isMy ? 'ယခုပေးချေရမည့်ငွေ' : 'Due Now'}</span>
              <span>{formatMoney(payableNow, store.currency)}</span>
            </div>
          </div>

          {/* Payment Method */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <CreditCard className="w-3.5 h-3.5 text-teal-700" />
              <span>{isMy ? 'ငွေပေးချေမှုနည်းလမ်း' : 'Payment Method'}</span>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
              {METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPaymentMethod(m)}
                  className={`py-2 px-2 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                    paymentMethod === m
                      ? 'bg-teal-700 border-teal-700 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {PAYMENT_METHOD_LABELS[m]}
                </button>
              ))}
            </div>
            {paymentMethod === 'cash' ? (
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {isMy ? 'လက်ခံငွေ' : 'Cash Received'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={cashReceived}
                    onChange={(e) => setCashReceived(e.target.value)}
                    placeholder={String(payableNow)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div className="flex flex-col justify-end pb-2">
                  <div className="text-[11px] text-slate-500">{isMy ? 'ပြန်အမ်းငွေ' : 'Change Due'}</div>
                  <div className="text-base font-semibold text-emerald-700 tabular-nums">
                    {formatMoney(changeDue, store.currency)}
                  </div>
                </div>
              </div>
            ) : (
              <input
                type="text"
                value={paymentRef}
                onChange={(e) => setPaymentRef(e.target.value)}
                placeholder="Transaction / Slip reference (optional)"
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-teal-700"
              />
            )}
          </div>

          {error && (
            <div className="p-3 text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            {isMy ? 'ပယ်ဖျက်' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
          >
            <ReceiptText className="w-3.5 h-3.5" />
            <span>
              {submitting
                ? isMy
                  ? 'လုပ်ဆောင်နေသည်...'
                  : 'Processing...'
                : `${isMy ? 'အတည်ပြုမည်' : 'Complete Payment'} · ${formatMoney(payableNow, store.currency)}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
