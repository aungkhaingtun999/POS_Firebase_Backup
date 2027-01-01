import type {
  CourseType,
  Ingredient,
  KitchenStation,
  ModifierGroup,
  ModifierOption,
  Product,
  RecipeIngredientLink,
} from '../types/erp';

export type RestaurantImportType = 'ingredients' | 'menu' | 'modifiers' | 'recipes';

/** Raw key-value row parsed from CSV/XLSX (keys are normalized header names or original headers). */
export type RawImportRow = Record<string, unknown>;

export interface ValidationIssue {
  /** 1-indexed spreadsheet row number (row 2 is the first data row after header row 1). */
  row: number;
  field: string;
  reason: string;
  severity: 'error' | 'warning';
}

export interface NormalizedIngredientRow {
  row: number;
  sku: string;
  name: string;
  nameMm?: string;
  unit: string;
  stock: number;
  minStock: number;
  unitCost: number;
  supplierName?: string;
  category?: string;
  isActive: boolean;
}

export interface NormalizedMenuRow {
  row: number;
  sku: string;
  barcode?: string;
  name: string;
  nameMm?: string;
  categoryName: string;
  unit: string;
  retailPrice: number;
  wholesalePrice: number;
  cost: number;
  stock: number;
  minStock: number;
  description?: string;
  itemType: 'menu';
  station?: KitchenStation;
  course?: CourseType;
  allergens?: string[];
  prepTimeMinutes?: number;
  modifierGroups?: ModifierGroup[];
}

export interface NormalizedModifierRow {
  row: number;
  productSku: string;
  productId: string;
  productName: string;
  modifierGroups: ModifierGroup[];
}

export interface NormalizedRecipeRow {
  row: number;
  productSku: string;
  productId: string;
  productName: string;
  ingredientSku: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  qtyPerUnit: number;
}

export interface GroupedDishRecipe {
  productId: string;
  productSku: string;
  productName: string;
  recipe: RecipeIngredientLink[];
}

export interface ValidationContext {
  existingProducts?: Product[];
  existingIngredients?: Ingredient[];
  /** When true, existing SKUs are updated instead of flagged as duplicates. */
  updateExisting?: boolean;
}

export interface ValidationResult<T = unknown> {
  ok: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  normalized: T[];
}

/** Exact caps synchronized with firestore.rules and restaurantService.ts. */
export const RESTAURANT_IMPORT_CAPS = {
  ingredientSkuMax: 48,
  ingredientNameMax: 100,
  ingredientNameMmMax: 120,
  ingredientUnitMax: 24,
  ingredientSupplierMax: 100,
  ingredientCategoryMax: 60,
  ingredientStockMin: -1_000_000,
  ingredientStockMax: 100_000_000,
  ingredientCostMax: 1_000_000_000,

  productSkuMax: 64,
  productBarcodeMax: 64,
  productNameMax: 140,
  productNameMmMax: 180,
  productUnitMax: 32,
  productDescMax: 300,
  productPriceMax: 1_000_000_000,
  productStockMax: 100_000_000,
  productMinStockMax: 10_000_000,
  categoryNameMax: 80,

  prepTimeMin: 1,
  prepTimeMax: 180,
  maxAllergens: 12,
  maxModifierGroups: 10,
  maxModifierOptions: 12,
  maxRecipeLines: 25,
} as const;

export const VALID_KITCHEN_STATIONS: readonly KitchenStation[] = [
  'hot',
  'cold',
  'drinks',
  'grill',
  'bar',
];

export const VALID_COURSES: readonly CourseType[] = ['drink', 'starter', 'main', 'dessert'];

/** Exact CSV template header rows for all 4 restaurant sheets. */
export const RESTAURANT_IMPORT_HEADERS: Record<RestaurantImportType, readonly string[]> = {
  ingredients: [
    'sku',
    'name',
    'nameMm',
    'unit',
    'stock',
    'minStock',
    'unitCost',
    'category',
    'supplierName',
    'isActive',
  ],
  menu: [
    'sku',
    'name',
    'nameMm',
    'categoryName',
    'unit',
    'retailPrice',
    'wholesalePrice',
    'cost',
    'minStock',
    'station',
    'course',
    'allergens',
    'prepTimeMinutes',
    'barcode',
    'description',
    'modifierGroupsJson',
  ],
  modifiers: ['productSku', 'modifierGroupsJson'],
  recipes: ['productSku', 'ingredientSku', 'unit', 'qtyPerUnit'],
};

/** Normalize spreadsheet header key for resilient lookup (strips spaces, underscores, hyphens). */
export function normalizeKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function createFieldReader(row: RawImportRow) {
  const map = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    map.set(normalizeKey(k), v);
  }
  return (...aliases: string[]): unknown => {
    for (const alias of aliases) {
      const hit = map.get(normalizeKey(alias));
      if (hit !== undefined) return hit;
    }
    return undefined;
  };
}

