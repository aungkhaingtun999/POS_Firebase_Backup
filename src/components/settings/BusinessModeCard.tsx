import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Layers,
  Lock,
  Package,
  Store,
  UtensilsCrossed,
} from 'lucide-react';
import {
  BUSINESS_MODE_META,
  BUSINESS_MODE_ORDER,
  DEFAULT_FEATURES_BY_MODE,
  FEATURE_FLAG_LIST,
  buildEnabledFeaturesPayload,
  isModeLockedByPlatformOwner,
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
  TenantLicense,
} from '../../types/erp';

interface BusinessModeCardProps {
  store: StoreSettings;
  license?: TenantLicense | null;
  isStoreOwner?: boolean;
  lang?: LanguageCode;
  onSaved: (updates: Partial<StoreSettings>) => void;
}

const MODE_ICONS: Record<BusinessType, typeof Store> = {
  retail: Store,
  restaurant: UtensilsCrossed,
  hybrid: Layers,
  wholesale: Package,
};

export function BusinessModeCard({
  store,
  license = null,
  isStoreOwner = false,
  lang = 'en',
  onSaved,
}: BusinessModeCardProps) {
  const isMy = lang === 'my';
  const readOnly = useReadOnly();
  const lockedByPlatformOwner = isModeLockedByPlatformOwner(license);
  const canEditMode = Boolean(isStoreOwner && !readOnly && !lockedByPlatformOwner);
  const canEditBillingDefaults = Boolean(!readOnly && isStoreOwner);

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

  useEffect(() => {
    setBusinessType(resolveBusinessType(store));
    setFeatures(resolveStoreFeatures(store));
  }, [store.businessType, store.enabledFeatures]);

  const switchMode = (next: BusinessType) => {
    if (!canEditMode) return;
    setBusinessType(next);
    setFeatures({ ...DEFAULT_FEATURES_BY_MODE[next] });
    setMessage('');
  };

  const toggleFlag = (key: keyof StoreFeatureFlags) => {
    if (!canEditMode) return;
    setFeatures((prev) => {
      const nextVal = !prev[key];
      const next: StoreFeatureFlags = { ...prev, [key]: nextVal };
      if (key === 'kitchenDisplay') next.kds = nextVal;
      if (key === 'modifiers') next.menuModifiers = nextVal;
      if (key === 'tips' || key === 'splitBill') {
        next.splitBillAndTips = Boolean(next.tips || next.splitBill);
      }
      return next;
    });
    setMessage('');
  };

  const handleSave = async () => {
    if (!canEditBillingDefaults) return;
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
        serviceChargePct: Math.max(0, Math.min(30, Number(serviceChargePct) || 0)),
        defaultTipPresets: parsedTips.length > 0 ? parsedTips : [0, 5, 10, 15],
      };
      if (canEditMode) {
        updates.businessType = businessType;
        updates.enabledFeatures = buildEnabledFeaturesPayload(businessType, features);
      }
      await updateStoreSettings(store.id, updates);
      onSaved(updates);
      setMessage(
        isMy
          ? 'ဆိုင်ဆက်တင်များ သိမ်းဆည်းပြီးပါပြီ။'
          : canEditMode
            ? 'Business mode and feature flags saved.'
            : 'Service charge and tip defaults saved.',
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

  const modeMeta = BUSINESS_MODE_META[businessType];
  const restaurantActive = features.restaurant || businessType === 'restaurant' || businessType === 'hybrid';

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
              ? 'လက်လီ၊ စားသောက်ဆိုင်၊ Hybrid သို့မဟုတ် လက်ကား mode ကို ပိုင်ရှင်မှသာ ပြောင်းလဲနိုင်ပါသည်။'
              : 'Owner-controlled mode deciding which POS modes, sidebar menus, and Firestore rules are active.'}
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md border whitespace-nowrap ${modeMeta.badgeClass}`}
        >
          {!canEditMode && <Lock className="w-3 h-3 shrink-0" />}
          <span>Current Mode: {modeMeta.label}</span>
        </span>
      </div>

      {!canEditMode && (
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-700 flex items-start gap-2">
          <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <span>
            {lockedByPlatformOwner
              ? isMy
                ? 'ဤဆိုင်၏ Business Mode ကို App Owner (Rental Tenants) မှ သတ်မှတ်ထိန်းချုပ်ထားပါသည်။ ပြောင်းလဲလိုပါက App Owner ကို ဆက်သွယ်ပါ။'
                : 'This store’s Business Mode is locked and controlled by the App Owner from Rental Tenants. Staff and cashiers cannot change it.'
              : isMy
                ? 'Business Mode ကို ဆိုင်ပိုင်ရှင် (Owner) သာ ပြောင်းလဲခွင့်ရှိပါသည်။'
                : 'Only the Store Owner or App Owner can change Business Mode and enabled feature flags.'}
          </span>
        </div>
      )}

      {/* Mode Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {BUSINESS_MODE_ORDER.map((modeId) => {
          const meta = BUSINESS_MODE_META[modeId];
          const Icon = MODE_ICONS[modeId];
          const active = businessType === modeId;
          return (
            <button
              key={modeId}
              type="button"
              disabled={!canEditMode}
              onClick={() => switchMode(modeId)}
              className={`p-3.5 text-left rounded-xl border-2 transition-colors ${
                canEditMode ? 'cursor-pointer' : 'cursor-not-allowed opacity-80'
              } ${
                active
                  ? 'border-teal-700 bg-teal-50/60'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold text-slate-900 text-xs">
                <Icon className="w-4 h-4 text-teal-700 shrink-0" />
                <span>{isMy ? meta.labelMm : meta.label}</span>
              </div>
              <p className="text-[11px] text-slate-600 mt-1 leading-snug">
                {isMy ? meta.descriptionMm : meta.description}
              </p>
            </button>
          );
        })}
      </div>

      {/* Individual Feature Toggles */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {FEATURE_FLAG_LIST.map((flag) => {
          const on = Boolean(features[flag.key]);
          return (
            <label
              key={flag.key}
              className={`flex items-start justify-between gap-3 p-3 border border-slate-200 rounded-lg ${
                canEditMode ? 'cursor-pointer hover:bg-slate-50/70' : 'cursor-not-allowed opacity-75 bg-slate-50/40'
              }`}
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
                disabled={!canEditMode}
                onChange={() => toggleFlag(flag.key)}
                className="mt-0.5 h-4 w-4 accent-teal-700 shrink-0"
              />
            </label>
          );
        })}
      </div>

      {/* Restaurant Billing Defaults */}
      {(restaurantActive || features.tips || features.splitBill) && (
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
              disabled={!canEditBillingDefaults}
              onChange={(e) => setServiceChargePct(Number(e.target.value) || 0)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Tip Preset Percentages (comma-separated)
            </label>
            <input
              type="text"
              value={tipPresetsText}
              disabled={!canEditBillingDefaults}
              onChange={(e) => setTipPresetsText(e.target.value)}
              placeholder="0, 5, 10, 15"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono disabled:opacity-60"
            />
          </div>
        </div>
      )}

      {error && (
        <div className="p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-lg">{error}</div>
      )}
      {message && (
        <div className="p-2.5 text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        {restaurantActive ? (
          <button
            type="button"
            disabled={readOnly || seeding}
            onClick={() => void handleSeedRestaurant()}
            className="px-3.5 py-2 border border-slate-200 hover:bg-slate-50 rounded-lg font-medium text-slate-700 cursor-pointer disabled:opacity-50"
          >
            {seeding ? 'Loading Sample...' : 'Load Restaurant Sample Data'}
          </button>
        ) : (
          <span />
        )}
        {canEditBillingDefaults && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-2 text-white bg-teal-700 hover:bg-teal-800 rounded-lg font-medium cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Saving...' : canEditMode ? 'Save Mode & Flags' : 'Save Tip & Service Charge'}
          </button>
        )}
      </div>
    </div>
  );
}
