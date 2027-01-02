import { useMemo, useState } from 'react';
import { AlertTriangle, FlaskConical, Minus, Plus, Search, Trash2, X } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { RiskConfirmButton } from '../components/RiskConfirmButton';
import { useUndoToast } from '../hooks/useUndoToast';
import { formatMoney } from '../lib/format';
import { computeRecipeCost } from '../lib/restaurant';
import {
  adjustIngredientStock,
  deleteIngredient,
  restoreIngredient,
  saveIngredient,
  updateMenuItemConfig,
} from '../services/restaurantService';
import type { Ingredient, LanguageCode, Product, StoreSettings } from '../types/erp';

interface RecipesViewProps {
  store: StoreSettings;
  ingredients: Ingredient[];
  products: Product[];
  lang: LanguageCode;
  canEdit: boolean;
}

export function RecipesView({ store, ingredients, products, lang, canEdit }: RecipesViewProps) {
  const isMy = lang === 'my';
  const { showUndoToast } = useUndoToast();
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Ingredient | null>(null);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [nameMm, setNameMm] = useState('');
  const [unit, setUnit] = useState('g');
  const [stock, setStock] = useState('0');
  const [minStock, setMinStock] = useState('0');
  const [unitCost, setUnitCost] = useState('0');
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ingredients.filter(
      (i) =>
        !q ||
        i.name.toLowerCase().includes(q) ||
        i.sku.toLowerCase().includes(q) ||
        (i.nameMm ?? '').toLowerCase().includes(q),
    );
  }, [ingredients, search]);

  const lowStockCount = useMemo(
    () => ingredients.filter((i) => i.stock <= i.minStock).length,
    [ingredients],
  );

  const dishesWithRecipes = useMemo(
    () => products.filter((p) => p.recipe && p.recipe.length > 0),
    [products],
  );

  const openModal = (ing?: Ingredient) => {
    if (ing) {
      setEditing(ing);
      setSku(ing.sku);
      setName(ing.name);
      setNameMm(ing.nameMm ?? '');
      setUnit(ing.unit);
      setStock(String(ing.stock));
      setMinStock(String(ing.minStock));
      setUnitCost(String(ing.unitCost));
      setCategory(ing.category ?? '');
    } else {
      setEditing(null);
      setSku(`ING-${Date.now().toString().slice(-4)}`);
      setName('');
      setNameMm('');
      setUnit('g');
      setStock('0');
      setMinStock('500');
      setUnitCost('0');
      setCategory('');
    }
    setModalOpen(true);
  };

  const commitIngredientSave = async () => {
    const prevSnapshot = editing ? { ...editing } : null;
    setBusy(true);
    try {
      await saveIngredient(store.id, {
        id: editing?.id,
        sku,
        name,
        nameMm: nameMm || undefined,
        unit,
        stock: Number(stock) || 0,
        minStock: Number(minStock) || 0,
        unitCost: Number(unitCost) || 0,
        category: category || undefined,
      });
      setConfirmSaveOpen(false);
      setModalOpen(false);
      if (prevSnapshot) {
        showUndoToast({
          message: `Updated ingredient "${name}".`,
          undoLabel: isMy ? 'ပြန်ယူမည်' : 'Undo',
          onUndo: async () => {
            await saveIngredient(store.id, {
              id: prevSnapshot.id,
              sku: prevSnapshot.sku,
              name: prevSnapshot.name,
              nameMm: prevSnapshot.nameMm,
              unit: prevSnapshot.unit,
              stock: prevSnapshot.stock,
              minStock: prevSnapshot.minStock,
              unitCost: prevSnapshot.unitCost,
              category: prevSnapshot.category,
              supplierName: prevSnapshot.supplierName,
              isActive: prevSnapshot.isActive,
            });
          },
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editing) {
      setConfirmSaveOpen(true);
      return;
    }
    await commitIngredientSave();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
            <FlaskConical className="w-5 h-5 text-teal-700" />
            <span>{isMy ? 'ဟင်းချက်ပစ္စည်းနှင့် Recipe စာရင်း' : 'Recipes & Ingredients'}</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {ingredients.length} {isMy ? 'မျိုး' : 'ingredients'} · {lowStockCount}{' '}
            {isMy ? 'လက်ကျန်နည်းသတိပေးချက်' : 'low-stock alerts'} · {dishesWithRecipes.length}{' '}
            {isMy ? 'Recipe ချိတ်ဆက်ပြီးဟင်းပွဲ' : 'dishes with auto-deduct recipes'}
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => openModal()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{isMy ? 'ပါဝင်ပစ္စည်းအသစ်' : 'Add Ingredient'}</span>
          </button>
        )}
      </div>

      {lowStockCount > 0 && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center gap-2.5 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            {lowStockCount} ingredient(s) are at or below minimum stock level and need restocking.
          </span>
        </div>
      )}

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search ingredients..."
          className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
        />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-3 font-medium">Ingredient</th>
              <th className="px-4 py-3 font-medium text-right">Stock Qty</th>
              <th className="px-4 py-3 font-medium text-right">Min Stock</th>
              <th className="px-4 py-3 font-medium text-right">Unit Cost</th>
              <th className="px-4 py-3 font-medium text-right">Quick Adjust</th>
              {canEdit && <th className="px-4 py-3 font-medium text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((ing) => {
              const isLow = ing.stock <= ing.minStock;
              return (
                <tr key={ing.id} className={isLow ? 'bg-amber-50/40' : ''}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">
                      {isMy && ing.nameMm ? ing.nameMm : ing.name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {ing.sku} {ing.category ? `· ${ing.category}` : ''}
                      {isLow ? ' · Low Stock' : ''}
                    </div>
                  </td>
                  <td className={`px-4 py-3 text-right font-mono font-semibold ${isLow ? 'text-amber-700' : 'text-slate-900'}`}>
                    {ing.stock} {ing.unit}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-slate-500">
                    {ing.minStock} {ing.unit}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-slate-700">
                    {formatMoney(ing.unitCost, store.currency)}/{ing.unit}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canEdit ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void adjustIngredientStock(store.id, ing.id, -100)}
                          className="p-1 border border-slate-200 rounded hover:bg-slate-100 cursor-pointer"
                          title="-100"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void adjustIngredientStock(store.id, ing.id, 500)}
                          className="p-1 border border-slate-200 rounded hover:bg-slate-100 cursor-pointer"
                          title="+500"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      '—'
                    )}
                  </td>
                  {canEdit && (
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openModal(ing)}
                          className="text-teal-700 hover:underline font-medium cursor-pointer"
                        >
                          Edit
                        </button>
                        <RiskConfirmButton
                          variant="danger"
                          confirmTitle={`Delete ingredient "${ing.name}"?`}
                          confirmMessage={(() => {
                            const linkedCount = products.filter((p) =>
                              (p.recipe ?? []).some((r) => r.ingredientId === ing.id),
                            ).length;
                            return linkedCount > 0
                              ? `${ing.sku} is linked to ${linkedCount} dish recipe(s). Deleting it cannot be undone.`
                              : `Delete ${ing.sku} (${ing.stock} ${ing.unit} on hand)? This cannot be undone.`;
                          })()}
                          confirmLabel="Delete Ingredient"
                          undoable
                          undoMessage={`Deleted ingredient "${ing.name}".`}
                          onAction={() => deleteIngredient(store.id, ing.id)}
                          onUndo={() => restoreIngredient(store.id, ing)}
                          title={`Delete ${ing.name}`}
                          ariaLabel={`Delete ${ing.name}`}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </RiskConfirmButton>
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                  No ingredients found. Add ingredients or load restaurant sample data in Settings.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Linked Recipes Summary */}
      {dishesWithRecipes.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Active Auto-Deduct Recipes</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {dishesWithRecipes.map((dish) => {
              const cost = computeRecipeCost(dish, ingredients);
              const margin =
                dish.retailPrice > 0
                  ? Math.round(((dish.retailPrice - cost) / dish.retailPrice) * 100)
                  : 0;
              return (
                <div key={dish.id} className="p-3 border border-slate-200 rounded-lg space-y-1.5">
                  <div className="flex justify-between font-medium text-slate-900">
                    <span>{dish.name}</span>
                    <span className="font-mono text-teal-800">{margin}% margin</span>
                  </div>
                  <div className="space-y-1">
                    {(dish.recipe ?? []).map((r, lineIdx) => {
                      const prevRecipe = (dish.recipe ?? []).map((x) => ({ ...x }));
                      const nextRecipe = prevRecipe.filter((_, idx) => idx !== lineIdx);
                      return (
                        <div
                          key={`${dish.id}_${r.ingredientId}_${lineIdx}`}
                          className="flex items-center justify-between gap-2 text-[11px] text-slate-600"
                        >
                          <span>
                            {r.qtyPerUnit}
                            {r.unit} {r.ingredientName}
                          </span>
                          {canEdit && (
                            <RiskConfirmButton
                              variant="danger"
                              confirmTitle={`Remove ${r.ingredientName} from ${dish.name}?`}
                              confirmMessage={`This removes ${r.qtyPerUnit}${r.unit} ${r.ingredientName} from the auto-deduct recipe and recomputes food cost. This cannot be undone.`}
                              confirmLabel="Remove Line"
                              undoable
                              undoMessage={`Removed ${r.ingredientName} from ${dish.name}.`}
                              onAction={() =>
                                updateMenuItemConfig(store.id, dish.id, {
                                  recipe: nextRecipe,
                                  ingredientsForCost: ingredients,
                                })
                              }
                              onUndo={() =>
                                updateMenuItemConfig(store.id, dish.id, {
                                  recipe: prevRecipe,
                                  ingredientsForCost: ingredients,
                                })
                              }
                              title={`Remove ${r.ingredientName}`}
                              ariaLabel={`Remove ${r.ingredientName} from ${dish.name}`}
                              className="p-0.5 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </RiskConfirmButton>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editing ? 'Edit Ingredient' : 'New Ingredient'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input required placeholder="SKU" value={sku} onChange={(e) => setSku(e.target.value)} className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono" />
              <input placeholder="Unit (g, ml, pcs)" value={unit} onChange={(e) => setUnit(e.target.value)} className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg" />
            </div>
            <input required placeholder="Ingredient Name" value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg" />
            <input placeholder="Burmese Name (optional)" value={nameMm} onChange={(e) => setNameMm(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg" />
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Stock</label>
                <input type="number" min={0} value={stock} onChange={(e) => setStock(e.target.value)} className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Min Stock</label>
                <input type="number" min={0} value={minStock} onChange={(e) => setMinStock(e.target.value)} className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Cost / Unit</label>
                <input type="number" min={0} value={unitCost} onChange={(e) => setUnitCost(e.target.value)} className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono" />
              </div>
            </div>
            <input placeholder="Category (Meat, Dry Goods, Dairy...)" value={category} onChange={(e) => setCategory(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-2 border border-slate-200 rounded-lg cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-4 py-2 text-white bg-teal-700 rounded-lg cursor-pointer">
                {busy ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}
      <ConfirmDialog
        open={confirmSaveOpen && Boolean(editing)}
        title={`Overwrite ingredient "${editing?.name ?? ''}"?`}
        message={`This replaces existing SKU, unit (${editing?.unit ?? ''} → ${unit}), stock (${editing?.stock ?? 0} → ${stock}), min stock, and cost settings on this ingredient.`}
        confirmLabel="Replace & Save"
        variant="warning"
        busy={busy}
        onConfirm={commitIngredientSave}
        onCancel={() => {
          if (!busy) setConfirmSaveOpen(false);
        }}
      />
    </div>
  );
}
