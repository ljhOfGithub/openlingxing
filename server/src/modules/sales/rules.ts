/**
 * 自发货订单自动处理规则引擎.
 * A rule has `conditions` (all must match) and `actions` depending on its `type`:
 *   merge            – group orders of the same buyer within N hours and merge them
 *   split            – split an order into one order per item / listing
 *   auto_ship        – mark as shipped with a generated tracking number (demo connector)
 *   assign_warehouse – set warehouse_id from a warehouse code
 *   assign_shipping  – set the shipping method / carrier
 *   flag_exception   – mark the order with an exception and optional tag
 *   add_tag          – add tag ids
 */
import type { Db } from '../../db/db.ts';
import { maybeJson } from '../../lib/json.ts';
import { badRequest, notFound } from '../../lib/http.ts';
import { nextNo } from '../../db/seed.ts';
import { postOrderShipment } from './fulfillment.ts';

export interface RuleCondition {
  field: string;
  op: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains' | 'same_buyer';
  value: unknown;
}

export interface OrderRuleContext {
  order: Record<string, unknown>;
  items: Array<Record<string, unknown>>;
  ageHours: number;
  weightGrams: number;
}

function resolve(ctx: OrderRuleContext, field: string): unknown {
  if (field === 'age_hours') return ctx.ageHours;
  if (field === 'weight_g') return ctx.weightGrams;
  if (field === 'items_count') return ctx.items.reduce((a, i) => a + 1, 0);
  return ctx.order[field];
}

export function matches(conditions: RuleCondition[], ctx: OrderRuleContext): boolean {
  return conditions.every((c) => {
    const v = resolve(ctx, c.field);
    switch (c.op) {
      case 'eq':
        return String(v) === String(c.value);
      case 'ne':
        return String(v) !== String(c.value);
      case 'gt':
        return Number(v) > Number(c.value);
      case 'gte':
        return Number(v) >= Number(c.value);
      case 'lt':
        return Number(v) < Number(c.value);
      case 'lte':
        return Number(v) <= Number(c.value);
      case 'in':
        return Array.isArray(c.value) && c.value.map(String).includes(String(v));
      case 'contains':
        return String(v ?? '').includes(String(c.value));
      case 'same_buyer':
        return !!ctx.order.customer_id;
      default:
        return false;
    }
  });
}

export interface RuleRow {
  id: number;
  name: string;
  type: string;
  priority: number;
  conditions: RuleCondition[];
  actions: Record<string, unknown>;
  enabled: boolean;
  platform: string | null;
  hit_count: number;
}

export function loadRules(db: Db): RuleRow[] {
  return db
    .all<Record<string, unknown>>('SELECT * FROM order_rules WHERE enabled = 1 ORDER BY priority, id')
    .map((r) => ({ id: r.id as number, name: r.name as string, type: r.type as string, priority: r.priority as number, conditions: maybeJson(r.conditions, []), actions: maybeJson(r.actions, {}), enabled: !!r.enabled, platform: (r.platform as string) ?? null, hit_count: r.hit_count as number }));
}

function orderCtx(db: Db, order: Record<string, unknown>): OrderRuleContext {
  const items = db.all<Record<string, unknown>>('SELECT oi.*, s.weight_g FROM order_items oi LEFT JOIN skus s ON s.id = oi.sku_id WHERE oi.order_id = ?', order.id);
  const ageHours = Math.max(0, (Date.now() - new Date(String(order.purchase_at)).getTime()) / 3600000);
  const weightGrams = items.reduce((a, i) => a + Number(i.weight_g ?? 0) * Number(i.qty), 0);
  return { order, items, ageHours, weightGrams };
}

function fakeTracking(): string {
  return `LG${String(Math.floor(Math.random() * 900000000 + 100000000))}`;
}

