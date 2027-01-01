import { useState } from 'react';
import { CheckCircle2, Layers, Store, UtensilsCrossed } from 'lucide-react';
import {
  DEFAULT_FEATURES_BY_MODE,
  FEATURE_FLAG_LIST,
  resolveBusinessType,
  resolveStoreFeatures,
} from '../../lib/businessMode';
import { useReadOnly } from '../../lib/readOnly';
import { updateStoreSettings } from '../../services/erpService';
import { seedRestaurantSampleData } from '../../services/restaurantService';
import type {
  BusinessType,
  LanguageCode,
  StoreFeatureFlags,
  StoreSettings,
} from '../../types/erp';

interface BusinessModeCardProps {
  store: StoreSettings;
  lang?: LanguageCode;
  onSaved: (updates: Partial<StoreSettings>) => void;
}

export function BusinessModeCard({ store, lang = 'en', onSaved }: BusinessModeCardProps) {
  const isMy = lang === 'my';
  const readOnly = useReadOnly();
  const [businessType, setBusinessType] = useState<BusinessType>(() => resolveBusinessType(store));
  const [features, setFeatures] = useState<StoreFeatureFlags>(() => resolveStoreFeatures(store));
  const [serviceChargePct, setServiceChargePct] = useState(store.serviceChargePct ?? 0);
  const [tipPresetsText, setTipPresetsText] = useState(
    (store.defaultTipPresets?.length ? store.defaultTipPresets : [0, 5, 10, 15]).join(', '),
  );
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const switchMode = (next: BusinessType) => {
    setBusinessType(next);
    setFeatures({ ...DEFAULT_FEATURES_BY_MODE[next] });
    setMessage('');
  };

  const toggleFlag = (key: keyof StoreFeatureFlags) => {
    setFeatures((prev) => ({ ...prev, [key]: !prev[key] }));
    setMessage('');
  };

  const handleSave = async () => {
    if (readOnly) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const parsedTips = tipPresetsText
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n >= 0 && n <= 50)
        .slice(0, 6);
      const updates: Partial<StoreSettings> = {
        businessType,
        enabledFeatures: features,
        serviceChargePct: Math.max(0, Math.min(30, Number(serviceChargePct) || 0)),
        defaultTipPresets: parsedTips.length > 0 ? parsedTips : [0, 5, 10, 15],
      };
      await updateStoreSettings(store.id, updates);
      onSaved(updates);
      setMessage(
        isMy
          ? 'လုပ်ငန်းအမျိုးအစားနှင့် Feature Flag များ သိမ်းဆည်းပြီးပါပြီ။'
          : 'Business mode and feature flags saved.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save mode settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSeedRestaurant = async () => {
    if (readOnly) return;
    setSeeding(true);
    setError('');
    setMessage('');
    try {
      const res = await seedRestaurantSampleData(store.id);
      setMessage(
        `Added ${res.tablesCreated} tables, ${res.ingredientsCreated} ingredients, ${res.menuItemsCreated} menu dishes.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not seed restaurant sample data.');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5 text-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Layers className="w-4 h-4 text-teal-700" />
            <span>{isMy ? 'လုပ်ငန်းအမျိုးအစားနှင့် Feature Flags' : 'Business Mode & Feature Flags'}</span>
          </h2>
          <p className="text-slate-500 mt-0.5">
            {isMy
              ? 'လက်လီဆိုင် သို့မဟုတ် စားသောက်ဆိုင် mode ကို ရွေးချယ်ပြီး လိုအပ်သည့် module များကိုသာ ဖွင့်ထားပါ။'
              : 'Run Retail, Restaurant, or Hybrid POS from one codebase by toggling modules.'}
          </p>
        </div>
      </div>

      {/* Mode Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          disabled={readOnly}
          onClick={() => switchMode('retail')}
          className={`p-4 text-left rounded-xl border-2 transition-colors cursor-pointer ${
            businessType === 'retail'
              ? 'border-teal-700 bg-teal-50/50'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
            <Store className="w-4 h-4 text-teal-700" />
            <span>{isMy ? 'လက်လီဆိုင် (Retail)' : 'Retail Store'}</span>
          </div>
          <p className="text-[11px] text-slate-600 mt-1">
            SKU, barcode scan, variants (size/color), FIFO lots, wholesale pricing & fast checkout.
          </p>
        </button>

        <button
          type="button"
          disabled={readOnly}
          onClick={() => switchMode('restaurant')}
          className={`p-4 text-left rounded-xl border-2 transition-colors cursor-pointer ${
            businessType === 'restaurant'
              ? 'border-teal-700 bg-teal-50/50'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
            <UtensilsCrossed className="w-4 h-4 text-teal-700" />
            <span>{isMy ? 'စားသောက်ဆိုင် (Restaurant)' : 'Restaurant / Cafe'}</span>
          </div>
          <p className="text-[11px] text-slate-600 mt-1">
            Tables & floor plan, KDS, modifiers, course firing, split bill/tips, recipes & QR ordering.
          </p>
        </button>
      </div>

      {/* Individual Feature Toggles */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {FEATURE_FLAG_LIST.map((flag) => {
          const on = features[flag.key];
          return (
            <label
              key={flag.key}
              className="flex items-start justify-between gap-3 p-3 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50/70"
            >
              <div className="min-w-0">
                <div className="font-medium text-slate-900">
                  {isMy ? flag.labelMm : flag.label}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {isMy ? flag.descriptionMm : flag.description}
                </div>
              </div>
              <input
                type="checkbox"
                checked={on}
                disabled={readOnly}
                onChange={() => toggleFlag(flag.key)}
                className="mt-0.5 h-4 w-4 accent-teal-700 shrink-0"
              />
            </label>
          );
        })}
      </div>

      {/* Restaurant Billing Defaults */}
      {(businessType === 'restaurant' || features.splitBillAndTips) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200">
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Default Service Charge (%)
            </label>
            <input
              type="number"
              min={0}
              max={30}
              step="0.5"
              value={serviceChargePct}
              disabled={readOnly}
              onChange={(e) => setServiceChargePct(Number(e.target.value) || 0)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Tip Preset Percentages (comma-separated)
            </label>
            <input
              type="text"
              value={tipPresetsText}
              disabled={readOnly}
              onChange={(e) => setTipPresetsText(e.target.value)}
              placeholder="0, 5, 10, 15"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono"
            />
          </div>
        </div>
      )}

      {error && <div className="p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-lg">{error}</div>}
      {message && (
        <div className="p-2.5 text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <button
          type="button"
          disabled={readOnly || seeding}
          onClick={() => void handleSeedRestaurant()}
          className="px-3.5 py-2 border border-slate-200 hover:bg-slate-50 rounded-lg font-medium text-slate-700 cursor-pointer disabled:opacity-50"
        >
          {seeding ? 'Loading Sample...' : 'Load Restaurant Sample Data'}
        </button>
        <button
          type="button"
          disabled={readOnly || saving}
          onClick={() => void handleSave()}
          className="px-4 py-2 text-white bg-teal-700 hover:bg-teal-800 rounded-lg font-medium cursor-pointer disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Mode & Flags'}
        </button>
      </div>
    </div>
  );
}
