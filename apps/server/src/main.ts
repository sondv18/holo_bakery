// SPDX-License-Identifier: GPL-3.0-or-later
// Điểm vào server. Biến môi trường:
//   BK_DATA_DIR   thư mục dữ liệu (mặc định %LOCALAPPDATA%\BakeryHoloAI\data)
//   BK_PORT       cổng (mặc định 48310; chạy trên máy: bận thì tự tìm cổng kế tiếp)
//   BK_WEB_DIR    thư mục giao diện đã build
//   BK_SECRET     khóa bí mật mã hóa thông tin nhạy cảm (bỏ trống: tự sinh file secret.key trong thư mục dữ liệu)
//   BK_ALLOW_LAN  1 = chạy trên máy nhưng cho máy khác trong mạng LAN truy cập (lắng nghe 0.0.0.0)
// Chế độ máy chủ (VPS, truy cập qua tên miền):
//   BK_MODE=server
//   BK_PUBLIC_HOSTS     tên miền, cách nhau dấu phẩy (bắt buộc), vd. tiem.example.vn
//   BK_HOST             địa chỉ lắng nghe (mặc định 0.0.0.0)
//   BK_SECURE_COOKIE    1 (mặc định) = cookie chỉ qua HTTPS; 0 khi thử bằng http
//   BK_TRUST_PROXY      IP/dải proxy tin cậy (mặc định loopback,uniquelocal)
//   BK_SETUP_TOKEN      mã khởi tạo lần đầu (bỏ trống: tự sinh, in ra nhật ký + file setup-token.txt)
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Db, LATEST_SCHEMA } from './db/database.ts';
import { backupOptions, createBackup, scheduleDailyBackup, localDay } from './core/backup.ts';
import { scheduleDailyOrdersExcel } from './app/ordersExcel.ts';
import { AppContext, type ServerOptions } from './core/context.ts';
import { loadMasterKey } from './core/crypto.ts';
import { randomToken } from './core/ids.ts';
import { buildApp } from './http/app.ts';
import { isSetupDone } from './app/auth.ts';
import { resetPasswordCli } from './app/recovery.ts';
import { cleanUpdates } from './app/selfUpdate.ts';

declare const __APP_VERSION__: string;
const VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0-dev';

function defaultDataDir(): string {
  const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'BakeryHoloAI', 'data');
}

async function portFree(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, host);
  });
}

function serverOptions(dataDir: string, setupDone: boolean): ServerOptions | null {
  if ((process.env.BK_MODE ?? '').toLowerCase() !== 'server') return null;
  const allowedHosts = (process.env.BK_PUBLIC_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[:/].*$/, ''))
    .filter(Boolean);
  if (!allowedHosts.length) {
    console.error('BK_MODE=server cần BK_PUBLIC_HOSTS (tên miền truy cập), vd. BK_PUBLIC_HOSTS=quan.example.vn');
    process.exit(2);
  }
  const tokenFile = path.join(dataDir, 'setup-token.txt');
  let setupToken = (process.env.BK_SETUP_TOKEN ?? '').trim();
  if (setupDone) fs.rmSync(tokenFile, { force: true });
  else if (!setupToken) {
    try {
      setupToken = fs.readFileSync(tokenFile, 'utf8').trim();
    } catch {
      setupToken = randomToken(9);
      fs.writeFileSync(tokenFile, setupToken, { mode: 0o600 });
    }
  }
  return { allowedHosts, secureCookie: process.env.BK_SECURE_COOKIE !== '0', setupToken };
}