/** Apply every enabled rule to all open FBM orders. Returns a per-rule summary. */
export function applyRules(db: Db, opts: { orderIds?: number[]; ruleIds?: number[]; storeIds?: number[]; dryRun?: boolean } = {}): Array<{ rule_id: number; name: string; type: string; affected: number }> {
  if (opts.dryRun) {
    const rollback = Symbol('rule-dry-run');
    let result: Array<{rule_id:number;name:string;type:string;affected:number}> = [];
    try {
      db.tx(() => { result = applyRules(db, {...opts,dryRun:false}); throw rollback; });
    } catch (error) { if (error !== rollback) throw error; }
    return result;
  }
  const rules = loadRules(db).filter((r) => !opts.ruleIds || opts.ruleIds.includes(r.id));
  const open = db.all<Record<string, unknown>>(
    `SELECT * FROM orders WHERE fulfillment IN ('FBM','SEMI') AND status NOT IN ('delivered','shipped','cancelled','canceled','unpaid') ${opts.orderIds ? `AND id IN (${opts.orderIds.map(() => '?').join(',') || 'NULL'})` : ''} ${opts.storeIds ? `AND store_id IN (${opts.storeIds.map(() => '?').join(',') || 'NULL'})` : ''} ORDER BY purchase_at`,
    ...(opts.orderIds ?? []),
    ...(opts.storeIds ?? []),
  );
  const summary: Array<{ rule_id: number; name: string; type: string; affected: number }> = [];
  return db.tx(() => {
    for (const rule of rules) {
      const currentOpen = open.map((o) => db.findById<Record<string, unknown>>('orders', Number(o.id)))
        .filter((o): o is Record<string,unknown> => !!o && !['delivered','shipped','cancelled','canceled','unpaid'].includes(String(o.status)));
      let affected = 0;
      if (rule.platform && rule.platform !== 'fbm') continue;
      if (rule.type === 'merge') {
        const hours = Number(rule.conditions.find((c) => c.op === 'same_buyer')?.value ?? 24);
        const groups = new Map<string, Record<string, unknown>[]>();
        for (const o of currentOpen) {
          if (!o.customer_id) continue;
          if (!rule.conditions.every((c) => c.op === 'same_buyer' || matches([c], orderCtx(db, o)))) continue;
          const key = `${o.store_id}|${o.currency}|${o.customer_id}`;
          groups.set(key, [...(groups.get(key) ?? []), o]);
        }
        for (const group of groups.values()) {
          const pending = [...group];
          while (pending.length) {
            const first = pending.shift()!;
            const cluster = [first];
            while (pending.length && Date.parse(String(pending[0]!.purchase_at)) - Date.parse(String(first.purchase_at)) <= Math.max(0,hours) * 3600000) cluster.push(pending.shift()!);
            if (cluster.length < 2) continue;
            const merged = mergeOrders(db, cluster.map((g) => g.id as number));
            if (merged) affected += cluster.length - 1;
          }
        }
      } else if (rule.type === 'split') {
        for (const o of currentOpen) {
          if (rule.actions.manual_only) continue;
          const ctx = orderCtx(db, o);
          if (ctx.items.length < 2 || !matches(rule.conditions, ctx)) continue;
          splitOrder(db, o.id as number);
          affected++;
        }
      } else {
        for (const o of currentOpen) {
          const ctx = orderCtx(db, o);
          if (!matches(rule.conditions, ctx)) continue;
          const patch: Record<string, unknown> = { rule_applied: rule.name };
          switch (rule.type) {
            case 'auto_ship':
              if (o.status === 'awaiting_shipment' || o.status === 'awaiting_label' || o.status === 'pending') {
                postOrderShipment(db,Number(o.id));
                patch.status = 'shipped';
                patch.tracking_no = fakeTracking();
                patch.carrier = rule.actions.carrier ?? '云途';
                patch.shipped_at = new Date().toISOString();
                patch.label_printed = 1;
              }
              break;
            case 'assign_warehouse': {
              const wh = rule.actions.warehouse_code && db.has('warehouses') ? db.get<{ id: number }>('SELECT id FROM warehouses WHERE code = ?', rule.actions.warehouse_code) : null;
              if (!wh) continue;
              patch.warehouse_id = wh.id;
              break;
            }
            case 'assign_shipping':
              patch.shipping_method = rule.actions.shipping_method ?? patch.shipping_method;
              if (rule.actions.carrier) patch.carrier = rule.actions.carrier;
              break;
            case 'flag_exception':
              if (!o.exception) patch.exception = rule.actions.exception ?? 'late_ship';
              break;
            case 'add_tag':
              break;
            default:
              continue;
          }
          const tag = rule.actions.tag as string | undefined;
          if (tag) {
            const tagRow = db.get<{ id: number }>('SELECT id FROM tags WHERE name = ? LIMIT 1', tag);
            if (tagRow) {
              const tags = maybeJson<number[]>(o.tag_ids, []);
              if (!tags.includes(tagRow.id)) patch.tag_ids = [...tags, tagRow.id];
            }
          }
          db.update('orders', o.id as number, patch);
          affected++;
        }
      }
      if (affected) {
        db.run('UPDATE order_rules SET hit_count = hit_count + ?, last_hit_at = ? WHERE id = ?', affected, new Date().toISOString(), rule.id);
        summary.push({ rule_id: rule.id, name: rule.name, type: rule.type, affected });
      }
    }
    return summary;
  });
}

