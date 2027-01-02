import { formatMoney } from './format';
import type { CurrencyCode, KitchenOrder, RestaurantTable, TableStatus } from '../types/erp';

export type TableTransitionSource =
  | 'manual'
  | 'order_opened'
  | 'bill_settled'
  | 'order_voided'
  | 'table_transfer'
  | 'table_merge';

export type TableTransitionErrorCode =
  | 'UNPAID_BILL'
  | 'CLEANING_MUST_FREE_FIRST'
  | 'ORDER_REQUIRED_FOR_OCCUPIED'
  | 'TABLE_ALREADY_OCCUPIED'
  | 'RESERVED_MUST_FREE_FIRST'
  | 'INVALID_TRANSITION';

export interface TableTransitionInput {
  from: TableStatus;
  to: TableStatus;
  activeOrder?: KitchenOrder | null;
  source?: TableTransitionSource;
  currency?: CurrencyCode;
}

export type TableTransitionResult =
  | { ok: true; clearOrder: boolean }
  | {
      ok: false;
      code: TableTransitionErrorCode;
      reason: string;
      unpaidAmount?: number;
    };

/**
 * Thrown by service-layer guards when a table status change violates the dining POS state machine.
 */
export class TableTransitionError extends Error {
  readonly code: TableTransitionErrorCode;
  readonly unpaidAmount?: number;

  constructor(message: string, code: TableTransitionErrorCode, unpaidAmount?: number) {
    super(message);
    this.name = 'TableTransitionError';
    this.code = code;
    this.unpaidAmount = unpaidAmount;
  }
}

/**
 * Returns the remaining unpaid integer balance for an order/bill.
 * Cancelled, voided, and fully paid orders always return 0.
 */
export function getOrderUnpaidAmount(order: KitchenOrder | null | undefined): number {
  if (!order) return 0;
  if (
    order.status === 'cancelled' ||
    order.paidStatus === 'paid' ||
    order.paidStatus === 'voided'
  ) {
    return 0;
  }
  const total = Math.round(Number(order.total) || 0);
  const paid = Math.round(Number(order.paidAmount) || 0);
  return Math.max(0, total - paid);
}

/**
 * Determines whether an order/bill is still open and unsettled.
 * Table status and bill payment status are intentionally tracked separately.
 */
export function isOrderOpenAndUnpaid(order: KitchenOrder | null | undefined): boolean {
  if (!order) return false;
  if (order.status === 'cancelled') return false;
  return order.paidStatus === 'unpaid' || order.paidStatus === 'partial';
}

/**
 * Resolves the active/open bill associated with a table (preferring `activeOrderId`,
 * falling back to any open unpaid/partial order referencing `table.id` to prevent orphan bills).
 */
export function findActiveTableOrder(
  table: RestaurantTable | null | undefined,
  orders: KitchenOrder[],
): KitchenOrder | null {
  if (!table) return null;
  if (table.activeOrderId) {
    const linked = orders.find((o) => o.id === table.activeOrderId);
    if (linked && linked.status !== 'cancelled' && linked.paidStatus !== 'voided') {
      return linked;
    }
  }
  return (
    orders.find(
      (o) =>
        o.tableId === table.id &&
        o.status !== 'cancelled' &&
        (o.paidStatus === 'unpaid' || o.paidStatus === 'partial'),
    ) ?? null
  );
}

/**
 * Authoritative dining table state machine shared by UI and Firestore service layer.
 *
 * Allowed transitions:
 * - Free     → Occupied  (only when an order is opened / transferred / merged)
 * - Free     → Reserved  (manual reservation)
 * - Reserved → Occupied  (guest arrives / order opened)
 * - Reserved → Free      (cancel reservation, provided no unpaid order exists)
 * - Occupied → Cleaning  (only after bill is settled/paid, voided, or no open bill)
 * - Occupied → Free      (only after bill is settled/paid, voided, transferred, or merged)
 * - Cleaning → Free      (manual "Mark Clean")
 *
 * Explicitly rejected:
 * - Occupied (unpaid) → Free | Cleaning | Reserved
 * - Cleaning → Occupied | Reserved directly (must pass through Free first)
 * - Manual Free/Reserved → Occupied without opening an order
 */