async function main(): Promise<void> {
  const dataDir = path.resolve(process.env.BK_DATA_DIR ?? defaultDataDir());
  // Chủ quên mật khẩu: node server/main.cjs reset-password [tên đăng nhập]
  if (process.argv[2] === 'reset-password') {
    process.exitCode = resetPasswordCli(dataDir, 'bk.db', process.argv[3]);
    return;
  }
  fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
  const webDir = process.env.BK_WEB_DIR ? path.resolve(process.env.BK_WEB_DIR) : path.join(path.dirname(process.argv[1] ?? '.'), '..', 'web');

  const lockFile = path.join(dataDir, 'server.lock');
  try {
    const old = JSON.parse(fs.readFileSync(lockFile, 'utf8')) as { pid: number; port: number };
    // Trong Docker tiến trình luôn là pid 1: lock cũ trùng pid của chính mình là lock mồ côi.
    if (old.pid === process.pid) throw new Error('stale');
    try {
      process.kill(old.pid, 0);
      console.error(`Server đã chạy (pid ${old.pid}, cổng ${old.port})`);
      process.exit(3);
    } catch {
      /* tiến trình cũ không còn */
    }
  } catch {
    /* chưa có lock */
  }

  const logs = fs.readdirSync(path.join(dataDir, 'logs')).filter((f) => f.endsWith('.log')).sort();
  for (const f of logs.slice(0, Math.max(0, logs.length - 14))) fs.rmSync(path.join(dataDir, 'logs', f), { force: true });
  const logFile = path.join(dataDir, 'logs', `server-${localDay()}.log`);

  const db = new Db(path.join(dataDir, 'bk.db'));
  const backup = backupOptions(dataDir);
  // Có dữ liệu cũ và sắp nâng cấp cấu trúc: sao lưu trước.
  const hasData = !!db.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'");
  if (hasData && db.schemaVersion() !== LATEST_SCHEMA) console.log(`Sao lưu trước nâng cấp: ${createBackup(db, backup, 'truoc-nang-cap')}`);
  const applied = db.migrate();
  const server = serverOptions(dataDir, !!db.get('SELECT 1 FROM users LIMIT 1'));
  const launcherToken = server ? null : randomToken();
  // Launcher của bản cài Windows đặt BK_SELF_UPDATE=1; bản portable, máy chủ, chạy tay thì không
  const selfUpdate = !server && process.platform === 'win32' && process.env.BK_SELF_UPDATE === '1';
  const ctx = new AppContext(db, {
    selfUpdate,
    launcherToken,
    dataDir,
    version: VERSION,
    webDir,
    server,
    masterKey: loadMasterKey(dataDir, process.env.BK_SECRET),
  });
  if (!server) cleanUpdates(ctx);

  const lan = !server && process.env.BK_ALLOW_LAN === '1';
  const host = server ? (process.env.BK_HOST ?? '0.0.0.0') : lan ? '0.0.0.0' : '127.0.0.1';
  let port = Number(process.env.BK_PORT ?? 48310);
  if (!server) for (let i = 0; i < 20 && !(await portFree(port, host)); i++) port++;

  const app = await buildApp(ctx, { logger: { file: logFile }, trustProxy: server ? (process.env.BK_TRUST_PROXY ?? 'loopback,uniquelocal') : false });
  if (applied.length) app.log.info({ applied }, 'migrations applied');
  await app.listen({ host, port });
  fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, port }));
  fs.writeFileSync(path.join(dataDir, 'server.port'), String(port));
  if (launcherToken) fs.writeFileSync(path.join(dataDir, 'launcher.token'), launcherToken, { mode: 0o600 });

  if (server) {
    console.log(`HOLO Bakery ${VERSION} (máy chủ) lắng nghe ${host}:${port}, tên miền: ${server.allowedHosts.join(', ')} (dữ liệu: ${dataDir})`);
    if (!isSetupDone(ctx)) console.log(`>>> Mã khởi tạo lần đầu: ${server.setupToken}`);
  } else {
    console.log(`HOLO Bakery ${VERSION} đang chạy tại http://127.0.0.1:${port} (dữ liệu: ${dataDir})`);
  }

  const backupTimer = scheduleDailyBackup(ctx, backup, (msg, err) => (err ? app.log.error(err, msg) : app.log.info(msg)));
  // Excel đơn hàng của các ngày đã kết thúc (tùy chọn trong Cài đặt, mặc định bật).
  const excelTimer = scheduleDailyOrdersExcel(ctx, (msg, err) => (err ? app.log.error(err, msg) : app.log.info(msg)));

  const shutdown = async () => {
    clearInterval(backupTimer);
    clearInterval(excelTimer);
    try {
      await app.close();
    } finally {
      ctx.db.close();
      fs.rmSync(lockFile, { force: true });
      process.exit(0);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('exit', () => {
    try {
      fs.rmSync(lockFile, { force: true });
    } catch {
      /* bỏ qua */
    }
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
