import { Hono } from 'hono';
import { z } from 'zod';
import { idParam, listQuery, notFound, ok, paged, parseBody, requirePerm } from '../../../lib/http.ts';
import type { AppEnv } from '../../../lib/http.ts';
import { createApiKey } from '../../../core/auth.ts';
import { WEBHOOK_EVENTS, deliver } from '../../../lib/webhooks.ts';

export const openapi = new Hono<AppEnv>();

// ── API keys ─────────────────────────────────────────────────────────────

openapi.get('/api-keys', requirePerm('system:openapi:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const result = db.paginate('api_keys', page, pageSize, { orderBy: sort });
  return paged(c, { ...result, items: result.items.map((k) => ({ ...k, key_hint: `${k.key_prefix}••••••••` })) });
});

openapi.post('/api-keys', requirePerm('system:openapi:write'), async (c) => {
  const db = c.get('db');
  // An empty scope list means "everything the creator may do".
  const body = await parseBody(c, z.object({ name: z.string().min(1, '请输入名称'), scopes: z.array(z.string()).default([]), expiresInDays: z.number().int().positive().nullable().optional() }));
  const created = createApiKey(db, { name: body.name, scopes: body.scopes, expiresInDays: body.expiresInDays ?? null, createdBy: c.get('user').id });
  const row = db.findById('api_keys', created.id);
  return ok(c, { ...row, key: created.key }, 201);
});

openapi.delete('/api-keys/:id', requirePerm('system:openapi:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (!db.findById('api_keys', id)) throw notFound('API Key 不存在');
  db.delete('api_keys', id);
  return ok(c, null);
});

openapi.put('/api-keys/:id', requirePerm('system:openapi:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ is_active: z.boolean(), name: z.string().optional() }));
  return ok(c, db.update('api_keys', idParam(c), body));
});

openapi.get('/events', (c) => ok(c, WEBHOOK_EVENTS));

// ── webhooks ─────────────────────────────────────────────────────────────

openapi.get('/webhooks', requirePerm('system:openapi:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const result = db.paginate('webhooks', page, pageSize, { orderBy: sort });
  return paged(c, result);
});

openapi.get('/webhooks/:id', requirePerm('system:openapi:read'), (c) => {
  const row = c.get('db').findById('webhooks', idParam(c));
  if (!row) throw notFound('Webhook 不存在');
  return ok(c, row);
});

openapi.post('/webhooks', requirePerm('system:openapi:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ name: z.string().min(1), url: z.url(), events: z.array(z.string()).min(1), secret: z.string().optional(), is_active: z.boolean().optional() }));
  return ok(c, db.insert('webhooks', { ...body, secret: body.secret ?? null, created_by: c.get('user').id }), 201);
});

openapi.put('/webhooks/:id', requirePerm('system:openapi:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ name: z.string().optional(), url: z.url().optional(), events: z.array(z.string()).optional(), secret: z.string().nullable().optional(), is_active: z.boolean().optional() }));
  return ok(c, db.update('webhooks', idParam(c), body));
});

openapi.delete('/webhooks/:id', requirePerm('system:openapi:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (!db.findById('webhooks', id)) throw notFound('Webhook 不存在');
  db.delete('webhooks', id);
  return ok(c, null);
});

openapi.post('/webhooks/:id/test', requirePerm('system:openapi:write'), async (c) => {
  const db = c.get('db');
  const hook = db.findById<{ id: number; url: string; secret: string | null }>('webhooks', idParam(c));
  if (!hook) throw notFound('Webhook 不存在');
  const result = await deliver(db, hook.id, hook.url, hook.secret, 'test.ping', { message: 'openlingxing webhook test', sent_by: c.get('user').username });
  return ok(c, result);
});
