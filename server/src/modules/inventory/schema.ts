import { defineTable, type TableDef } from '../../db/schema.ts';
import { documentTables } from './documents.ts';

/**
 * Inventory core: warehouses, bin locations, stock levels, cost lots and the movement ledger.
 * Stock documents (入库/出库/调拨/盘点/调整) are defined in `documents.ts` and all go through
 * the service in `stock.ts`.
 */
export const coreTables: TableDef[] = [
  defineTable({
    name: 'warehouses',
    columns: {
      code: 'TEXT NOT NULL UNIQUE',
      name: 'TEXT NOT NULL',
      type: "TEXT NOT NULL DEFAULT 'local'", // local | overseas | fba | awd | platform | third_party | virtual
      provider: 'TEXT',
      country: 'TEXT',
      currency: "TEXT NOT NULL DEFAULT 'CNY'",
      address: 'TEXT',
      contact: 'TEXT',
      phone: 'TEXT',
      is_default: 'BOOLEAN NOT NULL DEFAULT 0',
      status: "TEXT NOT NULL DEFAULT 'active'",
      capacity: 'INTEGER',
      notes: 'TEXT',
    },
    indexes: ['type', 'status'],
  }),
  defineTable({
    name: 'locations',
    comment: '库位',
    columns: {
      warehouse_id: 'INTEGER NOT NULL',
      code: 'TEXT NOT NULL',
      zone: 'TEXT',
      capacity: 'INTEGER NOT NULL DEFAULT 0',
      status: "TEXT NOT NULL DEFAULT 'active'",
    },
    indexes: ['warehouse_id'],
    unique: [['warehouse_id', 'code']],
  }),
  defineTable({
    name: 'stock',
    comment: '库存余量（SKU × 仓库）',
    columns: {
      sku_id: 'INTEGER NOT NULL',
      warehouse_id: 'INTEGER NOT NULL',
      available: 'REAL NOT NULL DEFAULT 0',
      reserved: 'REAL NOT NULL DEFAULT 0',
      locked: 'REAL NOT NULL DEFAULT 0',
      damaged: 'REAL NOT NULL DEFAULT 0',
      in_transit: 'REAL NOT NULL DEFAULT 0',
    },
    primaryKey: ['sku_id', 'warehouse_id'],
  }),
  defineTable({
    name: 'stock_lots',
    comment: '成本批次（FIFO）',
    columns: {
      sku_id: 'INTEGER NOT NULL',
      warehouse_id: 'INTEGER NOT NULL',
      lot_no: 'TEXT NOT NULL',
      qty: 'REAL NOT NULL',
      unit_cost: 'REAL NOT NULL',
      bucket: "TEXT NOT NULL DEFAULT 'available'",
      received_at: 'TEXT NOT NULL',
      source_type: 'TEXT',
      source_id: 'INTEGER',
    },
    indexes: ['sku_id,warehouse_id,received_at', 'lot_no'],
  }),
  defineTable({
    name: 'stock_movements',
    comment: '库存流水',
    columns: {
      sku_id: 'INTEGER NOT NULL',
      warehouse_id: 'INTEGER NOT NULL',
      qty: 'REAL NOT NULL',
      type: 'TEXT NOT NULL',
      bucket: "TEXT NOT NULL DEFAULT 'available'",
      ref_type: 'TEXT',
      ref_id: 'TEXT',
      lot_id: 'INTEGER',
      unit_cost: 'REAL',
      balance_after: 'REAL NOT NULL DEFAULT 0',
      occurred_at: 'TEXT NOT NULL',
      created_by: 'INTEGER',
      remark: 'TEXT',
    },
    indexes: ['sku_id,warehouse_id,occurred_at', 'type', 'ref_type,ref_id', 'occurred_at'],
  }),
];

/** tables exported for the module loader (core + documents) */
export const tables: TableDef[] = [...coreTables, ...documentTables];
