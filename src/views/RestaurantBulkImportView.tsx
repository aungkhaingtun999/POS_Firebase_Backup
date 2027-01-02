import { useMemo, useState, type ChangeEvent } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FlaskConical,
  ListChecks,
  SlidersHorizontal,
  Upload,
  UtensilsCrossed,
} from 'lucide-react';
import { useCriticalAction } from '../components/CriticalActionModal';
import { exportToCsv, todayIsoDate } from '../lib/format';
import { useReadOnly } from '../lib/readOnly';
import {
  RESTAURANT_IMPORT_HEADERS,
  groupRecipesByDish,
  validateAll,
  type NormalizedIngredientRow,
  type NormalizedMenuRow,
  type NormalizedModifierRow,
  type NormalizedRecipeRow,
  type RawImportRow,
  type RestaurantImportType,
  type ValidationIssue,
} from '../lib/restaurantBulkImportValidation';
import {
  importIngredients,
  importMenuItems,
  importModifiers,
  importRecipes,
} from '../services/restaurantBulkImportService';
import type { Category, Ingredient, Product, StoreSettings, Warehouse } from '../types/erp';

interface RestaurantBulkImportViewProps {
  store: StoreSettings;
  categories: Category[];
  warehouses: Warehouse[];
  products: Product[];
  ingredients: Ingredient[];
}

const TAB_META: Record<
  RestaurantImportType,
  {
    label: string;
    stepLabel: string;
    description: string;
    icon: typeof FlaskConical;
    fullReplaceWarning?: string;
    sampleRow: Record<string, string | number>;
  }
> = {
  ingredients: {
    label: 'Ingredients',
    stepLabel: '1. Ingredients',
    description: 'Raw items stocked in base units (g, ml, pcs). SKUs are auto-uppercased.',
    icon: FlaskConical,
    sampleRow: {
      sku: 'ING-NOODLE-RICE',
      name: 'Rice Noodles (Dry)',
      nameMm: 'ဆန်ခေါက်ဆွဲ',
      unit: 'g',
      stock: 5000,
      minStock: 1000,
      unitCost: 6,
      category: 'Dry Goods',
      supplierName: 'Shan Market Wholesale',
      isActive: 'true',
    },
  },
  menu: {
    label: 'Menu',
    stepLabel: '2. Menu',
    description: 'Dishes imported with itemType="menu", station, course, allergens, and prep time.',
    icon: UtensilsCrossed,
    sampleRow: {
      sku: 'MNU-SHAN-01',
      name: 'Shan Chicken Noodles',
      nameMm: 'ရှမ်းခေါက်ဆွဲ (ကြက်)',
      categoryName: 'Noodles',
      unit: 'bowl',
      retailPrice: 4500,
      wholesalePrice: 4500,
      cost: 1800,
      minStock: 0,
      station: 'hot',
      course: 'main',
      allergens: 'soy,spicy',
      prepTimeMinutes: 10,
      barcode: '',
      description: 'Traditional Shan noodle soup with sesame oil and peanuts.',
      modifierGroupsJson: JSON.stringify([
        {
          id: 'spice',
          name: 'Spice Level',
          required: true,
          multiSelect: false,
          options: [
            { id: 'mild', name: 'Mild', priceDelta: 0, isDefault: true },
            { id: 'spicy', name: 'Spicy', priceDelta: 0 },
          ],
        },
      ]),
    },
  },
  modifiers: {
    label: 'Modifiers',
    stepLabel: '3. Modifiers',
    description: 'Embedded modifierGroups JSON per dish (max 10 groups / 12 options each).',
    icon: SlidersHorizontal,
    fullReplaceWarning:
      'Full-replace mode: importing a row overwrites the entire modifierGroups array on that dish. Leaving modifierGroupsJson blank clears all existing modifiers for that SKU.',
    sampleRow: {
      productSku: 'MNU-SHAN-01',
      modifierGroupsJson: JSON.stringify([
        {
          id: 'addons',
          name: 'Add-ons',
          required: false,
          multiSelect: true,
          maxSelect: 3,
          options: [
            { id: 'extra_chicken', name: 'Extra Chicken', priceDelta: 1500 },
            { id: 'egg', name: 'Soft-boiled Egg', priceDelta: 700 },
          ],
        },
      ]),
    },
  },
  recipes: {
    label: 'Recipes',
    stepLabel: '4. Recipes',
    description: 'Link dish SKUs to ingredient SKUs with strict UoM match (max 25 lines/dish).',
    icon: ListChecks,
    fullReplaceWarning:
      'Full-replace mode: every dish included in this sheet has its entire recipe array replaced and lastCost recomputed. Omitted ingredients for that dish will be removed.',
    sampleRow: {
      productSku: 'MNU-SHAN-01',
      ingredientSku: 'ING-NOODLE-RICE',
      unit: 'g',
      qtyPerUnit: 150,
    },
  },
};

