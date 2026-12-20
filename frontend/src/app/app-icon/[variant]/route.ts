import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { appIconRevision, appIconVariants } from '@/lib/app-icons';

const maxIconBytes = 5 * 1024 * 1024;
const api = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';

async function getConfiguredIcon(revision: string | null) {
  const settings = await fetch(`${api}/settings`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
  if (!settings.ok) return null;
  const { appIconUrl } = await settings.json();
  if (typeof appIconUrl !== 'string' || !appIconUrl.startsWith('/uploads/settings/') ||
      appIconRevision(appIconUrl) !== revision) return null;

  const origin = new URL(api).origin;
  const url = new URL(appIconUrl, origin);
  if (url.origin !== origin || !url.pathname.startsWith('/uploads/settings/') || url.search || url.hash) return null;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000), next: { revalidate: 300 } });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxIconBytes) return null;

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, total);
    total += value.byteLength;
    if (total > maxIconBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(Buffer.from(value));
  }
}

export async function GET(request: Request, context: { params: Promise<{ variant: string }> }) {
  const { variant } = await context.params;
  if (!Object.hasOwn(appIconVariants, variant)) return new Response(null, { status: 404 });
  const { size, scale, file } = appIconVariants[variant as keyof typeof appIconVariants];

  try {
    const icon = await getConfiguredIcon(new URL(request.url).searchParams.get('v'));
    if (icon) {
      const margin = Math.ceil(size * (1 - scale) / 2);
      const inner = size - 2 * margin;
      const png = await sharp(icon, { limitInputPixels: 16_000_000 }).rotate()
        .resize(inner, inner, { fit: 'contain', background: '#ffffff' })
        .extend({ top: margin, right: margin, bottom: margin, left: margin, background: '#ffffff' })
        .png().toBuffer();
      return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' } });
    }
  } catch {
    // Keep the web app installable when the uploaded icon is unavailable or invalid.
  }
  const fallback = await readFile(path.join(process.cwd(), 'public', 'icons', file));
  return new Response(new Uint8Array(fallback), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } });
}
