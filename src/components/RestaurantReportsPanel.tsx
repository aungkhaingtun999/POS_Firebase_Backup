import { useMemo } from 'react';
import { Clock, ChefHat, Coins, UtensilsCrossed } from 'lucide-react';
import { formatMoney } from '../lib/format';
import { computeRestaurantAnalytics } from '../lib/restaurant';
import type { CurrencyCode, KitchenOrder, LanguageCode, Sale } from '../types/erp';

interface RestaurantReportsPanelProps {
  orders: KitchenOrder[];
  sales: Sale[];
  currency: CurrencyCode;
  lang: LanguageCode;
}

export function RestaurantReportsPanel({
  orders,
  sales,
  currency,
  lang,
}: RestaurantReportsPanelProps) {
  const isMy = lang === 'my';
  const summary = useMemo(() => computeRestaurantAnalytics(orders, sales), [orders, sales]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <UtensilsCrossed className="w-3.5 h-3.5 text-teal-700" />
            <span>{isMy ? 'မှာစာ စုစုပေါင်း' : 'Restaurant Orders'}</span>
          </div>
          <div className="text-xl font-semibold text-slate-900 tabular-nums">
            {summary.totalOrders}
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums">
            Avg {formatMoney(summary.avgTicketAmount, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <ChefHat className="w-3.5 h-3.5 text-teal-700" />
            <span>{isMy ? 'မီးဖိုချောင် ကြာချိန်' : 'Avg Kitchen Prep'}</span>
          </div>
          <div className="text-xl font-semibold text-slate-900 tabular-nums">
            {summary.avgKitchenPrepMin}m
          </div>
          <div className="text-[11px] text-slate-500">Order → Ready</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-teal-700" />
            <span>{isMy ? 'စားပွဲ လည်ပတ်ချိန်' : 'Table Turnover'}</span>
          </div>
          <div className="text-xl font-semibold text-slate-900 tabular-nums">
            {summary.avgTableTurnoverMin}m
          </div>
          <div className="text-[11px] text-slate-500">{summary.dineInOrders} dine-in checks</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Coins className="w-3.5 h-3.5 text-teal-700" />
            <span>{isMy ? 'Tips နှင့် ဝန်ဆောင်ခ' : 'Tips & Service'}</span>
          </div>
          <div className="text-xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(summary.totalTips, currency)}
          </div>
          <div className="text-[11px] text-slate-500 tabular-nums">
            Service: {formatMoney(summary.totalServiceCharge, currency)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900">
            {isMy ? 'အရောင်းရဆုံး ဟင်းပွဲများ' : 'Top Menu Items'}
          </h3>
          {summary.topMenuItems.length === 0 ? (
            <p className="text-slate-500">No menu orders yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {summary.topMenuItems.map((it) => (
                <div key={it.name} className="py-2 flex justify-between gap-2 tabular-nums">
                  <span className="text-slate-800 truncate">{it.name}</span>
                  <span className="text-slate-600 shrink-0">
                    {it.qty}× · <strong>{formatMoney(it.revenue, currency)}</strong>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900">
            {isMy ? 'မီးဖိုဌာနအလိုက် ကြာချိန်နှင့် Tips' : 'Prep Time by Station & Staff Tips'}
          </h3>
          {summary.prepByStation.length > 0 && (
            <div className="divide-y divide-slate-100">
              {summary.prepByStation.map((s) => (
                <div key={s.station} className="py-1.5 flex justify-between tabular-nums">
                  <span>{s.label} ({s.count} items)</span>
                  <span className="font-mono font-medium">{s.avgMinutes} min avg</span>
                </div>
              ))}
            </div>
          )}
          {summary.tipsByStaff.length > 0 && (
            <div className="pt-2 border-t border-slate-200 divide-y divide-slate-100">
              {summary.tipsByStaff.map((t) => (
                <div key={t.staffName} className="py-1.5 flex justify-between tabular-nums">
                  <span>{t.staffName} ({t.orders} checks)</span>
                  <span className="font-mono font-semibold text-teal-800">
                    {formatMoney(t.tips, currency)}
                  </span>
                </div>
              ))}
            </div>
          )}
          {summary.prepByStation.length === 0 && summary.tipsByStaff.length === 0 && (
            <p className="text-slate-500">Complete kitchen tickets and tip checks to populate metrics.</p>
          )}
        </div>
      </div>
    </div>
  );
}