function readString(val: unknown): string {
  if (val === undefined || val === null) return '';
  return String(val).trim();
}

function parseFiniteNumber(val: unknown): number | null {
  if (val === undefined || val === null) return null;
  const raw = String(val).replace(/,/g, '').trim();
  if (raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function parseStrictBool(val: unknown, defaultValue: boolean): boolean | null {
  if (val === undefined || val === null) return defaultValue;
  const raw = String(val).trim().toLowerCase();
  if (raw === '') return defaultValue;
  if (['true', '1', 'yes', 'y', 'active'].includes(raw)) return true;
  if (['false', '0', 'no', 'n', 'inactive'].includes(raw)) return false;
  return null;
}

function parseAllergens(val: unknown): { value: string[]; warning?: string } {
  const raw = readString(val);
  if (!raw) return { value: [] };
  const parts = raw
    .split(/[,;|]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const unique = Array.from(new Set(parts));
  if (unique.length > RESTAURANT_IMPORT_CAPS.maxAllergens) {
    return {
      value: unique.slice(0, RESTAURANT_IMPORT_CAPS.maxAllergens),
      warning: `Allergens truncated to ${RESTAURANT_IMPORT_CAPS.maxAllergens} items (service cap).`,
    };
  }
  return { value: unique };
}

function sanitizeSlug(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

/**
 * Strictly parse and validate modifierGroups JSON for a single menu item row.
 * Enforces max 10 modifier groups per item and max 12 options per group.
 */
export function parseModifierGroupsJson(
  rawValue: unknown,
  rowNum: number,
  fieldLabel = 'modifierGroupsJson',
): { groups: ModifierGroup[]; errors: ValidationIssue[] } {
  const errors: ValidationIssue[] = [];
  const raw = readString(rawValue);
  if (!raw) return { groups: [], errors };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    errors.push({
      row: rowNum,
      field: fieldLabel,
      reason: `Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`,
      severity: 'error',
    });
    return { groups: [], errors };
  }

  if (!Array.isArray(parsed)) {
    errors.push({
      row: rowNum,
      field: fieldLabel,
      reason: 'Expected a JSON array of modifier group objects ([{ ... }]).',
      severity: 'error',
    });
    return { groups: [], errors };
  }

  if (parsed.length > RESTAURANT_IMPORT_CAPS.maxModifierGroups) {
    errors.push({
      row: rowNum,
      field: fieldLabel,
      reason: `Too many modifier groups (${parsed.length}). Maximum is ${RESTAURANT_IMPORT_CAPS.maxModifierGroups} per dish.`,
      severity: 'error',
    });
    return { groups: [], errors };
  }

  const groups: ModifierGroup[] = [];
  const seenGroupIds = new Set<string>();

  parsed.forEach((entry, gi) => {
    const path = `${fieldLabel}[${gi}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push({
        row: rowNum,
        field: path,
        reason: 'Each modifier group must be a JSON object.',
        severity: 'error',
      });
      return;
    }

    const g = entry as Record<string, unknown>;
    const name = readString(g.name);
    if (!name) {
      errors.push({ row: rowNum, field: `${path}.name`, reason: 'Group name is required.', severity: 'error' });
    } else if (name.length > 80) {
      errors.push({ row: rowNum, field: `${path}.name`, reason: 'Group name exceeds 80 chars.', severity: 'error' });
    }

    const baseGroupId = readString(g.id) || sanitizeSlug(name, `grp_${gi + 1}`);
    const groupId = sanitizeSlug(baseGroupId, `grp_${gi + 1}`);
    if (seenGroupIds.has(groupId)) {
      errors.push({
        row: rowNum,
        field: `${path}.id`,
        reason: `Duplicate modifier group id "${groupId}" in row.`,
        severity: 'error',
      });
    }
    seenGroupIds.add(groupId);

    const required = typeof g.required === 'boolean' ? g.required : false;
    const multiSelect = typeof g.multiSelect === 'boolean' ? g.multiSelect : false;
    const maxSelectRaw = g.maxSelect !== undefined ? parseFiniteNumber(g.maxSelect) : undefined;
    if (maxSelectRaw !== undefined && (maxSelectRaw === null || maxSelectRaw < 1 || maxSelectRaw > 12)) {
      errors.push({
        row: rowNum,
        field: `${path}.maxSelect`,
        reason: 'maxSelect must be a number between 1 and 12.',
        severity: 'error',
      });
    }

    if (!Array.isArray(g.options) || g.options.length === 0) {
      errors.push({
        row: rowNum,
        field: `${path}.options`,
        reason: 'Modifier group must contain a non-empty options array.',
        severity: 'error',
      });
      return;
    }

    if (g.options.length > RESTAURANT_IMPORT_CAPS.maxModifierOptions) {
      errors.push({
        row: rowNum,
        field: `${path}.options`,
        reason: `Too many options (${g.options.length}). Maximum is ${RESTAURANT_IMPORT_CAPS.maxModifierOptions} per group.`,
        severity: 'error',
      });
      return;
    }

    const options: ModifierOption[] = [];
    const seenOptIds = new Set<string>();
    g.options.forEach((optEntry, oi) => {
      const optPath = `${path}.options[${oi}]`;
      if (!optEntry || typeof optEntry !== 'object' || Array.isArray(optEntry)) {
        errors.push({
          row: rowNum,
          field: optPath,
          reason: 'Each modifier option must be a JSON object.',
          severity: 'error',
        });
        return;
      }
      const o = optEntry as Record<string, unknown>;
      const optName = readString(o.name);
      if (!optName) {
        errors.push({ row: rowNum, field: `${optPath}.name`, reason: 'Option name is required.', severity: 'error' });
      } else if (optName.length > 80) {
        errors.push({ row: rowNum, field: `${optPath}.name`, reason: 'Option name exceeds 80 chars.', severity: 'error' });
      }

      const optId = sanitizeSlug(readString(o.id) || optName, `opt_${oi + 1}`);
      if (seenOptIds.has(optId)) {
        errors.push({
          row: rowNum,
          field: `${optPath}.id`,
          reason: `Duplicate option id "${optId}" in group "${name || gi}".`,
          severity: 'error',
        });
      }
      seenOptIds.add(optId);

      const priceDeltaRaw = o.priceDelta !== undefined ? parseFiniteNumber(o.priceDelta) : 0;
      if (priceDeltaRaw === null || priceDeltaRaw < -100_000_000 || priceDeltaRaw > 100_000_000) {
        errors.push({
          row: rowNum,
          field: `${optPath}.priceDelta`,
          reason: 'priceDelta must be a valid number.',
          severity: 'error',
        });
      }

      const opt: ModifierOption = {
        id: optId,
        name: optName.slice(0, 80),
        priceDelta: priceDeltaRaw ?? 0,
      };
      const optNameMm = readString(o.nameMm);
      if (optNameMm) opt.nameMm = optNameMm.slice(0, 100);
      if (typeof o.isDefault === 'boolean') opt.isDefault = o.isDefault;
      options.push(opt);
    });

    const group: ModifierGroup = {
      id: groupId,
      name: name.slice(0, 80),
      required,
      multiSelect,
      options,
    };
    const gNameMm = readString(g.nameMm);
    if (gNameMm) group.nameMm = gNameMm.slice(0, 100);
    if (typeof maxSelectRaw === 'number') group.maxSelect = Math.round(maxSelectRaw);
    groups.push(group);
  });

  return { groups, errors };
}

/**
 * Single shared validator reused across all 4 restaurant bulk importers and the UI.
 */
export function validateAll(
  rows: RawImportRow[],
  type: 'ingredients',
  ctx?: ValidationContext,
): ValidationResult<NormalizedIngredientRow>;
export function validateAll(
  rows: RawImportRow[],
  type: 'menu',
  ctx?: ValidationContext,
): ValidationResult<NormalizedMenuRow>;
export function validateAll(
  rows: RawImportRow[],
  type: 'modifiers',
  ctx?: ValidationContext,
): ValidationResult<NormalizedModifierRow>;
export function validateAll(
  rows: RawImportRow[],
  type: 'recipes',
  ctx?: ValidationContext,
): ValidationResult<NormalizedRecipeRow>;
export function validateAll(
  rows: RawImportRow[],
  type: RestaurantImportType,
  ctx?: ValidationContext,
): ValidationResult<unknown>;
export function validateAll(
  rows: RawImportRow[],
  type: RestaurantImportType,
  ctx: ValidationContext = {},
): ValidationResult<unknown> {
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      ok: false,
      errors: [{ row: 0, field: 'file', reason: 'No data rows found in uploaded file.', severity: 'error' }],
      warnings: [],
      normalized: [],
    };
  }

  switch (type) {
    case 'ingredients':
      return validateIngredients(rows, ctx);
    case 'menu':
      return validateMenu(rows, ctx);
    case 'modifiers':
      return validateModifiers(rows, ctx);
    case 'recipes':
      return validateRecipes(rows, ctx);
  }
}

function validateIngredients(
  rows: RawImportRow[],
  ctx: ValidationContext,
): ValidationResult<NormalizedIngredientRow> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const normalized: NormalizedIngredientRow[] = [];
  const seenSkus = new Set<string>();
  const existingSkus = new Set((ctx.existingIngredients ?? []).map((i) => i.sku.trim().toUpperCase()));
  const updateExisting = ctx.updateExisting !== false;

  rows.forEach((raw, idx) => {
    const rowNum = idx + 2;
    const read = createFieldReader(raw);
    const rowErrorsStart = errors.length;

    const sku = readString(read('sku', 'code', 'ingredientSku')).toUpperCase();
    const name = readString(read('name', 'ingredientName', 'title'));
    const nameMm = readString(read('nameMm', 'myanmarName'));
    const unit = readString(read('unit', 'uom', 'baseUnit'));
    const stock = parseFiniteNumber(read('stock', 'qty', 'openingStock'));
    const minStock = parseFiniteNumber(read('minStock', 'reorderLevel', 'alertQty'));
    const unitCost = parseFiniteNumber(read('unitCost', 'cost', 'costPerUnit'));
    const category = readString(read('category', 'group'));
    const supplierName = readString(read('supplierName', 'supplier', 'vendor'));
    const isActive = parseStrictBool(read('isActive', 'active'), true);

    if (!sku) {
      errors.push({ row: rowNum, field: 'sku', reason: 'SKU is required.', severity: 'error' });
    } else if (sku.length > RESTAURANT_IMPORT_CAPS.ingredientSkuMax) {
      errors.push({
        row: rowNum,
        field: 'sku',
        reason: `SKU exceeds ${RESTAURANT_IMPORT_CAPS.ingredientSkuMax} chars (${sku.length}).`,
        severity: 'error',
      });
    } else if (seenSkus.has(sku)) {
      errors.push({ row: rowNum, field: 'sku', reason: `Duplicate SKU "${sku}" inside file.`, severity: 'error' });
    } else if (!updateExisting && existingSkus.has(sku)) {
      warnings.push({
        row: rowNum,
        field: 'sku',
        reason: `SKU "${sku}" already exists and will be skipped (updateExisting is off).`,
        severity: 'warning',
      });
    }
    if (sku) seenSkus.add(sku);

    if (!name) {
      errors.push({ row: rowNum, field: 'name', reason: 'Name is required.', severity: 'error' });
    } else if (name.length > RESTAURANT_IMPORT_CAPS.ingredientNameMax) {
      errors.push({
        row: rowNum,
        field: 'name',
        reason: `Name exceeds ${RESTAURANT_IMPORT_CAPS.ingredientNameMax} chars (${name.length}).`,
        severity: 'error',
      });
    }

    if (nameMm && nameMm.length > RESTAURANT_IMPORT_CAPS.ingredientNameMmMax) {
      errors.push({
        row: rowNum,
        field: 'nameMm',
        reason: `Myanmar name exceeds ${RESTAURANT_IMPORT_CAPS.ingredientNameMmMax} chars.`,
        severity: 'error',
      });
    }

    if (!unit) {
      errors.push({ row: rowNum, field: 'unit', reason: 'Base unit is required (e.g., g, ml, pcs).', severity: 'error' });
    } else if (unit.length > RESTAURANT_IMPORT_CAPS.ingredientUnitMax) {
      errors.push({
        row: rowNum,
        field: 'unit',
        reason: `Unit exceeds ${RESTAURANT_IMPORT_CAPS.ingredientUnitMax} chars.`,
        severity: 'error',
      });
    }

    if (stock === null) {
      errors.push({ row: rowNum, field: 'stock', reason: 'stock must be a valid number.', severity: 'error' });
    } else if (
      stock < RESTAURANT_IMPORT_CAPS.ingredientStockMin ||
      stock > RESTAURANT_IMPORT_CAPS.ingredientStockMax
    ) {
      errors.push({
        row: rowNum,
        field: 'stock',
        reason: `stock out of range (${RESTAURANT_IMPORT_CAPS.ingredientStockMin}..${RESTAURANT_IMPORT_CAPS.ingredientStockMax}).`,
        severity: 'error',
      });
    }

    if (minStock === null || minStock < 0 || minStock > RESTAURANT_IMPORT_CAPS.ingredientStockMax) {
      errors.push({
        row: rowNum,
        field: 'minStock',
        reason: 'minStock must be a number >= 0.',
        severity: 'error',
      });
    }

    if (unitCost === null || unitCost < 0 || unitCost > RESTAURANT_IMPORT_CAPS.ingredientCostMax) {
      errors.push({
        row: rowNum,
        field: 'unitCost',
        reason: 'unitCost must be a number >= 0 (cost per 1 base unit).',
        severity: 'error',
      });
    }

    if (category && category.length > RESTAURANT_IMPORT_CAPS.ingredientCategoryMax) {
      errors.push({
        row: rowNum,
        field: 'category',
        reason: `category exceeds ${RESTAURANT_IMPORT_CAPS.ingredientCategoryMax} chars.`,
        severity: 'error',
      });
    }

    if (supplierName && supplierName.length > RESTAURANT_IMPORT_CAPS.ingredientSupplierMax) {
      errors.push({
        row: rowNum,
        field: 'supplierName',
        reason: `supplierName exceeds ${RESTAURANT_IMPORT_CAPS.ingredientSupplierMax} chars.`,
        severity: 'error',
      });
    }

    if (isActive === null) {
      errors.push({
        row: rowNum,
        field: 'isActive',
        reason: 'isActive must be true/false (or yes/no, 1/0).',
        severity: 'error',
      });
    }

    if (errors.length === rowErrorsStart) {
      normalized.push({
        row: rowNum,
        sku,
        name,
        ...(nameMm ? { nameMm } : {}),
        unit,
        stock: stock!,
        minStock: minStock!,
        unitCost: unitCost!,
        ...(supplierName ? { supplierName } : {}),
        ...(category ? { category } : {}),
        isActive: isActive!,
      });
    }
  });

  return { ok: errors.length === 0, errors, warnings, normalized };
}

function validateMenu(
  rows: RawImportRow[],
  ctx: ValidationContext,
): ValidationResult<NormalizedMenuRow> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const normalized: NormalizedMenuRow[] = [];
  const seenSkus = new Set<string>();
  const existingSkus = new Set((ctx.existingProducts ?? []).map((p) => p.sku.trim().toLowerCase()));
  const updateExisting = ctx.updateExisting !== false;

  rows.forEach((raw, idx) => {
    const rowNum = idx + 2;
    const read = createFieldReader(raw);
    const rowErrorsStart = errors.length;

    const sku = readString(read('sku', 'code', 'productSku', 'itemCode'));
    const skuKey = sku.toLowerCase();
    const barcode = readString(read('barcode', 'ean', 'upc'));
    const name = readString(read('name', 'dishName', 'productName', 'title'));
    const nameMm = readString(read('nameMm', 'myanmarName'));
    const categoryName = readString(read('categoryName', 'category', 'group'));
    const unit = readString(read('unit', 'uom')) || 'plate';
    const retailPrice = parseFiniteNumber(read('retailPrice', 'price', 'sellPrice'));
    const wholesaleRaw = read('wholesalePrice', 'wholesale');
    const wholesalePrice =
      readString(wholesaleRaw) === '' ? retailPrice : parseFiniteNumber(wholesaleRaw);
    const costRaw = read('cost', 'lastCost', 'unitCost');
    const cost = readString(costRaw) === '' ? 0 : parseFiniteNumber(costRaw);
    const stockRaw = read('stock', 'openingStock');
    const stock = readString(stockRaw) === '' ? 0 : parseFiniteNumber(stockRaw);
    const minStockRaw = read('minStock', 'alertQty');
    const minStock = readString(minStockRaw) === '' ? 0 : parseFiniteNumber(minStockRaw);
    const description = readString(read('description', 'note', 'notes'));

    const stationRaw = readString(read('station', 'kitchenStation')).toLowerCase();
    const courseRaw = readString(read('course', 'courseType')).toLowerCase();
    const prepRaw = read('prepTimeMinutes', 'prepTime', 'prepMinutes');
    const prepVal = readString(prepRaw) === '' ? undefined : parseFiniteNumber(prepRaw);
    const allergensRes = parseAllergens(read('allergens'));
    if (allergensRes.warning) {
      warnings.push({ row: rowNum, field: 'allergens', reason: allergensRes.warning, severity: 'warning' });
    }

    const modJsonRaw = read('modifierGroupsJson', 'modifierGroups', 'modifiersJson');
    const modRes =
      readString(modJsonRaw) !== ''
        ? parseModifierGroupsJson(modJsonRaw, rowNum, 'modifierGroupsJson')
        : { groups: undefined, errors: [] };
    errors.push(...modRes.errors);

    if (!sku) {
      errors.push({ row: rowNum, field: 'sku', reason: 'SKU is required.', severity: 'error' });
    } else if (sku.length > RESTAURANT_IMPORT_CAPS.productSkuMax) {
      errors.push({
        row: rowNum,
        field: 'sku',
        reason: `SKU exceeds ${RESTAURANT_IMPORT_CAPS.productSkuMax} chars.`,
        severity: 'error',
      });
    } else if (seenSkus.has(skuKey)) {
      errors.push({ row: rowNum, field: 'sku', reason: `Duplicate SKU "${sku}" inside file.`, severity: 'error' });
    } else if (!updateExisting && existingSkus.has(skuKey)) {
      warnings.push({
        row: rowNum,
        field: 'sku',
        reason: `SKU "${sku}" already exists and will be skipped.`,
        severity: 'warning',
      });
    }
    if (sku) seenSkus.add(skuKey);

    if (barcode && barcode.length > RESTAURANT_IMPORT_CAPS.productBarcodeMax) {
      errors.push({
        row: rowNum,
        field: 'barcode',
        reason: `barcode exceeds ${RESTAURANT_IMPORT_CAPS.productBarcodeMax} chars.`,
        severity: 'error',
      });
    }

    if (!name) {
      errors.push({ row: rowNum, field: 'name', reason: 'Dish name is required.', severity: 'error' });
    } else if (name.length > RESTAURANT_IMPORT_CAPS.productNameMax) {
      errors.push({
        row: rowNum,
        field: 'name',
        reason: `name exceeds ${RESTAURANT_IMPORT_CAPS.productNameMax} chars.`,
        severity: 'error',
      });
    }

    if (nameMm && nameMm.length > RESTAURANT_IMPORT_CAPS.productNameMmMax) {
      errors.push({
        row: rowNum,
        field: 'nameMm',
        reason: `nameMm exceeds ${RESTAURANT_IMPORT_CAPS.productNameMmMax} chars.`,
        severity: 'error',
      });
    }

    if (!categoryName) {
      warnings.push({
        row: rowNum,
        field: 'categoryName',
        reason: 'Blank categoryName will fall back to the store’s default category.',
        severity: 'warning',
      });
    } else if (categoryName.length > RESTAURANT_IMPORT_CAPS.categoryNameMax) {
      errors.push({
        row: rowNum,
        field: 'categoryName',
        reason: `categoryName exceeds ${RESTAURANT_IMPORT_CAPS.categoryNameMax} chars.`,
        severity: 'error',
      });
    }

    if (unit.length > RESTAURANT_IMPORT_CAPS.productUnitMax) {
      errors.push({
        row: rowNum,
        field: 'unit',
        reason: `unit exceeds ${RESTAURANT_IMPORT_CAPS.productUnitMax} chars.`,
        severity: 'error',
      });
    }

    if (retailPrice === null || retailPrice < 0 || retailPrice > RESTAURANT_IMPORT_CAPS.productPriceMax) {
      errors.push({
        row: rowNum,
        field: 'retailPrice',
        reason: 'retailPrice must be a valid number >= 0.',
        severity: 'error',
      });
    }

    if (wholesalePrice === null || wholesalePrice < 0 || wholesalePrice > RESTAURANT_IMPORT_CAPS.productPriceMax) {
      errors.push({
        row: rowNum,
        field: 'wholesalePrice',
        reason: 'wholesalePrice must be a valid number >= 0.',
        severity: 'error',
      });
    }

    if (cost === null || cost < 0 || cost > RESTAURANT_IMPORT_CAPS.productPriceMax) {
      errors.push({
        row: rowNum,
        field: 'cost',
        reason: 'cost must be a valid number >= 0.',
        severity: 'error',
      });
    }

    if (stock === null || stock < 0 || stock > RESTAURANT_IMPORT_CAPS.productStockMax) {
      errors.push({
        row: rowNum,
        field: 'stock',
        reason: 'stock must be a valid number >= 0.',
        severity: 'error',
      });
    } else if (stock > 0) {
      warnings.push({
        row: rowNum,
        field: 'stock',
        reason: 'Made-to-order menu items usually keep stock=0 (track raw stock in Ingredients).',
        severity: 'warning',
      });
    }

    if (minStock === null || minStock < 0 || minStock > RESTAURANT_IMPORT_CAPS.productMinStockMax) {
      errors.push({
        row: rowNum,
        field: 'minStock',
        reason: 'minStock must be a valid number >= 0.',
        severity: 'error',
      });
    }

    if (description && description.length > RESTAURANT_IMPORT_CAPS.productDescMax) {
      errors.push({
        row: rowNum,
        field: 'description',
        reason: `description exceeds ${RESTAURANT_IMPORT_CAPS.productDescMax} chars.`,
        severity: 'error',
      });
    }

    if (stationRaw && !VALID_KITCHEN_STATIONS.includes(stationRaw as KitchenStation)) {
      errors.push({
        row: rowNum,
        field: 'station',
        reason: `Invalid station "${stationRaw}". Allowed: ${VALID_KITCHEN_STATIONS.join(', ')}.`,
        severity: 'error',
      });
    }

    if (courseRaw && !VALID_COURSES.includes(courseRaw as CourseType)) {
      errors.push({
        row: rowNum,
        field: 'course',
        reason: `Invalid course "${courseRaw}". Allowed: ${VALID_COURSES.join(', ')}.`,
        severity: 'error',
      });
    }

    if (prepVal !== undefined) {
      if (
        prepVal === null ||
        prepVal < RESTAURANT_IMPORT_CAPS.prepTimeMin ||
        prepVal > RESTAURANT_IMPORT_CAPS.prepTimeMax
      ) {
        errors.push({
          row: rowNum,
          field: 'prepTimeMinutes',
          reason: `prepTimeMinutes must be between ${RESTAURANT_IMPORT_CAPS.prepTimeMin} and ${RESTAURANT_IMPORT_CAPS.prepTimeMax}.`,
          severity: 'error',
        });
      }
    }

    if (errors.length === rowErrorsStart) {
      normalized.push({
        row: rowNum,
        sku,
        ...(barcode ? { barcode } : {}),
        name,
        ...(nameMm ? { nameMm } : {}),
        categoryName,
        unit,
        retailPrice: retailPrice!,
        wholesalePrice: wholesalePrice ?? retailPrice!,
        cost: cost ?? 0,
        stock: stock ?? 0,
        minStock: minStock ?? 0,
        ...(description ? { description } : {}),
        itemType: 'menu',
        ...(stationRaw ? { station: stationRaw as KitchenStation } : {}),
        ...(courseRaw ? { course: courseRaw as CourseType } : {}),
        ...(allergensRes.value.length > 0 ? { allergens: allergensRes.value } : {}),
        ...(typeof prepVal === 'number' ? { prepTimeMinutes: Math.round(prepVal) } : {}),
        ...(modRes.groups && modRes.groups.length > 0 ? { modifierGroups: modRes.groups } : {}),
      });
    }
  });

  return { ok: errors.length === 0, errors, warnings, normalized };
}

function validateModifiers(
  rows: RawImportRow[],
  ctx: ValidationContext,
): ValidationResult<NormalizedModifierRow> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const normalized: NormalizedModifierRow[] = [];
  const prodBySku = new Map(
    (ctx.existingProducts ?? []).map((p) => [p.sku.trim().toLowerCase(), p]),
  );
  const seenSkus = new Set<string>();

  rows.forEach((raw, idx) => {
    const rowNum = idx + 2;
    const read = createFieldReader(raw);
    const rowErrorsStart = errors.length;

    const productSku = readString(read('productSku', 'sku', 'dishSku', 'itemSku'));
    const skuKey = productSku.toLowerCase();
    const product = skuKey ? prodBySku.get(skuKey) : undefined;

    if (!productSku) {
      errors.push({ row: rowNum, field: 'productSku', reason: 'productSku is required.', severity: 'error' });
    } else if (seenSkus.has(skuKey)) {
      errors.push({
        row: rowNum,
        field: 'productSku',
        reason: `Duplicate productSku "${productSku}" — each dish must appear once (full replace).`,
        severity: 'error',
      });
    } else if (!product) {
      errors.push({
        row: rowNum,
        field: 'productSku',
        reason: `Orphan productSku "${productSku}" does not match any existing product/dish.`,
        severity: 'error',
      });
    } else if (product.itemType !== 'menu') {
      warnings.push({
        row: rowNum,
        field: 'productSku',
        reason: `"${productSku}" currently has itemType "${product.itemType ?? 'retail'}" (not "menu").`,
        severity: 'warning',
      });
    }
    if (skuKey) seenSkus.add(skuKey);

    const modRaw = read('modifierGroupsJson', 'modifierGroups', 'modifiersJson', 'json');
    if (readString(modRaw) === '') {
      warnings.push({
        row: rowNum,
        field: 'modifierGroupsJson',
        reason: 'Empty JSON will CLEAR all existing modifiers on this dish (full replace).',
        severity: 'warning',
      });
    }
    const modRes = parseModifierGroupsJson(modRaw, rowNum, 'modifierGroupsJson');
    errors.push(...modRes.errors);

    if (errors.length === rowErrorsStart && product) {
      normalized.push({
        row: rowNum,
        productSku: product.sku,
        productId: product.id,
        productName: product.name,
        modifierGroups: modRes.groups,
      });
    }
  });

  return { ok: errors.length === 0, errors, warnings, normalized };
}

function validateRecipes(
  rows: RawImportRow[],
  ctx: ValidationContext,
): ValidationResult<NormalizedRecipeRow> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const normalized: NormalizedRecipeRow[] = [];

  const prodBySku = new Map(
    (ctx.existingProducts ?? []).map((p) => [p.sku.trim().toLowerCase(), p]),
  );
  const ingBySku = new Map(
    (ctx.existingIngredients ?? []).map((i) => [i.sku.trim().toUpperCase(), i]),
  );

  const countByProduct = new Map<string, number>();
  const seenPairs = new Set<string>();

  rows.forEach((raw, idx) => {
    const rowNum = idx + 2;
    const read = createFieldReader(raw);
    const rowErrorsStart = errors.length;

    const productSku = readString(read('productSku', 'sku', 'dishSku'));
    const ingredientSku = readString(read('ingredientSku', 'ingSku', 'ingredientCode')).toUpperCase();
    const unit = readString(read('unit', 'uom'));
    const qtyPerUnit = parseFiniteNumber(read('qtyPerUnit', 'qty', 'quantity', 'amount'));

    const product = productSku ? prodBySku.get(productSku.toLowerCase()) : undefined;
    const ingredient = ingredientSku ? ingBySku.get(ingredientSku) : undefined;

    if (!productSku) {
      errors.push({ row: rowNum, field: 'productSku', reason: 'productSku is required.', severity: 'error' });
    } else if (!product) {
      errors.push({
        row: rowNum,
        field: 'productSku',
        reason: `Orphan productSku "${productSku}" not found in menu/catalog.`,
        severity: 'error',
      });
    }

    if (!ingredientSku) {
      errors.push({ row: rowNum, field: 'ingredientSku', reason: 'ingredientSku is required.', severity: 'error' });
    } else if (!ingredient) {
      errors.push({
        row: rowNum,
        field: 'ingredientSku',
        reason: `Orphan ingredientSku "${ingredientSku}" not found — pre-create ingredients first.`,
        severity: 'error',
      });
    }

    if (!unit) {
      errors.push({ row: rowNum, field: 'unit', reason: 'unit is required.', severity: 'error' });
    } else if (ingredient && unit !== ingredient.unit) {
      errors.push({
        row: rowNum,
        field: 'unit',
        reason: `Strict UoM mismatch: recipe has "${unit}" but ingredient "${ingredient.sku}" base unit is "${ingredient.unit}".`,
        severity: 'error',
      });
    }

    if (qtyPerUnit === null || qtyPerUnit <= 0) {
      errors.push({
        row: rowNum,
        field: 'qtyPerUnit',
        reason: 'qtyPerUnit must be a number strictly greater than 0.',
        severity: 'error',
      });
    }

    if (product && ingredient) {
      const pairKey = `${product.id}::${ingredient.id}`;
      if (seenPairs.has(pairKey)) {
        errors.push({
          row: rowNum,
          field: 'ingredientSku',
          reason: `Duplicate recipe line: "${ingredient.sku}" listed twice for "${product.sku}".`,
          severity: 'error',
        });
      }
      seenPairs.add(pairKey);

      const nextCount = (countByProduct.get(product.id) ?? 0) + 1;
      countByProduct.set(product.id, nextCount);
      if (nextCount > RESTAURANT_IMPORT_CAPS.maxRecipeLines) {
        errors.push({
          row: rowNum,
          field: 'productSku',
          reason: `Dish "${product.sku}" exceeds ${RESTAURANT_IMPORT_CAPS.maxRecipeLines} recipe lines (line #${nextCount}).`,
          severity: 'error',
        });
      }
    }

    if (product && product.itemType !== 'menu') {
      warnings.push({
        row: rowNum,
        field: 'productSku',
        reason: `"${product.sku}" is currently itemType "${product.itemType ?? 'retail'}" (not "menu").`,
        severity: 'warning',
      });
    }

    if (errors.length === rowErrorsStart && product && ingredient) {
      normalized.push({
        row: rowNum,
        productSku: product.sku,
        productId: product.id,
        productName: product.name,
        ingredientSku: ingredient.sku,
        ingredientId: ingredient.id,
        ingredientName: ingredient.name,
        unit: ingredient.unit,
        qtyPerUnit: qtyPerUnit!,
      });
    }
  });

  return { ok: errors.length === 0, errors, warnings, normalized };
}

/** Group validated recipe rows by target dish so updates full-replace each dish once. */
export function groupRecipesByDish(rows: NormalizedRecipeRow[]): GroupedDishRecipe[] {
  const byProd = new Map<string, GroupedDishRecipe>();
  for (const r of rows) {
    let group = byProd.get(r.productId);
    if (!group) {
      group = {
        productId: r.productId,
        productSku: r.productSku,
        productName: r.productName,
        recipe: [],
      };
      byProd.set(r.productId, group);
    }
    group.recipe.push({
      ingredientId: r.ingredientId,
      ingredientName: r.ingredientName,
      unit: r.unit,
      qtyPerUnit: r.qtyPerUnit,
    });
  }
  return Array.from(byProd.values());
}
