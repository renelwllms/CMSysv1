import net from 'node:net';
import { open, readFile, rename, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const api = new URL(process.env.BREWPOINT_API_URL ?? 'https://cms-api.edgepoint.co.nz/api/');
const token = process.env.BREWPOINT_PRINT_TOKEN ?? '';
const printer = process.env.PRINTER_HOST ?? '';
const port = Number(process.env.PRINTER_PORT ?? 9100);
const width = Number(process.env.PRINTER_COLUMNS ?? 42);
const journal = resolve(process.env.PRINT_JOURNAL ?? './brewpoint-print-journal.json');

function isPrivateLanAddress(value) {
  if (net.isIP(value) !== 4) return false;
  const [first, second] = value.split('.').map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

if (api.protocol !== 'https:' || api.username || api.password || api.search || api.hash || !api.pathname.endsWith('/') ||
  !/^[\w-]{43}$/.test(token) || !isPrivateLanAddress(printer) || !Number.isInteger(port) || port < 1 || port > 65535 ||
  ![32, 42, 48].includes(width)) {
  console.error('Set a valid HTTPS BREWPOINT_API_URL, BREWPOINT_PRINT_TOKEN, private IPv4 PRINTER_HOST, and printer port and width.');
  process.exit(1);
}

async function apiPost(path, data) {
  const response = await fetch(new URL(`kitchen-print/${path}`, api), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(7000),
    redirect: 'error',
  });
  if (!response.ok) {
    const error = new Error(`Print API returned ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function savePending(data) {
  const temp = `${journal}.tmp`;
  const file = await open(temp, 'w', 0o600);
  try {
    await file.writeFile(JSON.stringify(data));
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(temp, journal);
}

async function reportPending() {
  const saved = await readFile(journal, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!saved) return;
  const { id, claimToken, result } = JSON.parse(saved);
  try {
    await apiPost(`agent/finish/${encodeURIComponent(id)}`, { claimToken, result });
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  await unlink(journal);
}

function payload(text, logo) {
  const raster = Buffer.from(logo || '', 'base64');
  const clean = text.normalize('NFKD').replace(/\p{Mark}/gu, '').replace(/[^\x20-\x7e\n]/g, '?');
  const lines = clean.split('\n').flatMap(line => {
    const chunks = [];
    while (line.length > width) {
      const space = line.lastIndexOf(' ', width);
      const end = space >= 1 ? space : width;
      chunks.push(line.slice(0, end));
      line = line.slice(end).trimStart();
    }
    return [...chunks, line];
  });
  return Buffer.concat([
    Buffer.from([0x1b, 0x40]),
    ...(raster.length === 4096 ? [Buffer.from([0x1d, 0x76, 0x30, 0, 32, 0, 128, 0]), raster] : []),
    Buffer.from(`${lines.join('\n')}\n\n\n\n`, 'ascii'),
    Buffer.from([0x1d, 0x56, 0]),
  ]);
}

function sendTicket(ticket, logo) {
  const bytes = payload(ticket, logo);
  return new Promise(resolveResult => {
    let connected = false;
    const socket = net.createConnection({ host: printer, port });
    socket.setTimeout(5000);
    socket.once('connect', () => {
      connected = true;
      socket.end(bytes);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolveResult(connected ? 'REVIEW' : 'RETRY');
    });
    socket.once('error', () => resolveResult(connected ? 'REVIEW' : 'RETRY'));
    socket.once('close', hadError => resolveResult(connected && !hadError && socket.bytesWritten === bytes.length
      ? 'PRINTED' : connected ? 'REVIEW' : 'RETRY'));
  });
}

let stopping = false;
process.once('SIGINT', () => { stopping = true; });
process.once('SIGTERM', () => { stopping = true; });

while (!stopping) {
  try {
    await reportPending();
    const { job } = await apiPost('agent/claim', {});
    if (!job) {
      await delay(3000);
      continue;
    }
    const claim = { id: job.id, claimToken: job.claimToken };
    await savePending({ ...claim, result: 'REVIEW' });
    const result = await sendTicket(job.ticket, job.logo);
    await savePending({ ...claim, result });
    await reportPending();
  } catch (error) {
    console.error(error.message);
    if (error.status === 401) {
      console.error('The print credential has expired or been replaced.');
      process.exitCode = 1;
      break;
    }
    await delay(5000);
  }
}
