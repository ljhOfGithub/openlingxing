import { defineTable, type TableDef } from '../../db/schema.ts';

export const tables: TableDef[] = [
  defineTable({
    name: 'replenishment_plans',
    comment: '补货计划',
    columns: {
      plan_no: 'TEXT NOT NULL UNIQUE',
      name: 'TEXT NOT NULL',
      scope: "TEXT NOT NULL DEFAULT 'fba'",
      status: "TEXT NOT NULL DEFAULT 'open'",
      items: "JSON NOT NULL DEFAULT '[]'",
      channel: "TEXT NOT NULL DEFAULT 'express'",
      notes: 'TEXT',
      created_by: 'INTEGER',
      converted_at: 'TEXT',
      converted_to: 'TEXT',
    },
    indexes: ['status', 'scope'],
  }),
  defineTable({
    name: 'sku_replenish_settings',
    comment: 'SKU 补货参数覆盖（按范围）',
    columns: {
      sku_id: 'INTEGER NOT NULL',
      scope_key: "TEXT NOT NULL DEFAULT 'fba'",
      lead_time_days: 'INTEGER',
      safety_stock_days: 'INTEGER',
      target_cover_days: 'INTEGER',
      min_order_qty: 'INTEGER',
      order_multiple: 'INTEGER',
      replenish_enabled: 'BOOLEAN NOT NULL DEFAULT 1',
      notes: 'TEXT',
    },
    indexes: ['sku_id', 'scope_key'],
    unique: [['sku_id', 'scope_key']],
  }),
];
