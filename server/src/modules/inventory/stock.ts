/**
 * Stock service – the single entry point for every inventory change.
 * All stock documents (purchase receiving, shipments, transfers, counts, adjustments …)
 * post movements through `postMovement(s)` so `stock`, `stock_lots` and the
 * `stock_movements` ledger always stay consistent.
 */
import type { Db } from '../../db/db.ts';
import { HttpError } from '../../lib/http.ts';

export type MovementType =
  | 'opening' // 期初
  | 'purchase_in' // 采购入库
  | 'sale_out' // 销售出库
  | 'shipment_out' // FBA 发货出库
  | 'fba_in' // FBA 入库（货件签收）
  | 'transfer_in'
  | 'transfer_out'
  | 'adjust' // 库存调整（可正可负）
  | 'count_gain'
  | 'count_loss'
  | 'return_in' // 退货入库
  | 'removal_in' // 移除入库
  | 'processing_in' // 加工入库
  | 'processing_out' // 加工领料
  | 'overseas_in'
  | 'overseas_out'
  | 'other_in'
  | 'other_out'
  | 'awd_in'
  | 'awd_out'
  | 'damage_in' // 转残次
  | 'damage_out';

export interface MovementInput {
  sku_id: number;
  warehouse_id: number;
  /** signed: > 0 inbound, < 0 outbound */
  qty: number;
  type: MovementType | string;
  ref_type?: string | null;
  ref_id?: number | string | null;
  /** CNY per unit – required semantics for inbound (falls back to the SKU's purchase cost) */
  unit_cost?: number;
  lot_no?: string | null;
  occurred_at?: string;
  created_by?: number | null;
  remark?: string | null;
  /** bucket: 'available' (default) | 'damaged' | 'locked' (质检中) */
  bucket?: 'available' | 'damaged' | 'locked';
  /** 本次出库所属单据已经占用的数量，不得借用其他单据的占用。 */
  reservation_qty?: number;
}

export interface LotRow {
  id: number;
  sku_id: number;
  warehouse_id: number;
  lot_no: string;
  qty: number;
  unit_cost: number;
  bucket: 'available' | 'locked' | 'damaged';
  received_at: string;
  source_type: string | null;
  source_id: number | null;
}

export interface StockRow {
  sku_id: number;
  warehouse_id: number;
  available: number;
  reserved: number;
  locked: number;
  damaged: number;
  in_transit: number;
}

