interface OrderQueueFeedbackProps {
  label: string;
  updatedAt: Date | null;
  hasError: boolean;
  isRefreshing: boolean;
  onRetry: () => void;
}

export function OrderQueueFeedback({ label, updatedAt, hasError, isRefreshing, onRetry }: OrderQueueFeedbackProps) {
  if (!hasError) {
    return updatedAt ? null : (
      <p role="status" className="rounded-lg border border-gray-200 bg-white p-4 text-gray-700">
        Loading {label}…
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950">
      <div role="alert">
        <p className="font-semibold">
          {updatedAt ? `Couldn't refresh ${label}.` : `Couldn't load ${label}.`}
        </p>
        {updatedAt && (
          <p className="text-sm">
            Showing the last successful update at{' '}
            <time dateTime={updatedAt.toISOString()}>{updatedAt.toLocaleTimeString()}</time>.
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onRetry}
        disabled={isRefreshing}
        className="min-h-11 rounded-lg border border-amber-800 px-4 text-sm font-semibold hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800 disabled:opacity-60"
      >
        {isRefreshing ? 'Retrying…' : 'Retry'}
      </button>
    </div>
  );
}
