import { defineTable } from '../../db/schema.ts';
export const tables = [
  defineTable({
    name: 'ai_runs',
    columns: {
      user_id: 'INTEGER NOT NULL',
      task: 'TEXT NOT NULL',
      prompt: 'TEXT NOT NULL',
      result: 'TEXT',
      provider: 'TEXT NOT NULL',
      model: 'TEXT',
      status: 'TEXT NOT NULL',
      error: 'TEXT',
      duration_ms: 'INTEGER NOT NULL DEFAULT 0',
    },
  }),
];
