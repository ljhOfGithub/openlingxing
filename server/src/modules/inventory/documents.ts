import { defineTable, type TableDef } from '../../db/schema.ts';

/** Stock documents. Every document posts through `stock.ts` once it reaches its posting state. */

const docColumns = {
  doc_no: 'TEXT NOT NULL UNIQUE',
  status: "TEXT NOT NULL DEFAULT 'draft'",
  items: "JSON NOT NULL DEFAULT '[]'",
  reason: 'TEXT',
  approval_id: 'INTEGER',
  created_by: 'INTEGER',
  approved_at: 'TEXT',
  posted_at: 'TEXT',
  notes: 'TEXT',
};

export const documentTables: TableDef[] = [
  defineTable({
    name: 'stock_in_orders',
    comment: '其他入库单',
    columns: { ...docColumns, warehouse_id: 'INTEGER NOT NULL', category: "TEXT NOT NULL DEFAULT 'other'" },
    indexes: ['warehouse_id,status', 'category'],
  }),
  defineTable({
    name: 'stock_out_orders',
    comment: '其他出库单',
    columns: { ...docColumns, warehouse_id: 'INTEGER NOT NULL', category: "TEXT NOT NULL DEFAULT 'other'" },
    indexes: ['warehouse_id,status', 'category'],
  }),
  defineTable({
    name: 'transfer_orders',
    comment: '调拨单',
    columns: { ...docColumns, from_warehouse_id: 'INTEGER NOT NULL', to_warehouse_id: 'INTEGER NOT NULL', tracking_no: 'TEXT', shipped_at: 'TEXT', received_at: 'TEXT' },
    indexes: ['from_warehouse_id,to_warehouse_id,status', 'status'],
  }),
  defineTable({
    name: 'stocktaking_orders',
    comment: '盘点单',
    columns: {
      doc_no: 'TEXT NOT NULL UNIQUE',
      warehouse_id: 'INTEGER NOT NULL',
      status: "TEXT NOT NULL DEFAULT 'pending'",
      items: "JSON NOT NULL DEFAULT '[]'",
      started_at: 'TEXT',
      completed_at: 'TEXT',
      counted_by: 'INTEGER',
      total_items: 'INTEGER NOT NULL DEFAULT 0',
      diff_items: 'INTEGER NOT NULL DEFAULT 0',
      diff_rate: 'REAL NOT NULL DEFAULT 0',
      notes: 'TEXT',
    },
    indexes: ['warehouse_id,status'],
  }),
  defineTable({
    name: 'adjustment_orders',
    comment: '库存调整单',
    columns: { ...docColumns, warehouse_id: 'INTEGER NOT NULL', category: "TEXT NOT NULL DEFAULT 'other'" },
    indexes: ['warehouse_id,status'],
  }),
  defineTable({
    name: 'quality_checks',
    comment: '收货质检',
    columns: {
      qc_no: 'TEXT NOT NULL UNIQUE',
      warehouse_id: 'INTEGER NOT NULL',
      sku_id: 'INTEGER NOT NULL',
      qty: 'REAL NOT NULL',
      passed_qty: 'REAL NOT NULL DEFAULT 0',
      failed_qty: 'REAL NOT NULL DEFAULT 0',
      status: "TEXT NOT NULL DEFAULT 'pending'",
      source_type: 'TEXT',
      source_id: 'INTEGER',
      inspector_id: 'INTEGER',
      inspected_at: 'TEXT',
      notes: 'TEXT',
    },
    indexes: ['warehouse_id,status', 'sku_id'],
  }),
  defineTable({
    name: 'awd_tasks',
    comment: 'AWD 入库 / 出库任务',
    columns: {
      task_no: 'TEXT NOT NULL UNIQUE',
      store_id: 'INTEGER NOT NULL',
      type: "TEXT NOT NULL DEFAULT 'inbound'",
      status: "TEXT NOT NULL DEFAULT 'requested'",
      items: "JSON NOT NULL DEFAULT '[]'",
      tracking_no: 'TEXT',
      shipment_id: 'TEXT',
      address: 'TEXT',
      requested_at: 'TEXT',
      completed_at: 'TEXT',
      notes: 'TEXT',
    },
    indexes: ['store_id,type,status'],
  }),
];
