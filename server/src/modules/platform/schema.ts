import { defineTable } from '../../db/schema.ts';
export const tables = [
  defineTable({
    name: 'publish_templates',
    columns: {
      name: 'TEXT NOT NULL',
      platform: 'TEXT NOT NULL',
      title_suffix: 'TEXT',
      description: 'TEXT',
      category: 'TEXT',
      currency: 'TEXT',
      price_multiplier: 'REAL NOT NULL DEFAULT 1',
    },
  }),
  defineTable({
    name: 'publish_tasks',
    columns: {
      store_id: 'INTEGER NOT NULL',
      template_id: 'INTEGER NOT NULL',
      sku_ids: "JSON NOT NULL DEFAULT '[]'",
      drafts: "JSON NOT NULL DEFAULT '[]'",
      status: "TEXT NOT NULL DEFAULT 'draft'",
      mode: "TEXT NOT NULL DEFAULT 'demo'",
      created_by: 'INTEGER',
    },
  }),
  defineTable({
    name: 'platform_stock_rules',
    columns: {
      store_id: 'INTEGER NOT NULL',
      name: 'TEXT NOT NULL',
      warehouse_id: 'INTEGER NOT NULL',
      safety_qty: 'INTEGER NOT NULL DEFAULT 5',
      ratio: 'REAL NOT NULL DEFAULT 1',
      enabled: 'BOOLEAN NOT NULL DEFAULT 0',
      last_run_at: 'TEXT',
    },
  }),
  defineTable({
    name: 'platform_sync_runs',
    columns: {
      store_id: 'INTEGER NOT NULL',
      kind: 'TEXT NOT NULL',
      status: 'TEXT NOT NULL',
      count: 'INTEGER NOT NULL DEFAULT 0',
      message: 'TEXT',
      mode: "TEXT NOT NULL DEFAULT 'demo'",
      created_by: 'INTEGER',
    },
  }),
  defineTable({
    name: 'platform_stocking',
    columns: {
      store_id: 'INTEGER NOT NULL',
      name: 'TEXT NOT NULL',
      warehouse_id: 'INTEGER NOT NULL',
      source_warehouse_id: 'INTEGER NOT NULL',
      sku_id: 'INTEGER NOT NULL',
      qty: 'REAL NOT NULL',
      unit_cost_cny: 'REAL',
      status: "TEXT NOT NULL DEFAULT 'draft'",
      shipped_at: 'TEXT',
      received_at: 'TEXT',
    },
  }),
];
