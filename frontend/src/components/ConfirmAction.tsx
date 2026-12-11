'use client';

import { ActionFeedback } from './ActionFeedback';
import { ModalDialog } from './ModalDialog';

interface ConfirmActionProps {
  title: string;
  description: string;
  confirmLabel: string;
  pendingLabel: string;
  pending?: boolean;
  error?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmAction({
  title, description, confirmLabel, pendingLabel, pending, error, onConfirm, onCancel,
}: ConfirmActionProps) {
  return (
    <ModalDialog title={title} onDismiss={onCancel} dismissDisabled={pending}>
      <p className="mb-4 break-words text-sm text-gray-700">{description}</p>
      {error && <ActionFeedback feedback={{ type: 'error', message: error }} />}
      <div className="mt-4 flex flex-wrap justify-end gap-3">
        <button type="button" onClick={onCancel} disabled={pending} className="min-h-11 rounded-lg border border-gray-300 px-4 font-semibold text-gray-900 hover:bg-gray-50 disabled:opacity-60">
          Cancel
        </button>
        <button type="button" onClick={onConfirm} disabled={pending} className="min-h-11 rounded-lg bg-red-700 px-4 font-semibold text-white hover:bg-red-800 disabled:opacity-60">
          {pending ? pendingLabel : confirmLabel}
        </button>
      </div>
    </ModalDialog>
  );
}
