import { defineTable } from '../../db/schema.ts';
export const tables = [
  defineTable({
    name: 'bi_sources',
    columns: {
      name: 'TEXT NOT NULL',
      kind: "TEXT NOT NULL DEFAULT 'upload'",
      rows: "JSON NOT NULL DEFAULT '[]'",
      columns: "JSON NOT NULL DEFAULT '[]'",
      created_by: 'INTEGER',
    },
  }),
  defineTable({
    name: 'bi_datasets',
    columns: {
      name: 'TEXT NOT NULL',
      kind: "TEXT NOT NULL DEFAULT 'sales'",
      dimension: "TEXT NOT NULL DEFAULT 'day'",
      source_id: 'INTEGER',
      created_by: 'INTEGER',
    },
  }),
  defineTable({
    name: 'bi_charts',
    columns: {
      name: 'TEXT NOT NULL',
      dataset_id: 'INTEGER NOT NULL',
      chart_type: "TEXT NOT NULL DEFAULT 'bar'",
      dimension: "TEXT NOT NULL DEFAULT 'day'",
      metric: "TEXT NOT NULL DEFAULT 'sales'",
      created_by: 'INTEGER',
    },
  }),
  defineTable({
    name: 'bi_dashboards',
    columns: {
      name: 'TEXT NOT NULL',
      chart_ids: "JSON NOT NULL DEFAULT '[]'",
      created_by: 'INTEGER',
    },
  }),
];