/** Merge `ids` into the oldest order. Returns the surviving order id, or null when nothing to merge. */
export function mergeOrders(db: Db, ids: number[]): number | null {
  return db.tx(() => mergeOrdersAtomic(db, ids));
}
function mergeOrdersAtomic(db: Db, ids: number[]): number | null {
  if (new Set(ids).size !== ids.length) throw badRequest('合并订单不能重复');
  const orders = db.all<Record<string, unknown>>(`SELECT * FROM orders WHERE id IN (${ids.map(() => '?').join(',')}) AND status NOT IN ('cancelled','canceled') ORDER BY purchase_at, id`, ...ids);
  if (orders.length < 2) return null;
  const identity = (o:Record<string,unknown>) => `${o.store_id}|${o.currency}|${o.customer_id ? `id:${o.customer_id}` : `email:${String(o.buyer_email ?? '').toLowerCase()}`}`;
  if (orders.some((o) => !['FBM','SEMI'].includes(String(o.fulfillment)) || ['shipped','delivered'].includes(String(o.status)))) throw badRequest('只有未发货的自发货订单可以合并');
  if (orders.some((o) => !o.customer_id && !o.buyer_email) || new Set(orders.map(identity)).size !== 1) throw badRequest('只能合并同店铺、同币种、同一已识别买家的订单');
  const target = orders[0]!;
  const rest = orders.slice(1);
  let qty = Number(target.qty);
  let subtotal = Number(target.subtotal);
  let shipping = Number(target.shipping);
  let tax = Number(target.tax);
  let discount = Number(target.discount);
  let total = Number(target.total);
  let itemsCount = Number(target.items_count);
  const mergedFrom = [...maybeJson<number[]>(target.merged_from, [])];
  for (const o of rest) {
    db.run('UPDATE order_items SET order_id = ? WHERE order_id = ?', target.id, o.id);
    qty += Number(o.qty);
    subtotal += Number(o.subtotal);
    shipping += Number(o.shipping);
    tax += Number(o.tax);
    discount += Number(o.discount);
    total += Number(o.total);
    itemsCount += Number(o.items_count);
    mergedFrom.push(o.id as number);
    db.update('orders', o.id as number, { is_replaced: 1, replaced_by: String(target.order_no), status: 'cancelled', notes: `已合并至 ${target.order_no}` });
  }
  db.update('orders', target.id as number, { qty, subtotal, shipping, tax, discount, total, items_count: itemsCount, merged_from: mergedFrom, last_update: new Date().toISOString() });
  return target.id as number;
}

/**
 * Split an order. Without `itemQuantities` the order is split per listing (one new order per
 * additional listing group); with `{itemId: qty}` the given quantities are moved into one new order.
 */