export function validateTableTransition(input: TableTransitionInput): TableTransitionResult {
  const { from, to, activeOrder = null, source = 'manual', currency = 'MMK' } = input;
  const openUnpaid = isOrderOpenAndUnpaid(activeOrder);
  const unpaidAmount = getOrderUnpaidAmount(activeOrder);

  if (from === to) {
    if (source === 'order_opened' && from === 'occupied' && openUnpaid) {
      return {
        ok: false,
        code: 'TABLE_ALREADY_OCCUPIED',
        unpaidAmount,
        reason: `Table already has an open bill (Unpaid: ${formatMoney(unpaidAmount, currency)}). Add items to the existing order instead.`,
      };
    }
    return { ok: true, clearOrder: false };
  }

  // Hard rule: An occupied table with an unpaid/open bill cannot change status manually.
  if (
    from === 'occupied' &&
    openUnpaid &&
    source !== 'bill_settled' &&
    source !== 'order_voided' &&
    source !== 'table_transfer' &&
    source !== 'table_merge'
  ) {
    return {
      ok: false,
      code: 'UNPAID_BILL',
      unpaidAmount,
      reason: `Settle the bill first (Unpaid: ${formatMoney(unpaidAmount, currency)})`,
    };
  }

  // Hard rule: Cleaning must always return to Free before seating or reserving again.
  if (from === 'cleaning') {
    if (to === 'free') {
      return { ok: true, clearOrder: true };
    }
    return {
      ok: false,
      code: 'CLEANING_MUST_FREE_FIRST',
      reason:
        to === 'occupied'
          ? 'Cannot move Cleaning → Occupied directly. Mark the table Clean (Free) first.'
          : 'Cannot reserve a table while Cleaning. Mark it Clean (Free) first.',
    };
  }

  if (from === 'free') {
    if (to === 'reserved') {
      return { ok: true, clearOrder: true };
    }
    if (to === 'occupied') {
      if (source === 'order_opened' || source === 'table_transfer' || source === 'table_merge') {
        return { ok: true, clearOrder: false };
      }
      return {
        ok: false,
        code: 'ORDER_REQUIRED_FOR_OCCUPIED',
        reason: 'Open a table order to switch a Free table to Occupied.',
      };
    }
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      reason: 'A Free table cannot move directly to Cleaning.',
    };
  }

  if (from === 'reserved') {
    if (to === 'free') {
      if (openUnpaid) {
        return {
          ok: false,
          code: 'UNPAID_BILL',
          unpaidAmount,
          reason: `Settle the bill first (Unpaid: ${formatMoney(unpaidAmount, currency)})`,
        };
      }
      return { ok: true, clearOrder: true };
    }
    if (to === 'occupied') {
      if (source === 'order_opened' || source === 'table_transfer' || source === 'table_merge') {
        return { ok: true, clearOrder: false };
      }
      return {
        ok: false,
        code: 'ORDER_REQUIRED_FOR_OCCUPIED',
        reason: 'Open a table order when reserved guests arrive.',
      };
    }
    return {
      ok: false,
      code: 'RESERVED_MUST_FREE_FIRST',
      reason: 'Release the reservation to Free before marking the table Cleaning.',
    };
  }

  // from === 'occupied' (here openUnpaid is guaranteed false, OR source is a settlement/void/transfer/merge)
  if (from === 'occupied') {
    if (to === 'cleaning') {
      return { ok: true, clearOrder: true };
    }
    if (to === 'free') {
      if (
        source === 'bill_settled' ||
        source === 'order_voided' ||
        source === 'table_transfer' ||
        source === 'table_merge' ||
        !activeOrder ||
        activeOrder.paidStatus === 'paid' ||
        activeOrder.paidStatus === 'voided' ||
        activeOrder.status === 'cancelled'
      ) {
        return { ok: true, clearOrder: true };
      }
      return {
        ok: false,
        code: 'UNPAID_BILL',
        unpaidAmount,
        reason: `Settle the bill first (Unpaid: ${formatMoney(unpaidAmount, currency)})`,
      };
    }
    if (to === 'reserved') {
      return {
        ok: false,
        code: 'INVALID_TRANSITION',
        reason: 'Move an Occupied table through Cleaning and Free before reserving it.',
      };
    }
  }

  return {
    ok: false,
    code: 'INVALID_TRANSITION',
    reason: `Invalid table status transition (${from} → ${to}).`,
  };
}

/**
 * Computes manual transition validity for all 4 table statuses so the UI can disable
 * invalid buttons and surface the exact reason from the shared state machine.
 */
export function getManualTableTransitions(
  table: RestaurantTable,
  activeOrder: KitchenOrder | null,
  currency: CurrencyCode = 'MMK',
): Record<TableStatus, TableTransitionResult> {
  const statuses: TableStatus[] = ['free', 'occupied', 'cleaning', 'reserved'];
  const map = {} as Record<TableStatus, TableTransitionResult>;
  for (const to of statuses) {
    map[to] = validateTableTransition({
      from: table.status,
      to,
      activeOrder,
      source: 'manual',
      currency,
    });
  }
  return map;
}
