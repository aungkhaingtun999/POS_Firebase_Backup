import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { CheckCircle2, QrCode, Send, Webhook } from 'lucide-react';
import { parseExternalOrderPayload } from '../lib/restaurant';
import { createKitchenOrder } from '../services/restaurantService';
import type {
  LanguageCode,
  Product,
  RestaurantTable,
  StoreSettings,
} from '../types/erp';

interface QrOrderingViewProps {
  store: StoreSettings;
  tables: RestaurantTable[];
  products: Product[];
  lang: LanguageCode;
}

export function QrOrderingView({ store, tables, products, lang }: QrOrderingViewProps) {
  const isMy = lang === 'my';
  const [webhookResult, setWebhookResult] = useState<string>('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const sampleSku = products[0]?.sku ?? 'MENU-SHAN-01';
  const [payloadText, setPayloadText] = useState(() =>
    JSON.stringify(
      {
        source: 'grabfood',
        externalOrderRef: `GF-${Date.now().toString().slice(-5)}`,
        customerName: 'Ko Min',
        customerPhone: '0912345678',
        deliveryAddress: 'No. 42, Pyay Road, Yangon',
        items: [{ sku: sampleSku, qty: 2, note: 'Extra sauce' }],
      },
      null,
      2,
    ),
  );

  const buildTableUrl = (table: RestaurantTable) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/?mode=qr&store=${encodeURIComponent(store.id)}&table=${encodeURIComponent(table.code)}`;
  };

  const handleSimulateWebhook = async () => {
    setError('');
    setWebhookResult('');
    setBusy(true);
    try {
      const parsedJson = JSON.parse(payloadText) as unknown;
      const validated = parseExternalOrderPayload(parsedJson, products);
      if (!validated.valid) {
        setError(validated.error);
        return;
      }

      // Send through Express webhook stub endpoint first
      const resp = await fetch('/api/v1/online-orders/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsedJson),
      });
      if (!resp.ok) {
        setError(`Webhook returned HTTP ${resp.status}`);
        return;
      }

      // Push normalized order directly into KDS queue
      const created = await createKitchenOrder(store.id, {
        orderType: validated.orderType,
        source: validated.source,
        externalOrderRef: validated.externalOrderRef,
        customerName: validated.customerName,
        customerPhone: validated.customerPhone,
        deliveryAddress: validated.deliveryAddress,
        note: validated.note,
        lines: validated.matchedItems.map((m) => ({
          product: m.product,
          qty: m.qty,
          selectedModifiers: m.selectedModifiers,
          note: m.note,
          fireImmediately: true,
        })),
        store,
      });

      setWebhookResult(`Queued ${created.orderNo} (${validated.source}) on KDS.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON payload.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
          <QrCode className="w-5 h-5 text-teal-700" />
          <span>{isMy ? 'QR စားပွဲမှာယူမှုနှင့် အွန်လိုင်းချိတ်ဆက်မှု' : 'QR Table & Online Ordering'}</span>
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          {isMy
            ? 'စားပွဲအလိုက် QR ကုဒ်ထုတ်ယူပြီး GrabFood / FoodPanda webhook များကို စမ်းသပ်ချိတ်ဆက်ပါ။'
            : 'Printable table QR codes and webhook intake hook ready for delivery platforms.'}
        </p>
      </div>

      {/* Printable Table QR Grid */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Table QR Ordering Cards</h2>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            Print Cards
          </button>
        </div>
        {tables.length === 0 ? (
          <p className="text-xs text-slate-500">Add tables first to generate QR cards.</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
            {tables.map((t) => (
              <div
                key={t.id}
                className="p-4 border border-slate-200 rounded-xl text-center space-y-2"
              >
                <div className="inline-block p-2 bg-white border border-slate-100 rounded-lg">
                  <QRCodeSVG value={buildTableUrl(t)} size={112} level="M" />
                </div>
                <div className="text-sm font-semibold text-slate-900">{t.code}</div>
                <div className="text-[11px] text-slate-500">
                  {t.name} · {t.zone}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Delivery Platform Webhook Hook Tester */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
        <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
          <Webhook className="w-4 h-4 text-teal-700" />
          <span>Online / Delivery Webhook Hook (POST /api/v1/online-orders/webhook)</span>
        </div>
        <p className="text-slate-600">
          Test incoming GrabFood, FoodPanda, or QR menu JSON orders directly into your Kitchen Display System.
        </p>
        <textarea
          rows={10}
          value={payloadText}
          onChange={(e) => setPayloadText(e.target.value)}
          className="w-full p-3 bg-slate-950 text-slate-100 rounded-lg font-mono text-[11px] focus:outline-none"
        />
        {error && <div className="p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-lg">{error}</div>}
        {webhookResult && (
          <div className="p-2.5 text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{webhookResult}</span>
          </div>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSimulateWebhook()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{busy ? 'Sending...' : 'Send Test Order to KDS'}</span>
        </button>
      </div>
    </div>
  );
}
