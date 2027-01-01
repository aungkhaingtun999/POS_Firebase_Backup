import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  OperationType,
  commitOfflineSafe,
  db,
  handleFirestoreError,
} from '../lib/firebase';
import { assertTenantScope } from '../lib/resilience';
import { computeRecipeCost } from '../lib/restaurant';
import {
  RESTAURANT_IMPORT_CAPS,
  RESTAURANT_IMPORT_HEADERS,
  groupRecipesByDish,
  validateAll,
  type RawImportRow,
  type ValidationIssue,
} from '../lib/restaurantBulkImportValidation';
import { batchImportProducts, type ProductImportRow } from './erpAdvancedService';
import type { Category, Ingredient, Product } from '../types/erp';

export { RESTAURANT_IMPORT_HEADERS, validateAll };
export type {
  RawImportRow,
  RestaurantImportType,
  ValidationContext,
  ValidationIssue,
  ValidationResult,
} from '../lib/restaurantBulkImportValidation';

const BATCH_CHUNK_SIZE = 120;

function subCol(storeId: string, name: string) {
  return collection(db, 'stores', assertTenantScope(storeId), name);
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

function throwIfInvalid(errors: ValidationIssue[], label: string): void {
  if (errors.length === 0) return;
  const first = errors[0];
  throw new Error(
    `${label} validation failed (${errors.length} error${errors.length === 1 ? '' : 's'}). Row ${first.row} [${first.field}]: ${first.reason}`,
  );
}

export interface IngredientBulkImportResult {
  created: number;
  updated: number;
  skipped: number;
}

export interface MenuBulkImportResult {
  created: number;
  updated: number;
  skipped: number;
}

export interface ModifierBulkImportResult {
  updated: number;
}

export interface RecipeBulkImportResult {
  dishesUpdated: number;
  recipeLinesWritten: number;
}

/**
 * Bulk import raw ingredients into `stores/{storeId}/ingredients`.
 * - Reuses shared `validateAll(rows, 'ingredients')`
 * - Auto-uppercases SKU and upserts by SKU when `updateExisting` is true
 * - Chunked writeBatch commits stay safely under Firestore's 500-op limit
 */
export async function importIngredients(params: {
  storeId: string;
  rows: RawImportRow[];
  existingIngredients: Ingredient[];
  updateExisting?: boolean;
}): Promise<IngredientBulkImportResult> {
  const cleanStoreId = assertTenantScope(params.storeId);
  const updateExisting = params.updateExisting !== false;

  const check = validateAll(params.rows, 'ingredients', {
    existingIngredients: params.existingIngredients,
    updateExisting,
  });
  throwIfInvalid(check.errors, 'Ingredients');

  const existingBySku = new Map(
    params.existingIngredients.map((ing) => [ing.sku.trim().toUpperCase(), ing]),
  );

  let created = 0;
  let updated = 0;
  let skipped = 0;
  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [];

  for (const row of check.normalized) {
    const skuUpper = row.sku.toUpperCase().slice(0, RESTAURANT_IMPORT_CAPS.ingredientSkuMax);
    const existing = existingBySku.get(skuUpper);

    if (existing) {
      if (!updateExisting) {
        skipped += 1;
        continue;
      }
      updated += 1;
      const ref = doc(subCol(cleanStoreId, 'ingredients'), existing.id);
      const upd = stripUndefined({
        sku: skuUpper,
        name: row.name.slice(0, RESTAURANT_IMPORT_CAPS.ingredientNameMax),
        nameMm: row.nameMm?.slice(0, RESTAURANT_IMPORT_CAPS.ingredientNameMmMax),
        unit: row.unit.slice(0, RESTAURANT_IMPORT_CAPS.ingredientUnitMax),
        stock: row.stock,
        minStock: row.minStock,
        unitCost: row.unitCost,
        supplierName: row.supplierName?.slice(0, RESTAURANT_IMPORT_CAPS.ingredientSupplierMax),
        category: row.category?.slice(0, RESTAURANT_IMPORT_CAPS.ingredientCategoryMax),
        isActive: row.isActive,
        updatedAt: serverTimestamp(),
      });
      ops.push((b) => b.update(ref, upd));
    } else {
      created += 1;
      const ref = doc(subCol(cleanStoreId, 'ingredients'));
      const payload = stripUndefined({
        ownerId: cleanStoreId,
        sku: skuUpper,
        name: row.name.slice(0, RESTAURANT_IMPORT_CAPS.ingredientNameMax),
        nameMm: row.nameMm?.slice(0, RESTAURANT_IMPORT_CAPS.ingredientNameMmMax),
        unit: row.unit.slice(0, RESTAURANT_IMPORT_CAPS.ingredientUnitMax),
        stock: row.stock,
        minStock: row.minStock,
        unitCost: row.unitCost,
        supplierName: row.supplierName?.slice(0, RESTAURANT_IMPORT_CAPS.ingredientSupplierMax),
        category: row.category?.slice(0, RESTAURANT_IMPORT_CAPS.ingredientCategoryMax),
        isActive: row.isActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      ops.push((b) => b.set(ref, payload));
    }
  }

  try {
    for (let i = 0; i < ops.length; i += BATCH_CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const apply of ops.slice(i, i + BATCH_CHUNK_SIZE)) apply(batch);
      await commitOfflineSafe(
        batch.commit(),
        `Bulk import ingredients (${i + 1}–${Math.min(ops.length, i + BATCH_CHUNK_SIZE)})`,
      );
    }
    return { created, updated, skipped };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${cleanStoreId}/ingredients`);
  }
}

/**
 * Bulk import restaurant menu dishes by extending `batchImportProducts`.
 * Forces `itemType: 'menu'` and maps `station`, `course`, `allergens`,
 * `prepTimeMinutes`, `nameMm`, and optional `modifierGroups`.
 */
export async function importMenuItems(params: {
  storeId: string;
  rows: RawImportRow[];
  existingProducts: Product[];
  categories: Category[];
  warehouseId: string;
  updateExisting?: boolean;
}): Promise<MenuBulkImportResult> {
  const cleanStoreId = assertTenantScope(params.storeId);
  const updateExisting = params.updateExisting !== false;

  const check = validateAll(params.rows, 'menu', {
    existingProducts: params.existingProducts,
    updateExisting,
  });
  throwIfInvalid(check.errors, 'Menu');

  const productRows: ProductImportRow[] = check.normalized.map((r) => ({
    sku: r.sku,
    barcode: r.barcode,
    name: r.name,
    nameMm: r.nameMm,
    categoryName: r.categoryName,
    unit: r.unit,
    retailPrice: r.retailPrice,
    wholesalePrice: r.wholesalePrice,
    cost: r.cost,
    stock: r.stock,
    minStock: r.minStock,
    description: r.description,
    itemType: 'menu',
    station: r.station,
    course: r.course,
    allergens: r.allergens,
    prepTimeMinutes: r.prepTimeMinutes,
    modifierGroups: r.modifierGroups,
  }));

  return batchImportProducts({
    storeId: cleanStoreId,
    rows: productRows,
    existingProducts: params.existingProducts,
    categories: params.categories,
    warehouseId: params.warehouseId,
    updateExisting,
  });
}

/**
 * Full-replace `modifierGroups` on matching menu items.
 * Enforces max 10 modifier groups per dish and max 12 options per group.
 */
export async function importModifiers(params: {
  storeId: string;
  rows: RawImportRow[];
  existingProducts: Product[];
}): Promise<ModifierBulkImportResult> {
  const cleanStoreId = assertTenantScope(params.storeId);
  const check = validateAll(params.rows, 'modifiers', {
    existingProducts: params.existingProducts,
  });
  throwIfInvalid(check.errors, 'Modifiers');

  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = check.normalized.map((row) => {
    const ref = doc(subCol(cleanStoreId, 'products'), row.productId);
    const trimmedGroups = row.modifierGroups
      .slice(0, RESTAURANT_IMPORT_CAPS.maxModifierGroups)
      .map((g) => ({
        ...g,
        options: g.options.slice(0, RESTAURANT_IMPORT_CAPS.maxModifierOptions),
      }));
    return (b) =>
      b.update(ref, {
        modifierGroups: trimmedGroups,
        updatedAt: serverTimestamp(),
      });
  });

  try {
    for (let i = 0; i < ops.length; i += BATCH_CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const apply of ops.slice(i, i + BATCH_CHUNK_SIZE)) apply(batch);
      await commitOfflineSafe(
        batch.commit(),
        `Bulk import modifiers (${i + 1}–${Math.min(ops.length, i + BATCH_CHUNK_SIZE)})`,
      );
    }
    return { updated: ops.length };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${cleanStoreId}/products`);
  }
}

/**
 * Full-replace `recipe` array on matching dishes and recompute `lastCost` via `computeRecipeCost`.
 * Rejects orphan SKUs, strict UoM mismatches, qtyPerUnit <= 0, and dishes exceeding 25 recipe lines.
 */
export async function importRecipes(params: {
  storeId: string;
  rows: RawImportRow[];
  existingProducts: Product[];
  existingIngredients: Ingredient[];
}): Promise<RecipeBulkImportResult> {
  const cleanStoreId = assertTenantScope(params.storeId);
  const check = validateAll(params.rows, 'recipes', {
    existingProducts: params.existingProducts,
    existingIngredients: params.existingIngredients,
  });
  throwIfInvalid(check.errors, 'Recipes');

  const grouped = groupRecipesByDish(check.normalized);
  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = grouped.map((dish) => {
    const ref = doc(subCol(cleanStoreId, 'products'), dish.productId);
    const safeRecipe = dish.recipe.slice(0, RESTAURANT_IMPORT_CAPS.maxRecipeLines);
    const nextCost = computeRecipeCost(
      { recipe: safeRecipe, lastCost: 0 } as Product,
      params.existingIngredients,
    );
    return (b) =>
      b.update(ref, {
        recipe: safeRecipe,
        lastCost: nextCost,
        updatedAt: serverTimestamp(),
      });
  });

  try {
    for (let i = 0; i < ops.length; i += BATCH_CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const apply of ops.slice(i, i + BATCH_CHUNK_SIZE)) apply(batch);
      await commitOfflineSafe(
        batch.commit(),
        `Bulk import recipes (${i + 1}–${Math.min(ops.length, i + BATCH_CHUNK_SIZE)})`,
      );
    }
    return {
      dishesUpdated: grouped.length,
      recipeLinesWritten: check.normalized.length,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${cleanStoreId}/products`);
  }
}
