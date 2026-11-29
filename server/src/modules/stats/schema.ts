import { defineTable } from '../../db/schema.ts';
export const tables = [
  defineTable({
    name: 'custom_reports',
    columns: {
      name: 'TEXT NOT NULL',
      dimension: "TEXT NOT NULL DEFAULT 'day'",
      metrics: 'JSON NOT NULL DEFAULT \'["sales","units"]\'',
      filters: "JSON NOT NULL DEFAULT '{}'",
      created_by: 'INTEGER',
    },
  }),
];
