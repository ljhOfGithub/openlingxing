import { defineTable } from '../../db/schema.ts';
export const tables = [
  defineTable({
    name: 'warning_rules',
    columns: {
      name: 'TEXT NOT NULL',
      model_code: 'TEXT NOT NULL',
      store_id: 'INTEGER',
      threshold: 'REAL',
      enabled: 'BOOLEAN NOT NULL DEFAULT 1',
      level: "TEXT NOT NULL DEFAULT 'warn'",
    },
  }),
  defineTable({
    name: 'warning_events',
    columns: {
      rule_id: 'INTEGER NOT NULL',
      store_id: 'INTEGER',
      fingerprint: 'TEXT NOT NULL UNIQUE',
      model_code: 'TEXT NOT NULL',
      object_key: 'TEXT NOT NULL',
      title: 'TEXT NOT NULL',
      value: 'REAL NOT NULL',
      threshold: 'REAL NOT NULL',
      level: 'TEXT NOT NULL',
      status: "TEXT NOT NULL DEFAULT 'open'",
      first_seen: 'TEXT NOT NULL',
      last_seen: 'TEXT NOT NULL',
      acknowledged_by: 'INTEGER',
      resolved_at: 'TEXT',
    },
    indexes: ['status', 'store_id'],
  }),
];
