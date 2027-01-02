import { useState, type ReactNode } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import { DEFAULT_UNDO_DURATION_MS, useUndoToast } from '../hooks/useUndoToast';

export interface RiskConfirmButtonProps {
  /** 'safe' = immediate 1-click action. 'danger' / 'warning' = single-step confirm modal + optional 5s Undo toast. */
  variant: 'safe' | 'danger' | 'warning';
  onAction: () => void | Promise<void>;
  confirmTitle?: string;
  confirmMessage?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Enables a 5s Undo toast when `onUndo` is provided after the action succeeds. */
  undoable?: boolean;
  undoMessage?: string;
  undoLabel?: string;
  undoDurationMs?: number;
  onUndo?: () => void | Promise<void>;
  /** Optional predicate to skip confirmation dynamically (e.g., when cart is empty). */
  shouldConfirm?: () => boolean;
  disabled?: boolean;
  busy?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}

/**
 * Shared risk-based action button wrapper:
 * - Reversible (`variant="safe"`): 1-click execution, no confirm modal.
 * - Destructive / full-replace (`variant="danger" | "warning"`): opens ConfirmDialog,
 *   then triggers a 5-second Undo toast when `undoable` and `onUndo` are supplied.
 */
export function RiskConfirmButton({
  variant,
  onAction,
  confirmTitle = 'Confirm action',
  confirmMessage = 'Are you sure you want to continue?',
  confirmLabel,
  cancelLabel = 'Cancel',
  undoable = false,
  undoMessage = 'Action completed.',
  undoLabel = 'Undo',
  undoDurationMs = DEFAULT_UNDO_DURATION_MS,
  onUndo,
  shouldConfirm,
  disabled = false,
  busy = false,
  title,
  ariaLabel,
  className = '',
  children,
}: RiskConfirmButtonProps) {
  const { showUndoToast } = useUndoToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [running, setRunning] = useState(false);

  const executeAction = async () => {
    setRunning(true);
    try {
      await onAction();
      setConfirmOpen(false);
      if (undoable && onUndo) {
        showUndoToast({
          message: undoMessage,
          undoLabel,
          durationMs: undoDurationMs,
          onUndo,
        });
      }
    } finally {
      setRunning(false);
    }
  };

  const handleClick = () => {
    if (disabled || busy || running) return;
    const needsConfirm = variant !== 'safe' && (shouldConfirm ? shouldConfirm() : true);
    if (!needsConfirm) {
      void executeAction();
      return;
    }
    setConfirmOpen(true);
  };

  return (
    <>
      <button
        type="button"
        disabled={disabled || busy || running}
        onClick={handleClick}
        title={title}
        aria-label={ariaLabel}
        className={className}
      >
        {children}
      </button>

      {confirmOpen && (
        <ConfirmDialog
          open={confirmOpen}
          title={confirmTitle}
          message={confirmMessage}
          confirmLabel={confirmLabel ?? (variant === 'danger' ? 'Delete / Confirm' : 'Confirm')}
          cancelLabel={cancelLabel}
          variant={variant === 'danger' ? 'danger' : 'warning'}
          busy={running}
          onConfirm={executeAction}
          onCancel={() => {
            if (!running) setConfirmOpen(false);
          }}
        />
      )}
    </>
  );
}
