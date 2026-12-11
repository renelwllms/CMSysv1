export type ActionMessage = { type: 'success' | 'error'; message: string };

export function ActionFeedback({ feedback }: { feedback: ActionMessage | null }) {
  if (!feedback) return null;
  const error = feedback.type === 'error';
  return (
    <p
      role={error ? 'alert' : 'status'}
      className={`rounded-lg px-4 py-3 text-sm ${error ? 'bg-red-50 text-red-800' : 'bg-green-50 text-green-800'}`}
    >
      {feedback.message}
    </p>
  );
}
