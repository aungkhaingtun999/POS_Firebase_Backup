import { useMemo, useState } from 'react';
import { Plus, Search, Trash2, UtensilsCrossed, X } from 'lucide-react';
import { RiskConfirmButton } from '../components/RiskConfirmButton';
import { useUndoToast } from '../hooks/useUndoToast';
import { formatMoney } from '../lib/format';
import {
  ALLERGEN_LIST,
  computeRecipeCost,
  COURSE_OPTIONS,
  KITCHEN_STATIONS,
} from '../lib/restaurant';
import { saveProduct } from '../services/erpService';
import {
  deleteMenuItem,
  restoreMenuItem,
  updateMenuItemConfig,
} from '../services/restaurantService';
import type {
  Category,
  CourseType,
  Ingredient,
  KitchenStation,
  LanguageCode,
  ModifierGroup,
  Product,
  RecipeIngredientLink,
  StoreSettings,
} from '../types/erp';

interface MenuViewProps {
  store: StoreSettings;
  categories: Category[];
  products: Product[];
  ingredients: Ingredient[];
  defaultWarehouseId: string;
  lang: LanguageCode;
  canEdit: boolean;
}

export function MenuView({
  store,
  categories,
  products,
  ingredients,
  defaultWarehouseId,
  lang,
  canEdit,
}: MenuViewProps) {
  const isMy = lang === 'my';
  const { showUndoToast } = useUndoToast();
  const [search, setSearch] = useState('');
  const [stationFilter, setStationFilter] = useState<'all' | KitchenStation>('all');
  const [editing, setEditing] = useState<Product | null>(null);
  const [creating, setCreating] = useState(false);

  // Editor state
  const [station, setStation] = useState<KitchenStation>('hot');
  const [course, setCourse] = useState<CourseType>('main');
  const [prepTime, setPrepTime] = useState(10);
  const [allergens, setAllergens] = useState<string[]>([]);
  const [modifierGroups, setModifierGroups] = useState<ModifierGroup[]>([]);
  const [recipe, setRecipe] = useState<RecipeIngredientLink[]>([]);
  const [saving, setSaving] = useState(false);

  // Quick-add dish state
  const [newName, setNewName] = useState('');
  const [newNameMm, setNewNameMm] = useState('');
  const [newSku, setNewSku] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newCatId, setNewCatId] = useState(categories[0]?.id ?? '');
  const [newStation, setNewStation] = useState<KitchenStation>('hot');
  const [newCourse, setNewCourse] = useState<CourseType>('main');
  const [error, setError] = useState('');

  const menuItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (stationFilter !== 'all' && (p.station ?? 'hot') !== stationFilter) return false;
      if (q) {
        return (
          p.name.toLowerCase().includes(q) ||
          (p.nameMm ?? '').toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [products, search, stationFilter]);

  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? 'General';

  const openEditor = (product: Product) => {
    setEditing(product);
    setStation(product.station ?? 'hot');
    setCourse(product.course ?? 'main');
    setPrepTime(product.prepTimeMinutes ?? 10);
    setAllergens(product.allergens ?? []);
    setModifierGroups(product.modifierGroups ?? []);
    setRecipe(product.recipe ?? []);
    setError('');
  };

  const isFullReplaceConfig = useMemo(() => {
    if (!editing) return false;
    const hadGroups = (editing.modifierGroups?.length ?? 0) > 0;
    const hadRecipe = (editing.recipe?.length ?? 0) > 0;
    const groupsChanged =
      JSON.stringify(modifierGroups) !== JSON.stringify(editing.modifierGroups ?? []);
    const recipeChanged =
      JSON.stringify(recipe) !== JSON.stringify(editing.recipe ?? []);
    return (hadGroups && groupsChanged) || (hadRecipe && recipeChanged);
  }, [editing, modifierGroups, recipe]);

  const handleSaveConfig = async () => {
    if (!editing) return;
    const targetId = editing.id;
    const targetName = editing.name;
    const prevSnapshot = {
      station: editing.station ?? 'hot',
      course: editing.course ?? 'main',
      allergens: [...(editing.allergens ?? [])],
      prepTimeMinutes: editing.prepTimeMinutes ?? 10,
      modifierGroups: (editing.modifierGroups ?? []).map((g) => ({
        ...g,
        options: g.options.map((o) => ({ ...o })),
      })),
      recipe: (editing.recipe ?? []).map((r) => ({ ...r })),
    };
    const wasFullReplace = isFullReplaceConfig;
    setSaving(true);
    setError('');
    try {
      await updateMenuItemConfig(store.id, targetId, {
        itemType: 'menu',
        station,
        course,
        allergens,
        prepTimeMinutes: prepTime,
        modifierGroups,
        recipe,
        ingredientsForCost: ingredients,
      });
      setEditing(null);
      if (wasFullReplace) {
        showUndoToast({
          message: isMy
            ? `${targetName} ၏ ပြင်ဆင်မှုကို အစားထိုးသိမ်းဆည်းလိုက်ပါပြီ။`
            : `Configuration replaced on ${targetName}.`,
          undoLabel: isMy ? 'ပြန်ယူမည်' : 'Undo',
          onUndo: () =>
            updateMenuItemConfig(store.id, targetId, {
              itemType: 'menu',
              station: prevSnapshot.station,
              course: prevSnapshot.course,
              allergens: prevSnapshot.allergens,
              prepTimeMinutes: prevSnapshot.prepTimeMinutes,
              modifierGroups: prevSnapshot.modifierGroups,
              recipe: prevSnapshot.recipe,
              ingredientsForCost: ingredients,
            }),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save menu item.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateDish = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const catId = newCatId || categories[0]?.id;
    if (!catId) {
      setError('Please create a category first or load sample data.');
      return;
    }
    setSaving(true);
    try {
      const price = Math.max(0, Number(newPrice) || 0);
      const id = await saveProduct(store.id, {
        sku: newSku.trim().toUpperCase() || `MENU-${Date.now().toString().slice(-5)}`,
        name: newName.trim(),
        nameMm: newNameMm.trim() || undefined,
        categoryId: catId,
        unit: 'plate',
        retailPrice: price,
        wholesalePrice: price,
        lastCost: 0,
        initialStock: 0,
        minStock: 0,
        isActive: true,
        warehouseId: defaultWarehouseId,
      });
      await updateMenuItemConfig(store.id, id, {
        itemType: 'menu',
        station: newStation,
        course: newCourse,
        prepTimeMinutes: 10,
      });
      setCreating(false);
      setNewName('');
      setNewNameMm('');
      setNewSku('');
      setNewPrice('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create dish.');
    } finally {
      setSaving(false);
    }
  };

  const addModifierGroup = () => {
    setModifierGroups((prev) => [
      ...prev,
      {
        id: `grp_${Date.now().toString(36)}`,
        name: 'New Option Group',
        required: false,
        multiSelect: false,
        options: [{ id: `opt_${Date.now().toString(36)}`, name: 'Standard', priceDelta: 0 }],
      },
    ]);
  };

  const addRecipeRow = () => {
    if (ingredients.length === 0) return;
    const ing = ingredients[0];
    setRecipe((prev) => [
      ...prev,
      { ingredientId: ing.id, ingredientName: ing.name, unit: ing.unit, qtyPerUnit: 50 },
    ]);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
            <UtensilsCrossed className="w-5 h-5 text-teal-700" />
            <span>{isMy ? 'မီနူးနှင့် အပိုထည့်စရာများ' : 'Menu & Modifiers'}</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {isMy
              ? 'ဟင်းပွဲအမျိုးအစား၊ မီးဖိုဌာန၊ Course၊ အရသာပြင်ဆင်မှုနှင့် Recipe ချိတ်ဆက်ရန်။'
              : 'Configure dishes, kitchen stations, courses, allergens, modifiers, and recipes.'}
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              setNewCatId(categories[0]?.id ?? '');
              setCreating(true);
              setError('');
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{isMy ? 'ဟင်းပွဲအသစ်' : 'New Menu Item'}</span>
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isMy ? 'ဟင်းပွဲအမည် သို့မဟုတ် SKU ရှာရန်...' : 'Search menu items or SKU...'}
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
          />
        </div>
        <select
          value={stationFilter}
          onChange={(e) => setStationFilter(e.target.value as 'all' | KitchenStation)}
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
        >
          <option value="all">{isMy ? 'မီးဖိုဌာန အားလုံး' : 'All Stations'}</option>
          {KITCHEN_STATIONS.map((s) => (
            <option key={s.id} value={s.id}>
              {isMy ? s.labelMm : s.label}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-3 font-medium">{isMy ? 'ဟင်းပွဲ' : 'Item'}</th>
              <th className="px-4 py-3 font-medium">{isMy ? 'ဌာန / Course' : 'Station / Course'}</th>
              <th className="px-4 py-3 font-medium">{isMy ? 'Modifier' : 'Modifiers'}</th>
              <th className="px-4 py-3 font-medium text-right">{isMy ? 'ရောင်းဈေး' : 'Price'}</th>
              <th className="px-4 py-3 font-medium text-right">{isMy ? 'Recipe အရင်း' : 'Food Cost'}</th>
              <th className="px-4 py-3 font-medium text-right">{isMy ? 'လုပ်ဆောင်ချက်' : 'Action'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {menuItems.map((item) => {
              const cost = computeRecipeCost(item, ingredients);
              const costPct = item.retailPrice > 0 ? Math.round((cost / item.retailPrice) * 100) : 0;
              return (
                <tr key={item.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">
                      {isMy && item.nameMm ? item.nameMm : item.name}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {item.sku} · {catName(item.categoryId)}
                      {item.allergens && item.allergens.length > 0
                        ? ` · ${item.allergens.join(', ')}`
                        : ''}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-700 capitalize">
                    {item.station ?? 'hot'} · {item.course ?? 'main'} · {item.prepTimeMinutes ?? 10}m
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {item.modifierGroups && item.modifierGroups.length > 0
                      ? item.modifierGroups.map((g) => g.name).join(', ')
                      : '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-medium text-slate-900">
                    {formatMoney(item.retailPrice, store.currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-slate-600">
                    {formatMoney(cost, store.currency)} ({costPct}%)
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => openEditor(item)}
                        className="text-teal-700 hover:text-teal-900 font-medium cursor-pointer"
                      >
                        {canEdit ? (isMy ? 'ပြင်ဆင်' : 'Configure') : (isMy ? 'ကြည့်မည်' : 'View')}
                      </button>
                      {canEdit && (
                        <RiskConfirmButton
                          variant="danger"
                          confirmTitle={
                            isMy
                              ? `ဟင်းပွဲ "${item.nameMm || item.name}" ကို ဖျက်မည်လား?`
                              : `Delete "${item.name}"?`
                          }
                          confirmMessage={
                            isMy
                              ? `SKU ${item.sku} ပါ မီနူးဟင်းပွဲနှင့် Modifier/Recipe ဆက်သွယ်မှုများကို ဖျက်ပါမည်။ ဤလုပ်ဆောင်ချက်ကို ပြန်ပြင်၍မရပါ။`
                              : `Menu item ${item.sku} and its modifier/recipe settings will be deleted. This cannot be undone.`
                          }
                          confirmLabel={isMy ? 'ဖျက်မည်' : 'Delete Item'}
                          cancelLabel={isMy ? 'မလုပ်ပါ' : 'Cancel'}
                          undoable
                          undoMessage={
                            isMy ? `"${item.nameMm || item.name}" ကို ဖျက်လိုက်ပါပြီ။` : `Deleted "${item.name}".`
                          }
                          undoLabel={isMy ? 'ပြန်ယူမည်' : 'Undo'}
                          onAction={() => deleteMenuItem(store.id, item.id)}
                          onUndo={() => restoreMenuItem(store.id, item)}
                          title={isMy ? 'ဟင်းပွဲဖျက်ရန်' : 'Delete menu item'}
                          ariaLabel={`Delete ${item.name}`}
                          className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </RiskConfirmButton>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {menuItems.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                  {isMy ? 'မီနူးဟင်းပွဲ မရှိသေးပါ။' : 'No menu items found.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Configure Menu Item Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-xl my-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h2 className="text-base font-semibold text-slate-900">{editing.name}</h2>
                <p className="text-xs text-slate-500">{editing.sku}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-2 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 max-h-[72vh] overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Station</label>
                  <select
                    value={station}
                    onChange={(e) => setStation(e.target.value as KitchenStation)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    {KITCHEN_STATIONS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Course</label>
                  <select
                    value={course}
                    onChange={(e) => setCourse(e.target.value as CourseType)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    {COURSE_OPTIONS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Prep Time (min)</label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={prepTime}
                    onChange={(e) => setPrepTime(Number(e.target.value) || 10)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              {/* Allergens */}
              <div className="space-y-2">
                <div className="font-medium text-slate-700">Allergens & Dietary Flags</div>
                <div className="flex flex-wrap gap-2">
                  {ALLERGEN_LIST.map((a) => {
                    const active = allergens.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() =>
                          setAllergens((prev) =>
                            active ? prev.filter((x) => x !== a.id) : [...prev, a.id],
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                          active
                            ? 'bg-amber-600 border-amber-600 text-white'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        {isMy ? a.labelMm : a.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Modifier Groups */}
              <div className="space-y-2.5 border-t border-slate-200 pt-4">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-slate-900">Modifier Groups</div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={addModifierGroup}
                      className="text-teal-700 font-medium hover:underline cursor-pointer"
                    >
                      + Add Group
                    </button>
                  )}
                </div>
                {modifierGroups.map((grp, gIdx) => (
                  <div key={grp.id} className="p-3 border border-slate-200 rounded-lg space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={grp.name}
                        onChange={(e) =>
                          setModifierGroups((prev) =>
                            prev.map((g, i) => (i === gIdx ? { ...g, name: e.target.value } : g)),
                          )
                        }
                        className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded"
                        placeholder="Group name (e.g. Spice Level)"
                      />
                      <label className="flex items-center gap-1 text-[11px]">
                        <input
                          type="checkbox"
                          checked={grp.required}
                          onChange={(e) =>
                            setModifierGroups((prev) =>
                              prev.map((g, i) =>
                                i === gIdx ? { ...g, required: e.target.checked } : g,
                              ),
                            )
                          }
                        />
                        Req
                      </label>
                      <label className="flex items-center gap-1 text-[11px]">
                        <input
                          type="checkbox"
                          checked={grp.multiSelect}
                          onChange={(e) =>
                            setModifierGroups((prev) =>
                              prev.map((g, i) =>
                                i === gIdx ? { ...g, multiSelect: e.target.checked } : g,
                              ),
                            )
                          }
                        />
                        Multi
                      </label>
                      <RiskConfirmButton
                        variant="warning"
                        confirmTitle="Remove modifier group?"
                        confirmMessage={`Remove "${grp.name || 'Unnamed group'}" and its ${grp.options.length} option(s) from this draft?`}
                        confirmLabel="Remove Group"
                        undoable
                        undoMessage={`Removed modifier group "${grp.name || 'Unnamed group'}".`}
                        onAction={() =>
                          setModifierGroups((prev) => prev.filter((_, i) => i !== gIdx))
                        }
                        onUndo={() =>
                          setModifierGroups((prev) => {
                            const next = [...prev];
                            next.splice(Math.min(gIdx, next.length), 0, grp);
                            return next;
                          })
                        }
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </RiskConfirmButton>
                    </div>
                    {grp.options.map((opt, oIdx) => (
                      <div key={opt.id} className="flex items-center gap-2 pl-2">
                        <input
                          type="text"
                          value={opt.name}
                          onChange={(e) =>
                            setModifierGroups((prev) =>
                              prev.map((g, i) =>
                                i === gIdx
                                  ? {
                                      ...g,
                                      options: g.options.map((o, oi) =>
                                        oi === oIdx ? { ...o, name: e.target.value } : o,
                                      ),
                                    }
                                  : g,
                              ),
                            )
                          }
                          className="flex-1 px-2 py-1 bg-white border border-slate-200 rounded"
                          placeholder="Option name"
                        />
                        <input
                          type="number"
                          value={opt.priceDelta}
                          onChange={(e) =>
                            setModifierGroups((prev) =>
                              prev.map((g, i) =>
                                i === gIdx
                                  ? {
                                      ...g,
                                      options: g.options.map((o, oi) =>
                                        oi === oIdx
                                          ? { ...o, priceDelta: Number(e.target.value) || 0 }
                                          : o,
                                      ),
                                    }
                                  : g,
                              ),
                            )
                          }
                          className="w-24 px-2 py-1 bg-white border border-slate-200 rounded font-mono text-right"
                          placeholder="+Price"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setModifierGroups((prev) =>
                              prev.map((g, i) =>
                                i === gIdx
                                  ? { ...g, options: g.options.filter((_, oi) => oi !== oIdx) }
                                  : g,
                              ),
                            )
                          }
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setModifierGroups((prev) =>
                          prev.map((g, i) =>
                            i === gIdx
                              ? {
                                  ...g,
                                  options: [
                                    ...g.options,
                                    {
                                      id: `opt_${Date.now().toString(36)}`,
                                      name: '',
                                      priceDelta: 0,
                                    },
                                  ],
                                }
                              : g,
                          ),
                        )
                      }
                      className="text-[11px] text-teal-700 pl-2 hover:underline cursor-pointer"
                    >
                      + Add Option
                    </button>
                  </div>
                ))}
              </div>

              {/* Recipe Links */}
              <div className="space-y-2 border-t border-slate-200 pt-4">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-slate-900">Recipe Ingredients (Auto-Deduct)</div>
                  {canEdit && ingredients.length > 0 && (
                    <button
                      type="button"
                      onClick={addRecipeRow}
                      className="text-teal-700 font-medium hover:underline cursor-pointer"
                    >
                      + Add Ingredient
                    </button>
                  )}
                </div>
                {ingredients.length === 0 && (
                  <p className="text-[11px] text-slate-500">
                    Add ingredients in Recipes & Ingredients to link them to dishes.
                  </p>
                )}
                {recipe.map((row, idx) => (
                  <div key={`${row.ingredientId}_${idx}`} className="flex items-center gap-2">
                    <select
                      value={row.ingredientId}
                      onChange={(e) => {
                        const ing = ingredients.find((i) => i.id === e.target.value);
                        if (!ing) return;
                        setRecipe((prev) =>
                          prev.map((r, ri) =>
                            ri === idx
                              ? {
                                  ...r,
                                  ingredientId: ing.id,
                                  ingredientName: ing.name,
                                  unit: ing.unit,
                                }
                              : r,
                          ),
                        );
                      }}
                      className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded"
                    >
                      {ingredients.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} ({i.unit})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0.1}
                      step="0.1"
                      value={row.qtyPerUnit}
                      onChange={(e) =>
                        setRecipe((prev) =>
                          prev.map((r, ri) =>
                            ri === idx
                              ? { ...r, qtyPerUnit: Math.max(0, Number(e.target.value) || 0) }
                              : r,
                          ),
                        )
                      }
                      className="w-24 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded font-mono text-right"
                    />
                    <span className="w-8 text-slate-500">{row.unit}</span>
                    <RiskConfirmButton
                      variant="warning"
                      confirmTitle="Remove recipe ingredient?"
                      confirmMessage={`Remove ${row.qtyPerUnit}${row.unit} ${row.ingredientName} from this dish's recipe draft?`}
                      confirmLabel="Remove Line"
                      undoable
                      undoMessage={`Removed ${row.ingredientName} from recipe.`}
                      onAction={() => setRecipe((prev) => prev.filter((_, ri) => ri !== idx))}
                      onUndo={() =>
                        setRecipe((prev) => {
                          const next = [...prev];
                          next.splice(Math.min(idx, next.length), 0, row);
                          return next;
                        })
                      }
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </RiskConfirmButton>
                  </div>
                ))}
              </div>

              {error && (
                <div className="p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {error}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
              >
                Close
              </button>
              {canEdit && (
                <RiskConfirmButton
                  variant="warning"
                  shouldConfirm={() => isFullReplaceConfig}
                  confirmTitle={
                    isMy ? 'ပြင်ဆင်မှုအားလုံး အစားထိုးသိမ်းမည်လား?' : 'Replace Existing Configuration?'
                  }
                  confirmMessage={
                    isMy
                      ? `"${editing.name}" ၏ ယခင် Modifier Group သို့မဟုတ် Recipe စာရင်းကို အသစ်ဖြင့် အပြည့်အစုံ အစားထိုးပါမည်။ ဖြုတ်လိုက်သော အရာများ ပျက်သွားပါမည်။`
                      : `Saving will perform a full replace of existing modifier groups and/or recipe lines on "${editing.name}". Removed entries will be overwritten.`
                  }
                  confirmLabel={isMy ? 'အစားထိုး သိမ်းမည်' : 'Replace & Save'}
                  cancelLabel={isMy ? 'မလုပ်ပါ' : 'Cancel'}
                  disabled={saving}
                  busy={saving}
                  onAction={handleSaveConfig}
                  className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Configuration'}
                </RiskConfirmButton>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Quick Create Dish Modal */}
      {creating && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateDish}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">New Menu Item</h2>
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Dish Name *</label>
              <input
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Burmese Name</label>
              <input
                value={newNameMm}
                onChange={(e) => setNewNameMm(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">SKU</label>
                <input
                  value={newSku}
                  onChange={(e) => setNewSku(e.target.value)}
                  placeholder="AUTO"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Price *</label>
                <input
                  required
                  type="number"
                  min={0}
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Station</label>
                <select
                  value={newStation}
                  onChange={(e) => setNewStation(e.target.value as KitchenStation)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                >
                  {KITCHEN_STATIONS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Course</label>
                <select
                  value={newCourse}
                  onChange={(e) => setNewCourse(e.target.value as CourseType)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                >
                  {COURSE_OPTIONS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {error && <div className="text-red-700">{error}</div>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="px-3 py-2 border border-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
              >
                {saving ? 'Creating...' : 'Create Dish'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
