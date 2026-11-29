import {defineTable} from '../../db/schema.ts';
export const tables=[
 defineTable({name:'keyword_monitors',columns:{store_id:'INTEGER NOT NULL',asin:'TEXT NOT NULL',keyword:'TEXT NOT NULL',marketplace:"TEXT NOT NULL DEFAULT 'US'",enabled:'BOOLEAN NOT NULL DEFAULT 1',mode:"TEXT NOT NULL DEFAULT 'demo'"},unique:[['store_id','asin','keyword']]}),
 defineTable({name:'keyword_rank_history',columns:{monitor_id:'INTEGER NOT NULL',date:'TEXT NOT NULL',organic_rank:'INTEGER',sponsored_rank:'INTEGER',source:"TEXT NOT NULL DEFAULT 'manual'"},unique:[['monitor_id','date']]}),
 defineTable({name:'competitors',columns:{store_id:'INTEGER NOT NULL',asin:'TEXT NOT NULL',title:'TEXT NOT NULL',price:'REAL NOT NULL DEFAULT 0',rating:'REAL NOT NULL DEFAULT 0',reviews_count:'INTEGER NOT NULL DEFAULT 0',bsr:'INTEGER',launch_date:'TEXT',mode:"TEXT NOT NULL DEFAULT 'demo'"},unique:[['store_id','asin']]}),
 defineTable({name:'competitor_observations',columns:{competitor_id:'INTEGER NOT NULL',date:'TEXT NOT NULL',price:'REAL NOT NULL',rating:'REAL',reviews_count:'INTEGER',bsr:'INTEGER'},unique:[['competitor_id','date']]}),
 defineTable({name:'repricer_rules',columns:{store_id:'INTEGER NOT NULL',listing_id:'INTEGER NOT NULL',name:'TEXT NOT NULL',min_price:'REAL NOT NULL',max_price:'REAL NOT NULL',step:'REAL NOT NULL DEFAULT 0.01',competitor_id:'INTEGER',enabled:'BOOLEAN NOT NULL DEFAULT 1',last_run_at:'TEXT'}}),
 defineTable({name:'repricer_logs',columns:{rule_id:'INTEGER NOT NULL',listing_id:'INTEGER NOT NULL',old_price:'REAL NOT NULL',new_price:'REAL NOT NULL',reason:'TEXT NOT NULL',mode:"TEXT NOT NULL DEFAULT 'local'"}}),
 defineTable({name:'patent_records',columns:{number:'TEXT NOT NULL UNIQUE',title:'TEXT NOT NULL',country:'TEXT NOT NULL',applicant:'TEXT',url:'TEXT',status:'TEXT',source:"TEXT NOT NULL DEFAULT 'manual'"}}),
];