export function splitOrder(db: Db, orderId: number, itemQuantities?: Record<number, number>): number[] {
  return db.tx(() => {
    const original = db.findById<Record<string,unknown>>('orders',orderId);
    if (!original) throw notFound('订单不存在');
    if (!['FBM','SEMI'].includes(String(original.fulfillment)) || ['shipped','delivered','cancelled','canceled'].includes(String(original.status))) throw badRequest('只有未发货的自发货订单可以拆分');
    const before = db.find<Record<string,unknown>>('order_items',{where:{order_id:orderId}});
    if (itemQuantities && Object.keys(itemQuantities).length) {
      let selected = 0;
      for (const [id,qty] of Object.entries(itemQuantities)) {
        const item = before.find((it) => Number(it.id) === Number(id));
        if (!item || !Number.isInteger(qty) || qty <= 0 || qty >= Number(item.qty)) throw badRequest('拆分商品或数量不正确');
        selected += qty;
      }
      if (selected >= Number(original.qty)) throw badRequest('拆分后原订单至少保留一件商品');
    }
    const created = splitOrderAtomic(db,orderId,itemQuantities);
    if (!created.length) return created;
    const allocated = {shipping:0,tax:0,discount:0,total:0};
    for (const id of created) {
      const child = db.findById<any>('orders',id)!;
      const ratio = Number(original.subtotal) > 0 ? child.subtotal / Number(original.subtotal) : child.qty / Math.max(1,Number(original.qty));
      const shipping = round2(Number(original.shipping) * ratio);
      const tax = round2(Number(original.tax) * ratio);
      const discount = round2(Number(original.discount) * ratio);
      const total = round2(child.subtotal + shipping + tax - discount);
      db.update('orders',id,{shipping,tax,discount,total});
      allocated.shipping += shipping; allocated.tax += tax; allocated.discount += discount; allocated.total += total;
    }
    db.update('orders',orderId,{shipping:round2(Number(original.shipping)-allocated.shipping),tax:round2(Number(original.tax)-allocated.tax),discount:round2(Number(original.discount)-allocated.discount),total:round2(Number(original.total)-allocated.total)});
    return created;
  });
}
function splitOrderAtomic(db: Db, orderId: number, itemQuantities?: Record<number, number>): number[] {
  const order = db.findById<Record<string, unknown>>('orders', orderId);
  if (!order) throw new Error('订单不存在');
  const items = db.all<Record<string, unknown>>('SELECT * FROM order_items WHERE order_id = ?', orderId);
  const base = { ...order, id: undefined, tracking_no: null, carrier: null, shipped_at: null, delivery_date: null, is_replaced: 0, replaced_by: null, merged_from: [], split_from: String(order.order_no), exception: null, last_update: new Date().toISOString() };
  const newOrder = (no: string, lines: Array<{ item: Record<string, unknown>; qty: number }>, notes: string) => {
    const row = db.insert<{ id: number }>('orders', {
      ...base,
      order_no: `${no}-${nextNo(db,'split_order','S',4)}`,
      qty: lines.reduce((a, l) => a + l.qty, 0),
      items_count: lines.length,
      subtotal: round2(lines.reduce((a, l) => a + l.qty * Number(l.item.price), 0)),
      shipping: 0,
      tax: round2(lines.reduce((a, l) => a + (Number(l.item.tax) / Math.max(1, Number(l.item.qty))) * l.qty, 0)),
      total: round2(lines.reduce((a, l) => a + l.qty * Number(l.item.price) + (Number(l.item.tax) / Math.max(1, Number(l.item.qty))) * l.qty, 0)),
      notes,
    });
    for (const l of lines) {
      const copy = { ...l.item, id: undefined, order_id: row.id, qty: l.qty, tax: round2((Number(l.item.tax) / Math.max(1, Number(l.item.qty))) * l.qty), total: round2(l.qty * Number(l.item.price)) };
      db.insert('order_items', copy);
    }
    return row.id;
  };
  const recalc = () => {
    const left = db.all<Record<string, unknown>>('SELECT * FROM order_items WHERE order_id = ?', orderId);
    db.update('orders', orderId, {
      qty: left.reduce((a, i) => a + Number(i.qty), 0),
      items_count: left.length,
      subtotal: round2(left.reduce((a, i) => a + Number(i.qty) * Number(i.price), 0)),
      tax: round2(left.reduce((a, i) => a + Number(i.tax), 0)),
      total: round2(left.reduce((a, i) => a + Number(i.total), 0)),
      last_update: new Date().toISOString(),
    });
  };

  if (!itemQuantities || !Object.keys(itemQuantities).length) {
    const groups = new Map<string, Array<{ item: Record<string, unknown>; qty: number }>>();
    for (const it of items) groups.set(String(it.listing_id ?? it.sku_id), [...(groups.get(String(it.listing_id ?? it.sku_id)) ?? []), { item: it, qty: Number(it.qty) }]);
    if (groups.size < 2) return [];
    const created: number[] = [];
    [...groups.entries()].slice(1).forEach(([key, lines], i) => {
      const id = newOrder(`${String(order.order_no)}-${i + 1}`, lines, `由 ${order.order_no} 拆分`);
      created.push(id);
      for (const l of lines) db.delete('order_items', Number(l.item.id));
    });
    recalc();
    return created;
  }

  const lines: Array<{ item: Record<string, unknown>; qty: number }> = [];
  for (const [itemId, qty] of Object.entries(itemQuantities)) {
    const it = items.find((i) => i.id === Number(itemId));
    if (!it || qty <= 0 || qty >= Number(it.qty)) continue;
    // SQLite evaluates SET expressions against the old row values
    db.run('UPDATE order_items SET total = ROUND((qty - ?) * price, 2), tax = ROUND(tax * (qty - ?) / qty, 2), qty = qty - ? WHERE id = ?', qty, qty, qty, it.id);
    lines.push({ item: it, qty });
  }
  if (!lines.length) return [];
  recalc();
  return [newOrder(`${String(order.order_no)}-S`, lines, `由 ${order.order_no} 拆分`)];
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
