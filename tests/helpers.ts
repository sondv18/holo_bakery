// SPDX-License-Identifier: GPL-3.0-or-later
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Db } from '../apps/server/src/db/database.ts';
import { AppContext } from '../apps/server/src/core/context.ts';
import { buildApp } from '../apps/server/src/http/app.ts';

export interface TestApp {
  app: FastifyInstance;
  ctx: AppContext;
}

export async function makeApp(): Promise<TestApp> {
  const db = new Db(':memory:');
  db.migrate();
  const ctx = new AppContext(db, { dataDir: '.', version: 'test', masterKey: randomBytes(32) });
  const app = await buildApp(ctx);
  return { app, ctx };
}

/** Phiên đăng nhập: giữ cookie + CSRF, gọi API gọn. */
export class Client {
  cookie = '';
  csrf = '';
  constructor(private app: FastifyInstance) {}

  async login(username: string, password: string) {
    const r = await this.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { host: '127.0.0.1' }, payload: { username, password } });
    if (r.statusCode !== 200) throw new Error(`login ${r.statusCode} ${r.body}`);
    this.cookie = String(r.headers['set-cookie']).split(';')[0]!;
    this.csrf = r.json().csrfToken;
    return r.json();
  }

  async req(method: string, url: string, payload?: unknown) {
    const r = await this.app.inject({
      method: method as any,
      url: '/api/v1' + url,
      headers: { host: '127.0.0.1', cookie: this.cookie, 'x-csrf-token': this.csrf },
      ...(payload === undefined ? {} : { payload: payload as any }),
    });
    return r;
  }
  async ok<T = any>(method: string, url: string, payload?: unknown): Promise<T> {
    const r = await this.req(method, url, payload);
    if (r.statusCode >= 300) throw new Error(`${method} ${url} → ${r.statusCode} ${r.body}`);
    return r.json() as T;
  }
}

export async function setupOwner(app: FastifyInstance): Promise<Client> {
  const r = await app.inject({
    method: 'POST',
    url: '/api/v1/setup',
    headers: { host: '127.0.0.1' },
    payload: { fullName: 'Chủ', username: 'owner', password: 'owner12345' },
  });
  if (r.statusCode !== 200) throw new Error(r.body);
  const c = new Client(app);
  await c.login('owner', 'owner12345');
  return c;
}
