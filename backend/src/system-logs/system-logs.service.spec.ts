import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { SystemLogsService } from './system-logs.service';

describe('System logs', () => {
  let directory: string;
  let logs: SystemLogsService;
  const previous = process.env.BREWPOINT_LOG_DIR;
  const deleteMany = jest.fn();
  const now = new Date();
  const today = now.toISOString().slice(0, 10);

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'brewpoint-logs-test-'));
    process.env.BREWPOINT_LOG_DIR = directory;
    deleteMany.mockReset();
    logs = new SystemLogsService({ whatsAppLog: { deleteMany } } as unknown as PrismaService);
  });

  afterEach(async () => {
    if (previous === undefined) delete process.env.BREWPOINT_LOG_DIR;
    else process.env.BREWPOINT_LOG_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  });

  it('returns sized, allowed fields without including raw process log contents', async () => {
    await writeFile(join(directory, 'backend-error-0.log'), 'private process details');
    await writeFile(join(directory, `brewpoint-backend-${today}.jsonl`), JSON.stringify({
      at: now.toISOString(), event: 'http', source: 'backend', level: 'error', status: 500,
      method: 'POST', area: '/api/orders/:id', payload: 'private payload',
    }) + '\n');
    const result = await logs.read(14, 'error', 100);
    expect(result.retentionDays).toBe(14);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({ status: 500, area: '/api/orders/:id' });
    expect(result.folderBytes).toBeGreaterThan(20);
    expect(JSON.stringify(result)).not.toContain('private');
    expect((await logs.read(14, 'info', 100)).events).toHaveLength(0);
  });

  it('persists a custom policy and only prunes owned event files and expired WhatsApp rows', async () => {
    const old = new Date(now.getTime() - 20 * 86_400_000).toISOString().slice(0, 10);
    const dateFile = join(directory, `brewpoint-frontend-${old}.jsonl`);
    const processFile = join(directory, 'frontend-error-1.log');
    await Promise.all([writeFile(dateFile, '{}'), writeFile(processFile, 'private')]);
    await logs.saveRetention(7);
    expect(await logs.retentionDays()).toBe(7);
    await logs.prune();
    await expect(stat(dateFile)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(processFile)).resolves.toBeDefined();
    expect(deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: expect.any(Date) } } });
  });
});
