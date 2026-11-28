import { createHmac } from 'node:crypto';
import type { Db } from '../db/db.ts';

export const WEBHOOK_EVENTS = [
  'order.created',
  'order.shipped',
  'order.cancelled',
  'listing.price_changed',
  'listing.hijacked',
  'inventory.low_stock',
  'inventory.out_of_stock',
  'purchase_order.created',
  'purchase_order.received',
  'shipment.delivered',
  'warning.triggered',
  'message.received',
  'review.received',
  'approval.finalized',
] as const;

export function signPayload(secret: string, timestamp: number, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

/** Fire webhooks subscribed to `event`. Delivery is fire-and-forget; failures are recorded on the webhook row. */
export function emitWebhook(db: Db, event: string, payload: Record<string, unknown>): void {
  const hooks = db.all<{ id: number; url: string; events: string[]; secret: string | null }>("SELECT id, url, events, secret FROM webhooks WHERE is_active = 1");
  const subscribed = hooks.filter((h) => {
    const events = typeof h.events === 'string' ? JSON.parse(h.events) : h.events;
    return Array.isArray(events) && (events.includes('*') || events.includes(event));
  });
  for (const hook of subscribed) {
    void deliver(db, hook.id, hook.url, hook.secret, event, payload);
  }
}

export async function deliver(db: Db, id: number, url: string, secret: string | null, event: string, payload: Record<string, unknown>): Promise<{ status: string; message: string }> {
  const body = JSON.stringify({ event, timestamp: new Date().toISOString(), data: payload });
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-OLX-Event': event };
  if (secret) {
    const ts = Date.now();
    headers['X-OLX-Timestamp'] = String(ts);
    headers['X-OLX-Signature'] = signPayload(secret, ts, body);
  }
  let status = 'failed';
  let message = '';
  let response = '';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, { method: 'POST', headers, body, signal: controller.signal });
    clearTimeout(timer);
    status = res.ok ? 'success' : 'failed';
    message = `HTTP ${res.status}`;
    response = (await res.text()).slice(0, 500);
  } catch (err) {
    message = err instanceof Error ? err.message : String(err);
  }
  db.run('UPDATE webhooks SET last_delivery_at = ?, last_status = ?, last_response = ?, failure_count = failure_count + ? WHERE id = ?', new Date().toISOString(), status, `${message}${response ? ` ${response}` : ''}`, status === 'success' ? 0 : 1, id);
  return { status, message };
}
