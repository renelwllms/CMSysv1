import type { Instrumentation } from 'next';

export const onRequestError: Instrumentation.onRequestError = async (_error, _request, context) => {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { recordRenderError } = await import('./lib/server-render-log');
    await recordRenderError(context.routePath);
  }
};
