import { useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Plus, Trash2, X } from 'lucide-react';
import { db } from '../lib/firebase';
import type { Product, ProductVariant } from '../types/erp';

interface RetailVariantsModalProps {
  storeId: string;
  product: Product;
  onClose: () => void;
}

export function RetailVariantsModal({ storeId, product, onClose }: RetailVariantsModalProps) {
  const [variants, setVariants] = useState<ProductVariant[]>(() => product.variants ?? []);
  const [saving, setSaving] = useState(false);

  const addVariant = () => {
    setVariants((prev) => [
      ...prev,
      {
        id: `var_${Date.now().toString(36)}_${prev.length + 1}`,
        label: '',
        size: '',
        color: '',
        sku: `${product.sku}-${prev.length + 1}`,
        barcode: '',
        priceDelta: 0,
        stock: 0,
        minStock: 2,
      },
    ]);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const cleaned = variants.slice(0, 30).map((v) => ({
        ...v,
        label: (v.label || [v.size, v.color].filter(Boolean).join(' / ') || 'Variant').slice(0, 60),
        sku: (v.sku || product.sku).trim().slice(0, 64),
        barcode: v.barcode?.trim().slice(0, 64) || '',
        priceDelta: Number(v.priceDelta) || 0,
        stock: Math.max(0, Math.round(Number(v.stock) || 0)),
        minStock: Math.max(0, Math.round(Number(v.minStock) || 0)),
      }));
      await updateDoc(doc(db, 'stores', storeId, 'products', product.id), {
        variants: cleaned,
        updatedAt: serverTimestamp(),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden text-xs">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Variants · {product.name}
            </h3>
            <p className="text-[11px] text-slate-500">Manage size, color, SKU, barcode, price delta & stock.</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 max-h-[65vh] overflow-y-auto">
          {variants.length === 0 && (
            <div className="py-6 text-center text-slate-500">
              No variants added yet. Click Add Variant to define size/color options.
            </div>
          )}
          {variants.map((v, idx) => (
            <div key={v.id} className="grid grid-cols-2 sm:grid-cols-7 gap-2 items-center p-2.5 border border-slate-200 rounded-lg">
              <input
                placeholder="Size"
                value={v.size ?? ''}
                onChange={(e) =>
                  setVariants((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, size: e.target.value } : row)),
                  )
                }
                className="px-2 py-1.5 bg-slate-50 border border-slate-200 rounded"
              />
              <input
                placeholder="Color"
                value={v.color ?? ''}
                onChange={(e) =>
                  setVariants((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, color: e.target.value } : row)),
                  )
                }
                className="px-2 py-1.5 bg-slate-50 border border-slate-200 rounded"
              />
              <input
                placeholder="SKU"
                value={v.sku}
                onChange={(e) =>
                  setVariants((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, sku: e.target.value } : row)),
                  )
                }
                className="px-2 py-1.5 bg-slate-50 border border-slate-200 rounded font-mono"
              />
              <input
                placeholder="Barcode"
                value={v.barcode ?? ''}
                onChange={(e) =>
                  setVariants((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, barcode: e.target.value } : row)),
                  )
                }
                className="px-2 py-1.5 bg-slate-50 border border-slate-200 rounded font-mono"
              />
              <input
                type="number"
                placeholder="+Price"
                value={v.priceDelta}
                onChange={(e) =>
                  setVariants((prev) =>
                    prev.map((row, i) =>
                      i === idx ? { ...row, priceDelta: Number(e.target.value) || 0 } : row,
                    ),
                  )
                }
                className="px-2 py-1.5 bg-slate-50 border border-slate-200 rounded font-mono text-right"
              />
              <input
                type="number"
                min={0}
                placeholder="Stock"
                value={v.stock}
                onChange={(e) =>
                  setVariants((prev) =>
                    prev.map((row, i) =>
                      i === idx ? { ...row, stock: Math.max(0, Number(e.target.value) || 0) } : row,
                    ),
                  )
                }
                className="px-2 py-1.5 bg-slate-50 border border-slate-200 rounded font-mono text-right"
              />
              <button
                type="button"
                onClick={() => setVariants((prev) => prev.filter((_, i) => i !== idx))}
                className="p-1.5 text-slate-400 hover:text-red-600 justify-self-end cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={addVariant}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 rounded-lg hover:bg-slate-50 font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Variant
          </button>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-slate-200 rounded-lg cursor-pointer">
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-2 text-white bg-teal-700 hover:bg-teal-800 rounded-lg font-medium cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Variants'}
          </button>
        </div>
      </div>
    </div>
  );
}