export interface ValuationRow {
  sku_id: number;
  warehouse_id: number;
  qty: number;
  value: number;
  unit_cost: number;
  age_days: number | null;
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function ensureStockRow(db: Db, skuId: number, warehouseId: number): StockRow {
  return db.tx(() => {
    const existing = db.get<StockRow>('SELECT * FROM stock WHERE sku_id = ? AND warehouse_id = ?', skuId, warehouseId);
    if (existing) return existing;
    db.insert('stock', { sku_id: skuId, warehouse_id: warehouseId, available: 0, reserved: 0, locked: 0, damaged: 0, in_transit: 0 });
    return db.get<StockRow>('SELECT * FROM stock WHERE sku_id = ? AND warehouse_id = ?', skuId, warehouseId)!;
  });
}

export function getStock(db: Db, skuId: number, warehouseId: number): StockRow {
  return db.get<StockRow>('SELECT * FROM stock WHERE sku_id = ? AND warehouse_id = ?', skuId, warehouseId) ?? { sku_id: skuId, warehouse_id: warehouseId, available: 0, reserved: 0, locked: 0, damaged: 0, in_transit: 0 };
}

export function getLots(db: Db, skuId: number, warehouseId: number, bucket?:MovementInput['bucket']): LotRow[] {
  return db.all<LotRow>(`SELECT * FROM stock_lots WHERE sku_id = ? AND warehouse_id = ? AND qty > 0 ${bucket?'AND bucket = ?':''} ORDER BY received_at, id`, skuId, warehouseId,...(bucket?[bucket]:[]));
}

function defaultCost(db: Db, skuId: number): number {
  return db.get<{ unit_cost: number }>('SELECT unit_cost FROM skus WHERE id = ?', skuId)?.unit_cost ?? 0;
}

/** Inbound: increase stock and create a cost lot. */
function receive(db: Db, m: MovementInput, at: string): LotRow {
  const row = ensureStockRow(db, m.sku_id, m.warehouse_id);
  const col = m.bucket === 'damaged' ? 'damaged' : m.bucket === 'locked' ? 'locked' : 'available';
  db.run(`UPDATE stock SET ${col} = ${col} + ? WHERE sku_id = ? AND warehouse_id = ?`, m.qty, m.sku_id, m.warehouse_id);
  const lot = db.insert<LotRow>('stock_lots', {
    sku_id: m.sku_id,
    warehouse_id: m.warehouse_id,
    lot_no: m.lot_no ?? `${at.slice(0, 10).replace(/-/g, '')}-${m.sku_id}`,
    qty: m.qty,
    unit_cost: m.unit_cost ?? defaultCost(db, m.sku_id),
    bucket:col,
    received_at: at,
    source_type: m.ref_type ?? null,
    source_id: typeof m.ref_id === 'number' ? m.ref_id : null,
  });
  db.insert('stock_movements', { sku_id: m.sku_id, warehouse_id: m.warehouse_id, qty: m.qty, type: m.type, bucket:col, ref_type: m.ref_type ?? null, ref_id: m.ref_id === undefined || m.ref_id === null ? null : String(m.ref_id), lot_id: lot.id, unit_cost: lot.unit_cost, balance_after: row[col] + m.qty, occurred_at: at, created_by: m.created_by ?? null, remark: m.remark ?? null });
  return lot;
}

/**
 * Outbound: decrease stock consuming lots FIFO. Returns the total cost of the consumed units.
 * Throws 409 when the warehouse does not hold enough stock (`allowNegative` is reserved for adjustments).
 */
function consume(db: Db, m: MovementInput, at: string, allowNegative: boolean): { cost: number; lots: Array<{ lot_id: number; qty: number; unit_cost: number }> } {
  const row = ensureStockRow(db, m.sku_id, m.warehouse_id);
  const col = m.bucket === 'damaged' ? 'damaged' : m.bucket === 'locked' ? 'locked' : 'available';
  const need = Math.abs(m.qty);
  const usable=col==='available'?row.available-row.reserved+Math.min(row.reserved,Math.max(0,m.reservation_qty??0)):row[col];
  if(usable<need&&!allowNegative) throw new HttpError(409,`可出库库存不足：SKU#${m.sku_id} 可用 ${usable}，需要 ${need}`,'INSUFFICIENT_STOCK');
  if (row[col] < need && !allowNegative) throw new HttpError(409, `库存不足：SKU#${m.sku_id} 在仓库#${m.warehouse_id} 仅剩 ${row[col]}，需要 ${need}`, 'INSUFFICIENT_STOCK');
  let remaining = need;
  let cost = 0;
  const consumed: Array<{ lot_id: number; qty: number; unit_cost: number }> = [];
  for (const lot of getLots(db, m.sku_id, m.warehouse_id,col)) {
    if (remaining <= 0) break;
    const take = Math.min(lot.qty, remaining);
    if (take <= 0) continue;
    db.run('UPDATE stock_lots SET qty = qty - ? WHERE id = ?', take, lot.id);
    cost += take * lot.unit_cost;
    consumed.push({ lot_id: lot.id, qty: take, unit_cost: lot.unit_cost });
    remaining -= take;
  }
  if (remaining > 0 && !allowNegative) cost += remaining * defaultCost(db, m.sku_id);
  db.run(`UPDATE stock SET ${col} = ${col} - ? WHERE sku_id = ? AND warehouse_id = ?`, need, m.sku_id, m.warehouse_id);
  db.insert('stock_movements', { sku_id: m.sku_id, warehouse_id: m.warehouse_id, qty: -need, type: m.type, bucket:col, ref_type: m.ref_type ?? null, ref_id: m.ref_id === undefined || m.ref_id === null ? null : String(m.ref_id), lot_id: consumed[0]?.lot_id ?? null, unit_cost: need ? round4(cost / need) : null, balance_after: row[col] - need, occurred_at: at, created_by: m.created_by ?? null, remark: m.remark ?? null });
  return { cost: round4(cost), lots: consumed };
}

/** Post one movement inside its own transaction. Returns the resulting balance, the cost of the units and (inbound) the created lot. */
export function postMovement(db: Db, m: MovementInput): { balance: number; cost: number; lot_id?: number } {
  return db.tx(() => {
    if (!Number.isFinite(m.qty) || m.qty === 0) throw new HttpError(400, '库存变动数量不能为 0', 'BAD_REQUEST');
    if (!db.findById('skus',m.sku_id) || !db.findById('warehouses',m.warehouse_id)) throw new HttpError(400,'商品或仓库不存在','BAD_REQUEST');
    if (m.unit_cost !== undefined && (!Number.isFinite(m.unit_cost) || m.unit_cost<0)) throw new HttpError(400,'库存单位成本必须为非负数','BAD_REQUEST');
    const at = m.occurred_at ?? new Date().toISOString();
    const allowNegative = m.type === 'adjust';
    if (m.qty > 0) {
      const lot = receive(db, m, at);
      const row = getStock(db, m.sku_id, m.warehouse_id);
      return { balance: m.bucket === 'damaged' ? row.damaged : m.bucket === 'locked' ? row.locked : row.available, cost: round4(m.qty * lot.unit_cost), lot_id: lot.id };
    }
    const res = consume(db, m, at, allowNegative);
    const row = getStock(db, m.sku_id, m.warehouse_id);
    return { balance: m.bucket === 'damaged' ? row.damaged : m.bucket === 'locked' ? row.locked : row.available, cost: res.cost };
  });
}

/** Post several movements atomically (all or nothing). */
export function postMovements(db: Db, list: MovementInput[]): Array<{ balance: number; cost: number; lot_id?: number }> {
  return db.tx(() => list.map((m) => postMovement(db, m)));
}

/** Outbound helper returning the FIFO cost of the consumed units. */
export function deductFifo(db: Db, skuId: number, warehouseId: number, qty: number, meta: Partial<MovementInput> = {}): number {
  return postMovement(db, { sku_id: skuId, warehouse_id: warehouseId, qty: -Math.abs(qty), type: meta.type ?? 'sale_out', ...meta }).cost;
}

/** Move units between buckets (e.g. available → damaged) without touching lots' cost basis. */
export function moveToDamaged(db: Db, skuId: number, warehouseId: number, qty: number, meta: Partial<MovementInput> = {}): void {
  if (qty <= 0) return;
  db.tx(() => {
    const issued=consume(db, { sku_id: skuId, warehouse_id: warehouseId, qty: -qty, type: 'damage_out', ...meta }, new Date().toISOString(), false);
    receive(db, { sku_id: skuId, warehouse_id: warehouseId, qty, type: 'damage_in', bucket: 'damaged', ...meta,unit_cost:issued.cost/qty }, new Date().toISOString());
  });
}

/** Whether a warehouse can fulfil `qty` (available – reserved). */
export function canFulfil(db: Db, skuId: number, warehouseId: number, qty: number): boolean {
  const s = getStock(db, skuId, warehouseId);
  return s.available - s.reserved >= qty;
}

/** Reserve stock for an outbound document (e.g. a shipment in packing). */
export function reserve(db: Db, skuId: number, warehouseId: number, qty: number, delta: 1 | -1 = 1): void {
  const row = ensureStockRow(db, skuId, warehouseId);
  const next = row.reserved + delta * qty;
  if (next < 0) return;
  db.run('UPDATE stock SET reserved = ? WHERE sku_id = ? AND warehouse_id = ?', next, skuId, warehouseId);
}

export function releaseAllReservations(db: Db, skuId: number, warehouseId: number): void {
  db.run('UPDATE stock SET reserved = 0 WHERE sku_id = ? AND warehouse_id = ?', skuId, warehouseId);
}

/**
 * Inventory valuation per SKU × warehouse.
 *  fifo       – remaining lots at their own cost
 *  moving_avg – weighted average of all receipts in the last 90 days (weighted by qty), applied to on-hand qty
 *  month_avg  – weighted average of receipts in the calendar month before `asOf` (falls back to the latest month with receipts)
 */
export function valuation(db: Db, method: 'fifo' | 'moving_avg' | 'month_avg', opts: { warehouseIds?: number[]; skuIds?: number[]; asOf?: string } = {}): ValuationRow[] {
  const asOf = opts.asOf ?? new Date().toISOString();
  const wh = opts.warehouseIds?.length ? `AND s.warehouse_id IN (${opts.warehouseIds.map(() => '?').join(',')})` : '';
  const sk = opts.skuIds?.length ? `AND s.sku_id IN (${opts.skuIds.map(() => '?').join(',')})` : '';
  const params = [...(opts.warehouseIds ?? []), ...(opts.skuIds ?? [])];
  const rows = db.all<StockRow>(`SELECT s.* FROM stock s WHERE (s.available + s.locked + s.damaged) > 0 ${wh} ${sk}`, ...params);
  return db.tx(() =>
    rows.map((r) => {
      const qty = r.available + r.locked + r.damaged;
      const lots = db.all<LotRow & { age: number }>('SELECT l.*, CAST((julianday(?) - julianday(l.received_at)) AS INTEGER) AS age FROM stock_lots l WHERE l.sku_id = ? AND l.warehouse_id = ? AND l.qty > 0 ORDER BY l.received_at, l.id', asOf, r.sku_id, r.warehouse_id);
      let value = 0;
      if (method === 'fifo') {
        let need = qty;
        for (const lot of lots) {
          const take = Math.min(lot.qty, need);
          value += take * lot.unit_cost;
          need -= take;
          if (need <= 0) break;
        }
        if (need > 0) value += need * defaultCost(db, r.sku_id);
      } else {
        value = simulateWeightedAverage(db, r.sku_id, r.warehouse_id, method, asOf).value;
      }
      const weightedAge = lots.reduce((a, l) => a + l.qty * (l.age ?? 0), 0) / Math.max(1, lots.reduce((a, l) => a + l.qty, 0));
      return { sku_id: r.sku_id, warehouse_id: r.warehouse_id, qty, value: round4(value), unit_cost: qty ? round4(value / qty) : 0, age_days: lots.length ? Math.round(weightedAge) : null };
    }),
  );
}

/**
 * Replay the movement ledger to obtain the on-hand value under a weighted-average method.
 *  moving_avg – the average cost is recomputed after every receipt; issues leave at the current average
 *  month_avg   – the average is fixed at the start of each calendar month (previous month-end average);
 *                receipts enter at their own cost, issues during the month leave at the fixed average
 */
function simulateWeightedAverage(db: Db, skuId: number, warehouseId: number, method: 'moving_avg' | 'month_avg', asOf: string): { qty: number; avg: number; value: number } {
  const movements = db.all<{ qty: number; unit_cost: number | null; occurred_at: string; type: string }>('SELECT qty, unit_cost, occurred_at, type FROM stock_movements WHERE sku_id = ? AND warehouse_id = ? AND occurred_at <= ? ORDER BY occurred_at, id', skuId, warehouseId, asOf);
  let qty = 0;
  let value = 0;
  let avg = defaultCost(db, skuId);
  let month = '';
  for (const m of movements) {
    const mMonth = m.occurred_at.slice(0, 7);
    if (method === 'month_avg' && mMonth !== month) {
      month = mMonth;
      if (qty > 0) avg = value / qty; // fixed for the month
    }
    if (m.qty > 0) {
      qty += m.qty;
      value += m.qty * (m.unit_cost ?? avg);
      if (method === 'moving_avg' && qty > 0) avg = value / qty;
    } else {
      const out = Math.min(qty, -m.qty);
      qty -= out;
      value -= out * avg;
      if (qty <= 0) {
        qty = 0;
        value = 0;
      }
    }
  }
  return { qty, avg, value };
}

/** Age buckets for a SKU × warehouse (based on lots): 0-30, 31-60, 61-90, 91-180, 181-365, 365+. */
export function ageBuckets(db: Db, skuId: number, warehouseId: number, asOf = new Date().toISOString()): Array<{ label: string; qty: number }> {
  const lots = db.all<LotRow & { age: number }>('SELECT l.*, CAST((julianday(?) - julianday(l.received_at)) AS INTEGER) AS age FROM stock_lots l WHERE l.sku_id = ? AND l.warehouse_id = ? AND l.qty > 0', asOf, skuId, warehouseId);
  const defs: Array<[string, (a: number) => boolean]> = [
    ['0-30天', (a) => a <= 30],
    ['31-60天', (a) => a > 30 && a <= 60],
    ['61-90天', (a) => a > 60 && a <= 90],
    ['91-180天', (a) => a > 90 && a <= 180],
    ['181-365天', (a) => a > 180 && a <= 365],
    ['365天以上', (a) => a > 365],
  ];
  return defs.map(([label, test]) => ({ label, qty: lots.filter((l) => test(l.age ?? 0)).reduce((a, l) => a + l.qty, 0) }));
}

export function warehouseOf(db: Db, idOrCode: number | string): { id: number; code: string; name: string; type: string } {
  const row = typeof idOrCode === 'number' ? db.get('SELECT id, code, name, type FROM warehouses WHERE id = ?', idOrCode) : db.get('SELECT id, code, name, type FROM warehouses WHERE code = ?', idOrCode);
  if (!row) throw new HttpError(404, `仓库不存在：${idOrCode}`, 'NOT_FOUND');
  return row as { id: number; code: string; name: string; type: string };
}
