import type { SeedContext, SeedDef } from '../../db/seed.ts';
import { nextNo } from '../../db/seed.ts';
import { postMovements, reserve } from '../inventory/stock.ts';

/**
 * FBA 发货单（近 60 天，各状态）与海外仓备货单 —— 发货出库 / 海外仓入库均真实过账.
 * Runs before the logistics seed so first-leg orders can reference the shipments.
 */
const FC: Record<string, string[]> = {
  US: ['LAX9', 'ONT8', 'LGB8', 'SBD1', 'SMF3', 'SEA8', 'DFW6'],
  CA: ['YYZ1', 'YOW1'],
  UK: ['LHR4', 'MAN3', 'XLG1', 'BRS1'],
  DE: ['FRA3', 'STR1', 'LEJ1', 'EDE4'],
  JP: ['NRT1', 'KIX1', 'NGO2'],
  AU: ['SYD1', 'MEL3'],
};

const seed: SeedDef = {
  order: 58,
  description: '发货：FBA 发货单 / 海外仓备货单',
  run(ctx) {
    const { db, rng, today } = ctx;
    const whId = ctx.shared.warehouseIds as Record<string, number>;
    const zhao = db.get<{ id: number }>(
      "SELECT id FROM users WHERE username = 'zhaoqiang'",
    )!.id;
    const at = (daysAgo: number) =>
      `${addDays(today, -daysAgo)}T${String(rng.int(8, 18)).padStart(2, '0')}:${String(rng.int(0, 59)).padStart(2, '0')}:00.000Z`;
    const stores = db.all<{ id: number; marketplace: string; name: string }>(
      "SELECT id, marketplace, name FROM stores WHERE platform = 'amazon' ORDER BY id",
    );
    const skus = db.all<{
      id: number;
      sku: string;
      weight_g: number;
      unit_cost: number;
      length_cm: number;
      width_cm: number;
      height_cm: number;
    }>(
      'SELECT id, sku, weight_g, unit_cost, length_cm, width_cm, height_cm FROM skus WHERE status = ?',
      'active',
    );
    const listings = new Map(
      db
        .all<{
          id: number;
          sku_id: number;
          store_id: number;
          fnsku: string | null;
          launch_date: string | null;
        }>('SELECT id, sku_id, store_id, fnsku, launch_date FROM listings')
        .map((l) => [`${l.sku_id}|${l.store_id}`, l]),
    );

    // FBA shipments: 2 per store over the last 60 days
    let seq = 0;
    for (const store of stores) {
      for (let i = 0; i < 2; i++) {
        const daysAgo = 8 + i * 22 + rng.int(0, 6);
        // only ship SKUs that actually have stock in the default warehouse
        const stocked = skus.filter(
          (s) =>
            (db.get<{ available: number }>(
              'SELECT available FROM stock WHERE sku_id = ? AND warehouse_id = ?',
              s.id,
              whId['SZ-QH'],
            )?.available ?? 0) >= 60,
        );
        const pool = rng.pickMany(stocked, rng.int(2, 5));
        const items = pool.map((s) => {
          const listing = listings.get(`${s.id}|${store.id}`);
          const stock =
            db.get<{ available: number }>(
              'SELECT available FROM stock WHERE sku_id = ? AND warehouse_id = ?',
              s.id,
              whId['SZ-QH'],
            )?.available ?? 0;
          const qty = Math.max(
            10,
            Math.min(Math.round(stock * rng.float(0.15, 0.35)), 200),
          );
          return {
            sku_id: s.id,
            fnsku: listing?.fnsku ?? `X00${rng.string(8)}`,
            qty_planned: qty,
            unit_cost: s.unit_cost,
            box_no: rng.int(1, 3),
          };
        });
        const weight = round2(
          items.reduce(
            (a, it) =>
              a +
              it.qty_planned * skus.find((s) => s.id === it.sku_id)!.weight_g,
            0,
          ) / 1000,
        );
        const boxes = Math.max(1, Math.ceil(weight / 20));
        const status =
          daysAgo > 40
            ? rng.chance(0.85)
              ? 'closed'
              : 'delivered'
            : daysAgo > 25
              ? rng.pick(['delivered', 'checked_in', 'in_transit'])
              : daysAgo > 12
                ? rng.pick(['in_transit', 'in_transit', 'checked_in'])
                : rng.pick(['label_created', 'in_transit', 'packing']);
        seq++;
        const fc = rng.pick(FC[store.marketplace] ?? FC.US!);
        const shipped = [
          'in_transit',
          'checked_in',
          'delivered',
          'closed',
        ].includes(status);
        const tracking = shipped
          ? `FBA${String(15000000 + seq * 137)}${store.marketplace}`
          : null;
        const row = db.insert<{ id: number }>('fba_shipments', {
          shipment_no: nextNo(db, 'shipment', 'FBA', 6, '26'),
          shipment_id: `FBA${String(15000000 + seq * 137)}`,
          store_id: store.id,
          warehouse_id: whId['SZ-QH'],
          destination_fc: fc,
          destination_name: `${store.marketplace} ${fc}`,
          address_json: {
            line1: `${rng.int(100, 9999)} Amazon Way`,
            city: fc,
            state: store.marketplace,
            country: store.marketplace,
          },
          boxes,
          total_weight_kg: weight,
          declared_value: round2(
            items.reduce((a, it) => a + it.qty_planned * it.unit_cost, 0) / 7.1,
          ),
          freight_cost: round2(weight * rng.float(9, 28)),
          vat_no: ['UK', 'DE'].includes(store.marketplace)
            ? 'DE123456789'
            : null,
          is_factory_direct: rng.chance(0.15),
          transparency: rng.chance(0.2),
          status,
          tracking_no: tracking,
          shipped_at: shipped ? at(daysAgo) : null,
          delivered_at: ['delivered', 'closed'].includes(status)
            ? at(Math.max(0, daysAgo - 18))
            : null,
          closed_at: status === 'closed' ? at(Math.max(0, daysAgo - 10)) : null,
          created_by: zhao,
          remarks: i === 0 ? '旺季备货' : '',
        });
        db.insertMany(
          'fba_shipment_items',
          items.map((it) => ({
            shipment_id: row.id,
            ...it,
            qty_shipped: shipped ? it.qty_planned : 0,
            qty_received: ['delivered', 'closed'].includes(status)
              ? it.qty_planned
              : 0,
            qty_damaged:
              ['delivered', 'closed'].includes(status) && rng.chance(0.2)
                ? rng.int(0, 3)
                : 0,
            allocated_cost: round2(
              (weight
                ? (it.qty_planned *
                    skus.find((s) => s.id === it.sku_id)!.weight_g) /
                  1000 /
                  weight
                : 0) *
                (round2(weight * rng.float(9, 28)) /
                  Math.max(1, it.qty_planned)),
            ),
          })),
        );
        db.insert('shipping_events', {
          ref_type: 'fba_shipments',
          ref_id: row.id,
          action: 'create',
          detail: `创建发货单，${items.length} 个 SKU`,
          created_by: zhao,
        });
        if (status === 'label_created')
          for (const it of items)
            reserve(db, it.sku_id, whId['SZ-QH']!, it.qty_planned, 1);
        if (shipped) {
          postMovements(
            db,
            items.map((it) => ({
              sku_id: it.sku_id,
              warehouse_id: whId['SZ-QH']!,
              qty: -it.qty_planned,
              type: 'shipment_out',
              ref_type: 'fba_shipments',
              ref_id: row.id,
              occurred_at: at(daysAgo),
              created_by: zhao,
              remark: `FBA 发货 ${String(db.findById<{ shipment_no: string }>('fba_shipments', row.id)!.shipment_no)}`,
            })),
          );
          db.insert('shipping_events', {
            ref_type: 'fba_shipments',
            ref_id: row.id,
            action: 'ship',
            detail: `已发货，跟踪号 ${tracking}`,
            created_by: zhao,
          });
        }
        if (['delivered', 'closed'].includes(status))
          db.insert('shipping_events', {
            ref_type: 'fba_shipments',
            ref_id: row.id,
            action: 'delivered',
            detail: `Amazon ${fc} 已签收`,
            created_by: zhao,
          });
      }
    }

    // overseas stocking orders: local → US-NJ / US-LA / DE-FRA
    const overseas: Array<[string, number]> = [
      ['US-NJ', 35],
      ['US-NJ', 12],
      ['US-LA', 28],
      ['DE-FRA', 50],
      ['US-LA', 6],
    ];
    let oseq = 0;
    for (const [code, daysAgo] of overseas) {
      oseq++;
      const pool = rng.pickMany(
        skus.filter(
          (s) =>
            s.weight_g < 1500 &&
            (db.get<{ available: number }>(
              'SELECT available FROM stock WHERE sku_id = ? AND warehouse_id = ?',
              s.id,
              whId['SZ-QH'],
            )?.available ?? 0) >= 120,
        ),
        rng.int(2, 4),
      );
      const items = pool.map((s) => ({
        sku_id: s.id,
        qty_planned: rng.int(20, 80),
        unit_cost: s.unit_cost,
      }));
      const weight = round2(
        items.reduce(
          (a, it) =>
            a + it.qty_planned * skus.find((s) => s.id === it.sku_id)!.weight_g,
          0,
        ) / 1000,
      );
      const status =
        daysAgo > 30
          ? 'received'
          : daysAgo > 10
            ? rng.pick(['in_transit', 'received'])
            : rng.pick(['packing', 'approved', 'in_transit']);
      const shipped = ['in_transit', 'received'].includes(status);
      const row = db.insert<{ id: number }>('overseas_stocking_orders', {
        order_no: nextNo(db, 'overseas_stocking', 'HW', 6, '26'),
        warehouse_id: whId[code]!,
        source_warehouse_id: whId['SZ-QH']!,
        channel_kind: code === 'DE-FRA' ? 'sea' : rng.pick(['air', 'sea']),
        boxes: Math.max(1, Math.ceil(weight / 25)),
        actual_weight_kg: weight,
        chargeable_weight_kg: Math.ceil(weight * 1.1 * 10) / 10,
        freight_cost: round2(weight * (code === 'DE-FRA' ? 8.2 : 26)),
        status,
        tracking_no: shipped
          ? `HW${String(oseq).padStart(4, '0')}${code.slice(3)}`
          : null,
        shipped_at: shipped ? at(daysAgo) : null,
        received_at:
          status === 'received' ? at(Math.max(0, daysAgo - 20)) : null,
        created_by: zhao,
        remarks: '',
      });
      db.insertMany(
        'overseas_stocking_items',
        items.map((it) => ({
          order_id: row.id,
          ...it,
          qty_shipped: shipped ? it.qty_planned : 0,
          qty_received: status === 'received' ? it.qty_planned : 0,
        })),
      );
      if (shipped) {
        postMovements(
          db,
          items.map((it) => ({
            sku_id: it.sku_id,
            warehouse_id: whId['SZ-QH']!,
            qty: -it.qty_planned,
            type: 'overseas_out',
            ref_type: 'overseas_stocking',
            ref_id: row.id,
            occurred_at: at(daysAgo),
            created_by: zhao,
            remark: '海外仓备货发货',
          })),
        );
        for (const it of items)
          db.run(
            'INSERT INTO stock (sku_id, warehouse_id, in_transit) VALUES (?, ?, ?) ON CONFLICT(sku_id, warehouse_id) DO UPDATE SET in_transit = in_transit + excluded.in_transit',
            it.sku_id,
            whId[code],
            it.qty_planned,
          );
      }
      if (status === 'received') {
        postMovements(
          db,
          items.map((it) => ({
            sku_id: it.sku_id,
            warehouse_id: whId[code]!,
            qty: it.qty_planned,
            type: 'overseas_in',
            ref_type: 'overseas_stocking',
            ref_id: row.id,
            unit_cost: round2(
              it.unit_cost +
                ((it.qty_planned *
                  skus.find((s) => s.id === it.sku_id)!.weight_g) /
                  1000 /
                  weight) *
                  (round2(weight * (code === 'DE-FRA' ? 8.2 : 26)) /
                    Math.max(1, it.qty_planned)),
            ),
            lot_no: String(
              db.findById<{ order_no: string }>(
                'overseas_stocking_orders',
                row.id,
              )!.order_no,
            ),
            occurred_at: at(Math.max(0, daysAgo - 20)),
            created_by: zhao,
            remark: '海外仓签收入库（头程已分摊）',
          })),
        );
        for (const it of items)
          db.run(
            'UPDATE stock SET in_transit = MAX(0, in_transit - ?) WHERE sku_id = ? AND warehouse_id = ?',
            it.qty_planned,
            it.sku_id,
            whId[code],
          );
      }
      db.insert('shipping_events', {
        ref_type: 'overseas_stocking',
        ref_id: row.id,
        action: 'create',
        detail: `创建海外仓备货单 → ${code}`,
        created_by: zhao,
      });
    }
    ctx.shared.fbaShipments = seq;
  },
};

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export default seed;
