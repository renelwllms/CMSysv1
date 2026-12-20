import { constants } from 'node:fs';
import { appendFile, mkdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export async function recordRenderError(route: string) {
  const dir = resolve(process.env.BREWPOINT_LOG_DIR || join(process.cwd(), '..', 'logs'));
  const at = new Date().toISOString();
  const file = join(dir, `brewpoint-frontend-${at.slice(0, 10)}.jsonl`);
  const area = typeof route === 'string' && /^\/[a-z0-9/_-]{0,110}$/.test(route) ? route : 'Frontend';

  try {
    await mkdir(dir, { recursive: true });
    const stats = await stat(file).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if ((stats?.size ?? 0) < 1024 * 1024) {
      await appendFile(file, JSON.stringify({ at, source: 'frontend', level: 'error', event: 'render', area }) + '\n',
        { mode: 0o600, flag: constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW });
    }
  } catch {
    // Keep the original Next.js error response available if diagnostics cannot be stored.
  }
}