const TAB_ORDER: RestaurantImportType[] = ['ingredients', 'menu', 'modifiers', 'recipes'];

export function RestaurantBulkImportView({
  store,
  categories,
  warehouses,
  products,
  ingredients,
}: RestaurantBulkImportViewProps) {
  const readOnly = useReadOnly();
  const confirmAction = useCriticalAction();

  const [activeTab, setActiveTab] = useState<RestaurantImportType>('ingredients');
  const [updateExisting, setUpdateExisting] = useState(true);
  const [warehouseId, setWarehouseId] = useState(
    warehouses.find((w) => w.isDefault)?.id ?? warehouses[0]?.id ?? 'wh_main',
  );
  const [fileName, setFileName] = useState('');
  const [rawRows, setRawRows] = useState<RawImportRow[]>([]);
  const [parseError, setParseError] = useState('');
  const [committing, setCommitting] = useState(false);
  const [commitSuccess, setCommitSuccess] = useState('');
  const [commitError, setCommitError] = useState('');

  const meta = TAB_META[activeTab];
  const headers = RESTAURANT_IMPORT_HEADERS[activeTab];

  const resetFileState = () => {
    setFileName('');
    setRawRows([]);
    setParseError('');
    setCommitSuccess('');
    setCommitError('');
  };

  const handleTabChange = (tab: RestaurantImportType) => {
    setActiveTab(tab);
    resetFileState();
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    resetFileState();

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setParseError('The uploaded file contains no sheets.');
        return;
      }
      const sheet = workbook.Sheets[firstSheetName];
      const rows = XLSX.utils.sheet_to_json<RawImportRow>(sheet, {
        defval: '',
        raw: false,
      });
      if (rows.length === 0) {
        setParseError('No data rows found below the header row.');
        return;
      }
      setFileName(file.name);
      setRawRows(rows);
    } catch (err) {
      setParseError(
        `Could not parse file: ${err instanceof Error ? err.message : 'invalid CSV/XLSX format'}.`,
      );
    }
  };

  const validation = useMemo(() => {
    if (rawRows.length === 0) return null;
    return validateAll(rawRows, activeTab, {
      existingProducts: products,
      existingIngredients: ingredients,
      updateExisting,
    });
  }, [rawRows, activeTab, products, ingredients, updateExisting]);

  const issues: ValidationIssue[] = useMemo(() => {
    if (!validation) return [];
    return [...validation.errors, ...validation.warnings].sort((a, b) => a.row - b.row);
  }, [validation]);

  const handleDownloadCsvTemplate = () => {
    const row = headers.map((h) => String(meta.sampleRow[h] ?? ''));
    exportToCsv(`aktass-restaurant-${activeTab}-template-${todayIsoDate()}.csv`, [...headers], [row]);
  };

  const handleDownloadExcelTemplate = () => {
    const ordered: Record<string, string | number> = {};
    for (const h of headers) ordered[h] = meta.sampleRow[h] ?? '';
    const ws = XLSX.utils.json_to_sheet([ordered], { header: [...headers] });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, activeTab);
    XLSX.writeFile(wb, `aktass-restaurant-${activeTab}-template-${todayIsoDate()}.xlsx`);
  };

  const handleExportErrorReport = () => {
    if (issues.length === 0) return;
    exportToCsv(
      `restaurant-${activeTab}-validation-errors-${todayIsoDate()}.csv`,
      ['row', 'severity', 'field', 'reason'],
      issues.map((i) => [i.row, i.severity, i.field, i.reason]),
    );
  };

  const handleCommit = async () => {
    if (!validation || !validation.ok || rawRows.length === 0 || readOnly) return;

    const isFullReplace = activeTab === 'modifiers' || activeTab === 'recipes';
    const targetCount =
      activeTab === 'recipes'
        ? groupRecipesByDish(validation.normalized as NormalizedRecipeRow[]).length
        : validation.normalized.length;
    const warningCount = validation.warnings.length;
    const previewSummary =
      activeTab === 'recipes'
        ? `replace=${targetCount} dish(es), lines=${rawRows.length}, warnings=${warningCount}`
        : activeTab === 'modifiers'
          ? `replace=${targetCount} dish(es), warnings=${warningCount}`
          : `mode=${updateExisting ? 'create+update' : 'create-only'}, rows=${targetCount}, warnings=${warningCount}`;

    const check = await confirmAction({
      severity: 'warning',
      title: isFullReplace
        ? `Full-Replace ${meta.label}?`
        : `Commit ${targetCount} ${meta.label} Row${targetCount === 1 ? '' : 's'}?`,
      description: isFullReplace
        ? `This will replace the entire ${activeTab === 'recipes' ? 'recipe array (and recompute lastCost)' : 'modifierGroups array'} on ${targetCount} dish(es). Any omitted entries on those dishes will be removed. Review your preview before continuing.`
        : updateExisting
          ? `This will create new ${meta.label.toLowerCase()} records and overwrite matching existing SKUs across ${targetCount} row(s)${warningCount > 0 ? ` (${warningCount} warning(s))` : ''}.`
          : `This will write ${targetCount} new ${meta.label.toLowerCase()} row(s) to Firestore${warningCount > 0 ? ` (${warningCount} warning(s))` : ''}. Existing SKUs will be skipped.`,
      target: fileName || `${targetCount} ${meta.label.toLowerCase()} target(s)`,
      action:
        activeTab === 'recipes'
          ? 'BULK_IMPORT_RECIPES_REPLACE'
          : activeTab === 'modifiers'
            ? 'BULK_IMPORT_MODIFIERS_REPLACE'
            : activeTab === 'menu'
              ? 'BULK_IMPORT_MENU_COMMIT'
              : 'BULK_IMPORT_INGREDIENTS_COMMIT',
      entity: activeTab === 'ingredients' ? 'ingredient' : 'product',
      storeId: store.id,
      beforeAfter: previewSummary,
      confirmLabel: isFullReplace ? `Replace ${meta.label}` : `Commit ${meta.label}`,
    });
    if (!check.confirmed) return;

    setCommitting(true);
    setCommitError('');
    setCommitSuccess('');
    try {
      if (activeTab === 'ingredients') {
        const res = await importIngredients({
          storeId: store.id,
          rows: rawRows,
          existingIngredients: ingredients,
          updateExisting,
        });
        setCommitSuccess(
          `Ingredients imported: ${res.created} created, ${res.updated} updated, ${res.skipped} skipped.`,
        );
      } else if (activeTab === 'menu') {
        const res = await importMenuItems({
          storeId: store.id,
          rows: rawRows,
          existingProducts: products,
          categories,
          warehouseId,
          updateExisting,
        });
        setCommitSuccess(
          `Menu items imported: ${res.created} created, ${res.updated} updated, ${res.skipped} skipped.`,
        );
      } else if (activeTab === 'modifiers') {
        const res = await importModifiers({
          storeId: store.id,
          rows: rawRows,
          existingProducts: products,
        });
        setCommitSuccess(`Modifiers updated (full replace) on ${res.updated} dish(es).`);
      } else {
        const res = await importRecipes({
          storeId: store.id,
          rows: rawRows,
          existingProducts: products,
          existingIngredients: ingredients,
        });
        setCommitSuccess(
          `Recipes saved on ${res.dishesUpdated} dish(es) (${res.recipeLinesWritten} ingredient lines written, dish costs recomputed).`,
        );
      }
      setRawRows([]);
      setFileName('');
    } catch (err) {
      setCommitError(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setCommitting(false);
    }
  };

  const renderPreviewTable = () => {
    if (!validation || validation.normalized.length === 0) return null;
    const preview = validation.normalized.slice(0, 25);

    if (activeTab === 'ingredients') {
      const rows = preview as NormalizedIngredientRow[];
      return (
        <table className="w-full text-left border-collapse">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Row</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">SKU</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Name</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Unit</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium text-right">Stock</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium text-right">Min</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium text-right">Unit Cost</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Active</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.row} className="border-b border-slate-100 last:border-0">
                <td className="px-3 py-2 text-slate-400 font-mono">{r.row}</td>
                <td className="px-3 py-2 font-mono text-slate-900">{r.sku}</td>
                <td className="px-3 py-2 text-slate-800">{r.name}</td>
                <td className="px-3 py-2 font-mono text-slate-700">{r.unit}</td>
                <td className="px-3 py-2 text-right font-mono">{r.stock}</td>
                <td className="px-3 py-2 text-right font-mono">{r.minStock}</td>
                <td className="px-3 py-2 text-right font-mono">{r.unitCost}</td>
                <td className="px-3 py-2">{r.isActive ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    }

    if (activeTab === 'menu') {
      const rows = preview as NormalizedMenuRow[];
      return (
        <table className="w-full text-left border-collapse">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Row</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">SKU</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Dish Name</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Category</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium text-right">Price</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Station</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Course</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium text-right">Mods</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.row} className="border-b border-slate-100 last:border-0">
                <td className="px-3 py-2 text-slate-400 font-mono">{r.row}</td>
                <td className="px-3 py-2 font-mono text-slate-900">{r.sku}</td>
                <td className="px-3 py-2 text-slate-800">{r.name}</td>
                <td className="px-3 py-2 text-slate-600">{r.categoryName || 'Default'}</td>
                <td className="px-3 py-2 text-right font-mono">{r.retailPrice.toLocaleString()}</td>
                <td className="px-3 py-2 font-mono text-slate-700">{r.station || '—'}</td>
                <td className="px-3 py-2 font-mono text-slate-700">{r.course || '—'}</td>
                <td className="px-3 py-2 text-right font-mono">{r.modifierGroups?.length ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    }

    if (activeTab === 'modifiers') {
      const rows = preview as NormalizedModifierRow[];
      return (
        <table className="w-full text-left border-collapse">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Row</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">SKU</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Dish</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium text-right">Groups</th>
              <th className="px-3 py-2 border-b border-slate-200 font-medium">Group Summary</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.row} className="border-b border-slate-100 last:border-0">
                <td className="px-3 py-2 text-slate-400 font-mono">{r.row}</td>
                <td className="px-3 py-2 font-mono text-slate-900">{r.productSku}</td>
                <td className="px-3 py-2 text-slate-800">{r.productName}</td>
                <td className="px-3 py-2 text-right font-mono">{r.modifierGroups.length}</td>
                <td className="px-3 py-2 text-slate-600">
                  {r.modifierGroups.length > 0
                    ? r.modifierGroups.map((g) => `${g.name} (${g.options.length})`).join(', ')
                    : 'Clear all modifiers'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    }

    const rows = preview as NormalizedRecipeRow[];
    return (
      <table className="w-full text-left border-collapse">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            <th className="px-3 py-2 border-b border-slate-200 font-medium">Row</th>
            <th className="px-3 py-2 border-b border-slate-200 font-medium">Dish SKU</th>
            <th className="px-3 py-2 border-b border-slate-200 font-medium">Ingredient SKU</th>
            <th className="px-3 py-2 border-b border-slate-200 font-medium">Ingredient</th>
            <th className="px-3 py-2 border-b border-slate-200 font-medium">Unit</th>
            <th className="px-3 py-2 border-b border-slate-200 font-medium text-right">Qty / Unit</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.row} className="border-b border-slate-100 last:border-0">
              <td className="px-3 py-2 text-slate-400 font-mono">{r.row}</td>
              <td className="px-3 py-2 font-mono text-slate-900">{r.productSku}</td>
              <td className="px-3 py-2 font-mono text-slate-900">{r.ingredientSku}</td>
              <td className="px-3 py-2 text-slate-800">{r.ingredientName}</td>
              <td className="px-3 py-2 font-mono text-slate-700">{r.unit}</td>
              <td className="px-3 py-2 text-right font-mono">{r.qtyPerUnit}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <FileSpreadsheet className="w-4 h-4 text-teal-700" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Restaurant Bulk Import (CSV / Excel)
            </h2>
            <p className="text-xs text-slate-500">
              Recommended order: Ingredients → Menu → Modifiers → Recipes. Pre-flight validation enforces Firestore limits before writing.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadExcelTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{meta.label} .xlsx</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadCsvTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <span>{meta.label} .csv</span>
          </button>
        </div>
      </div>

      <div className="p-6 space-y-4 text-xs">
        {/* 4 Import Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          {TAB_ORDER.map((tab) => {
            const Icon = TAB_META[tab].icon;
            const active = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => handleTabChange(tab)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border font-medium cursor-pointer transition-colors ${
                  active
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{TAB_META[tab].stepLabel}</span>
              </button>
            );
          })}
        </div>

        <p className="text-slate-600">{meta.description}</p>

        {/* Expected Header Row */}
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-[11px] font-medium text-slate-500 mb-1">
            Expected header columns ({meta.label}):
          </div>
          <code className="block text-[11px] font-mono text-slate-800 break-all">
            {headers.join(',')}
          </code>
        </div>

        {/* Full-Replace Warning Banner */}
        {meta.fullReplaceWarning && (
          <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <span>{meta.fullReplaceWarning}</span>
          </div>
        )}

        {/* Tab-specific options */}
        {(activeTab === 'ingredients' || activeTab === 'menu') && (
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={updateExisting}
                onChange={(e) => setUpdateExisting(e.target.checked)}
                className="accent-teal-700"
              />
              <span>
                Update existing {activeTab === 'ingredients' ? 'ingredients' : 'menu items'} when SKU matches
              </span>
            </label>
            {activeTab === 'menu' && warehouses.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-slate-500">Default Warehouse:</span>
                <select
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg"
                >
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {/* Upload Dropzone */}
        {readOnly ? (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-slate-500">
            Bulk upload is disabled in App Owner Read-Only mode. You can still download CSV/Excel templates above.
          </div>
        ) : (
          <label className="flex flex-col items-center justify-center border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100/70 rounded-xl py-8 px-4 cursor-pointer transition-colors">
            <Upload className="w-5 h-5 text-slate-400 mb-2" />
            <span className="font-medium text-slate-700">
              {fileName
                ? `Loaded: ${fileName} (${rawRows.length} rows)`
                : `Upload ${meta.label} CSV or Excel (.xlsx / .xls)`}
            </span>
            <span className="text-[11px] text-slate-400 mt-0.5">
              Pre-flight validation runs automatically — nothing writes until all errors are fixed
            </span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>
        )}

        {parseError && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{parseError}</span>
          </div>
        )}

        {commitError && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{commitError}</span>
          </div>
        )}

        {commitSuccess && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{commitSuccess}</span>
          </div>
        )}

        {/* Pre-flight Validation Summary + Commit Bar */}
        {validation && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="flex flex-wrap items-center gap-6">
                <div>
                  <div className="text-[11px] text-slate-500">Total Rows</div>
                  <div className="text-sm font-semibold font-mono text-slate-900">
                    {rawRows.length}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Valid / Ready</div>
                  <div className="text-sm font-semibold font-mono text-emerald-700">
                    {validation.normalized.length}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Errors</div>
                  <div
                    className={`text-sm font-semibold font-mono ${
                      validation.errors.length > 0 ? 'text-red-600' : 'text-slate-900'
                    }`}
                  >
                    {validation.errors.length}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Warnings</div>
                  <div
                    className={`text-sm font-semibold font-mono ${
                      validation.warnings.length > 0 ? 'text-amber-600' : 'text-slate-900'
                    }`}
                  >
                    {validation.warnings.length}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {issues.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportErrorReport}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-lg font-medium cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Issues CSV</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCommit}
                  disabled={!validation.ok || committing || readOnly}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-lg font-medium cursor-pointer"
                >
                  <span>
                    {committing
                      ? 'Importing...'
                      : !validation.ok
                        ? `Fix ${validation.errors.length} Error${validation.errors.length === 1 ? '' : 's'} to Commit`
                        : `Commit ${validation.normalized.length} ${meta.label} Row${validation.normalized.length === 1 ? '' : 's'}`}
                  </span>
                </button>
              </div>
            </div>

            {/* Error & Warning Report Table */}
            {issues.length > 0 && (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900 flex items-center justify-between">
                  <span>Validation Report ({issues.length} issue{issues.length === 1 ? '' : 's'})</span>
                  <span className="text-[11px] font-normal text-slate-500">
                    Row 2 = first data row below header
                  </span>
                </div>
                <div className="max-h-72 overflow-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50/70 text-slate-600 sticky top-0">
                      <tr>
                        <th className="px-3 py-2 border-b border-slate-200 font-medium w-16">Row</th>
                        <th className="px-3 py-2 border-b border-slate-200 font-medium w-24">Severity</th>
                        <th className="px-3 py-2 border-b border-slate-200 font-medium w-40">Field</th>
                        <th className="px-3 py-2 border-b border-slate-200 font-medium">Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {issues.map((issue, idx) => (
                        <tr key={`${issue.row}-${issue.field}-${idx}`} className="border-b border-slate-100 last:border-0">
                          <td className="px-3 py-2 font-mono text-slate-700">{issue.row}</td>
                          <td
                            className={`px-3 py-2 font-medium capitalize ${
                              issue.severity === 'error' ? 'text-red-600' : 'text-amber-700'
                            }`}
                          >
                            {issue.severity}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-800">{issue.field}</td>
                          <td className="px-3 py-2 text-slate-700">{issue.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Preview Table */}
            {validation.normalized.length > 0 && (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
                  Validated Preview (showing {Math.min(25, validation.normalized.length)} of{' '}
                  {validation.normalized.length})
                </div>
                <div className="overflow-x-auto">{renderPreviewTable()}</div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
