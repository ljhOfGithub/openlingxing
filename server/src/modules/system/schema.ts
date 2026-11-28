import { defineTable, type TableDef } from '../../db/schema.ts';

export const tables: TableDef[] = [
  defineTable({
    name: 'tags',
    comment: '标签（产品 / Listing / 订单 / 业绩）',
    columns: {
      name: 'TEXT NOT NULL',
      type: "TEXT NOT NULL DEFAULT 'product'",
      color: "TEXT NOT NULL DEFAULT 'blue'",
      sort: 'INTEGER NOT NULL DEFAULT 0',
      notes: 'TEXT',
    },
    indexes: ['type'],
    unique: [['name', 'type']],
  }),
  defineTable({
    name: 'dictionaries',
    comment: '数据字典',
    columns: {
      type: 'TEXT NOT NULL',
      code: 'TEXT NOT NULL',
      label: 'TEXT NOT NULL',
      color: 'TEXT',
      sort: 'INTEGER NOT NULL DEFAULT 0',
      is_system: 'BOOLEAN NOT NULL DEFAULT 0',
      extra: 'JSON',
    },
    indexes: ['type'],
    unique: [['type', 'code']],
  }),
  defineTable({
    name: 'subscription_plans',
    columns: {
      code: 'TEXT NOT NULL UNIQUE',
      name: 'TEXT NOT NULL',
      price_monthly: 'REAL NOT NULL DEFAULT 0',
      seats_included: 'INTEGER NOT NULL DEFAULT 1',
      order_limit: 'INTEGER',
      features: 'JSON',
      is_current: 'BOOLEAN NOT NULL DEFAULT 0',
    },
  }),
  defineTable({
    name: 'subscriptions',
    columns: {
      plan_code: 'TEXT NOT NULL',
      seats: 'INTEGER NOT NULL DEFAULT 1',
      status: "TEXT NOT NULL DEFAULT 'active'",
      started_at: 'TEXT',
      renews_at: 'TEXT',
      addons: 'JSON',
      billing_contact: 'TEXT',
    },
  }),
  defineTable({
    name: 'store_sync_logs',
    comment: '店铺数据同步日志',
    columns: {
      store_id: 'INTEGER NOT NULL',
      task: 'TEXT NOT NULL',
      status: 'TEXT NOT NULL',
      message: 'TEXT',
      records: 'INTEGER NOT NULL DEFAULT 0',
      started_at: 'TEXT',
      finished_at: 'TEXT',
      triggered_by: 'TEXT',
    },
    indexes: ['store_id,created_at', 'task'],
  }),
];
