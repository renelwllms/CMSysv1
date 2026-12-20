import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { appendFile, mkdir, open, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';

export const defaultRetentionDays = 14;
const dayMs = 86_400_000;
const dailyLimit = 1024 * 1024;
const filePattern = /^brewpoint-(backend|frontend)-(\d{4}-\d{2}-\d{2})\.jsonl$/;

type EventInput = {
  source: 'backend' | 'frontend';
  level: 'info' | 'warn' | 'error';
  event: 'http' | 'service' | 'retention' | 'render';
  area?: string;
  method?: string;
  status?: number;
  durationMs?: number;
  requestId?: string;
};
type SystemEvent = EventInput & { at: string };

function safeEvent(value: unknown): SystemEvent | null {
  if (!value || typeof value !== 'object') return null;
  const entry = value as Record<string, unknown>;
  if (typeof entry.at !== 'string' || !Number.isFinite(Date.parse(entry.at)) ||
    (entry.source !== 'backend' && entry.source !== 'frontend') ||
    (entry.level !== 'info' && entry.level !== 'warn' && entry.level !== 'error') ||
    (entry.event !== 'http' && entry.event !== 'service' && entry.event !== 'retention' && entry.event !== 'render')) return null;

  const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
  return {
    at: new Date(entry.at).toISOString(),
    source: entry.source,
    level: entry.level,
    event: entry.event,
    area: typeof entry.area === 'string' && /^(?:[A-Za-z]{1,45}|\/?[a-z][a-z0-9:/_-]{0,110})$/.test(entry.area) ? entry.area : undefined,
    method: typeof entry.method === 'string' && /^(GET|POST|PATCH|PUT|DELETE|HEAD|OPTIONS)$/.test(entry.method) ? entry.method : undefined,
    requestId: typeof entry.requestId === 'string' && /^[a-f0-9-]{36}$/.test(entry.requestId) ? entry.requestId : undefined,
    status: number(entry.status),
    durationMs: number(entry.durationMs),
  };
}

@Injectable()
export class SystemLogsService {
  private readonly dir = resolve(process.env.BREWPOINT_LOG_DIR || join(process.cwd(), '..', 'logs'));
  private readonly logger = new Logger(SystemLogsService.name);
  private readonly policy = join(this.dir, 'brewpoint-retention.json');
  private writeQueue = Promise.resolve();
  private queued = 0;
  private seenDay = '';
  private bytesWritten = 0;

  constructor(private readonly prisma: PrismaService) {}

  async retentionDays() {
    try {
      const value = JSON.parse(await readFile(this.policy, 'utf8'))?.days;
      return Number.isInteger(value) && value >= 1 && value <= 90 ? value : defaultRetentionDays;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultRetentionDays;
      if (error instanceof SyntaxError) return defaultRetentionDays;
      throw error;
    }
  }

  async saveRetention(days: number) {
    await mkdir(this.dir, { recursive: true });
    const temporary = this.policy + '.' + randomUUID();
    await writeFile(temporary, JSON.stringify({ days }) + '\n', { flag: 'wx', mode: 0o600 });
    try {
      await rename(temporary, this.policy);
    } finally {
      await unlink(temporary).catch(() => {});
    }
    this.record({ source: 'backend', level: 'info', event: 'retention' });
    return { retentionDays: days };
  }

  record(input: EventInput) {
    if (this.queued >= 128) return;
    const event = safeEvent({ ...input, at: new Date().toISOString() });
    if (!event) return;
    this.queued += 1;
    this.writeQueue = this.writeQueue.then(async () => {
      const day = event.at.slice(0, 10);
      const file = join(this.dir, `brewpoint-${event.source}-${day}.jsonl`);
      if (day !== this.seenDay) {
        await mkdir(this.dir, { recursive: true });
        const existing = await stat(file).catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        this.seenDay = day;
        this.bytesWritten = existing?.size ?? 0;
      }
      const line = JSON.stringify(event) + '\n';
      const budget = event.level === 'error' ? dailyLimit : event.level === 'warn' ? dailyLimit - 128 * 1024 : dailyLimit - 256 * 1024;
      if (this.bytesWritten + Buffer.byteLength(line) > budget) return;
      await appendFile(file, line, { mode: 0o600, flag: constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW });
      this.bytesWritten += Buffer.byteLength(line);
    }).catch(() => {
      // Log storage must never hold up order processing or recursively log failures.
    }).finally(() => { this.queued -= 1; });
  }

  async attention() {
    const now = Date.now();
    const [delayedEmails, printReview, printer] = await Promise.all([
      this.prisma.contactRequest.count({ where: {
        sentAt: null,
        OR: [{ attempts: { gte: 3 } }, { createdAt: { lt: new Date(now - 15 * 60_000) } }],
      } }),
      this.prisma.kitchenPrintJob.count({ where: {
        state: 'REVIEW', createdAt: { gte: new Date(now - dayMs) },
      } }),
      this.prisma.kitchenPrinter.findUnique({ where: { id: 1 }, select: { enabled: true, lastSeenAt: true } }),
    ]);
    return {
      delayedEmails,
      printReview,
      printerOffline: Boolean(printer?.enabled &&
        (!printer.lastSeenAt || printer.lastSeenAt.getTime() < now - 3 * 60_000)),
    };
  }

  async read(days: number, level: string, limit: number) {
    const retentionDays = await this.retentionDays();
    const cutoff = Date.now() - Math.min(days, retentionDays) * dayMs;
    const entries = await this.folderEntries(this.dir);
    const byDay = new Map<string, string[]>();
    for (const entry of entries) {
      const match = entry.isFile() && filePattern.exec(entry.name);
      if (!match || Date.parse(match[2]) + dayMs <= cutoff) continue;
      const list = byDay.get(match[2]) ?? [];
      list.push(entry.name);
      byDay.set(match[2], list);
    }
    const events: SystemEvent[] = [];
    for (const day of [...byDay.keys()].sort().reverse()) {
      const groups = await Promise.all(byDay.get(day)!.map(file => this.readFileTail(file)));
      events.push(...groups.flat()
        .filter(event => Date.parse(event.at) >= cutoff && (level === 'all' || event.level === level))
        .sort((a, b) => b.at.localeCompare(a.at)));
      if (events.length > limit) break;
    }
    return { retentionDays, folderBytes: await this.folderBytes(this.dir), events: events.slice(0, limit), truncated: events.length > limit };
  }

  private async readFileTail(name: string) {
    const handle = await open(join(this.dir, name), constants.O_RDONLY | constants.O_NOFOLLOW)
      .catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (!handle) return [];
    try {
      const { size } = await handle.stat();
      const buffer = Buffer.alloc(Math.min(size, dailyLimit));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, Math.max(0, size - buffer.length));
      const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n');
      if (size > buffer.length) lines.shift();
      return lines.flatMap(line => {
        try {
          const event = safeEvent(JSON.parse(line));
          return event ? [event] : [];
        } catch { return []; }
      });
    } finally {
      await handle.close();
    }
  }

  private async folderEntries(dir: string) {
    return readdir(dir, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
  }

  private async folderBytes(dir: string): Promise<number> {
    let total = 0;
    for (const entry of await this.folderEntries(dir)) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) total += await this.folderBytes(file);
      else if (entry.isFile()) {
        total += (await stat(file).catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        }))?.size ?? 0;
      }
    }
    return total;
  }

  @Cron('42 3 * * *', { timeZone: 'Pacific/Auckland' })
  async prune() {
    try {
      const cutoff = Date.now() - await this.retentionDays() * dayMs;
      for (const entry of await this.folderEntries(this.dir)) {
        const match = entry.isFile() && filePattern.exec(entry.name);
        if (match && Date.parse(match[2]) + dayMs <= cutoff) {
          await unlink(join(this.dir, entry.name)).catch(error => { if (error.code !== 'ENOENT') throw error; });
        }
      }
      await this.prisma.whatsAppLog.deleteMany({ where: { createdAt: { lt: new Date(cutoff) } } });
    } catch {
      this.logger.error('Could not apply the diagnostic retention policy');
    }
  }
}
