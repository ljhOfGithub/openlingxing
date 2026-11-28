/**
 * Command line: `npm run cli -- <command>`
 *   seed [--days 120] [--today YYYY-MM-DD]   rebuild the demo dataset (drops all tables first)
 *   migrate                                   create / upgrade tables
 *   create-user <username> <password> [--admin] [--name 显示名]
 *   reset-password <username> <password>
 */
import { hashPassword } from './lib/auth.ts';
import { config } from './lib/config.ts';
import { runEnsure, runSeed } from './db/seed.ts';
import { loadModules } from './core/loader.ts';
import { coreTables } from './core/schema.ts';
import { ensureBaseData } from './core/baseData.ts';
import { Db, openDatabase } from './db/db.ts';

const args = process.argv.slice(2);
const command = args[0] ?? 'help';
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const db = new Db(openDatabase(config.dbPath));
// OLX_MODULES=purchase,inventory restricts the run to a subset of modules (used while developing one module in isolation)
const only = process.env.OLX_MODULES ? process.env.OLX_MODULES.split(',').map((m) => m.trim()).filter(Boolean) : undefined;
const modules = await loadModules(only);
db.register(coreTables);
for (const m of modules) db.register(m.tables);
db.migrate();
ensureBaseData(db);
const seeds = modules.map((m) => m.seed).filter((s): s is NonNullable<typeof s> => !!s);
runEnsure(db, seeds);

switch (command) {
  case 'seed': {
    // seeds are deterministic and use fixed codes/ids, so a rebuild always starts from empty tables
    const t0 = Date.now();
    db.dropAll();
    db.migrate();
    ensureBaseData(db);
    runEnsure(db, seeds);
    const result = runSeed(db, seeds, { days: Number(flag('days') ?? 120), today: flag('today') });
    console.log(`Demo data rebuilt in ${Date.now() - t0}ms`);
    for (const line of result.ran) console.log(`  - ${line}`);
    break;
  }
  case 'migrate':
    console.log(`Schema is up to date (${db.tableNames().length} tables)`);
    break;
  case 'create-user': {
    const [username, password] = args.slice(1);
    if (!username || !password) throw new Error('usage: create-user <username> <password> [--admin] [--name 显示名]');
    const isAdmin = args.includes('--admin');
    const role = db.get<{ id: number }>('SELECT id FROM roles WHERE code = ?', isAdmin ? 'admin' : 'viewer');
    db.insert('users', { username, password_hash: hashPassword(password), name: flag('name') ?? username, role_id: role!.id, status: 'active' });
    console.log(`User "${username}" created (${isAdmin ? 'admin' : 'viewer'})`);
    break;
  }
  case 'reset-password': {
    const [username, password] = args.slice(1);
    if (!username || !password) throw new Error('usage: reset-password <username> <password>');
    const changes = db.updateWhere('users', { password_hash: hashPassword(password) }, { username });
    db.run('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE username = ?)', username);
    console.log(changes ? `Password for "${username}" updated` : `User "${username}" not found`);
    break;
  }
  default:
    console.log(`openlingxing CLI ${config.app.version}

  seed [--days 120] [--today YYYY-MM-DD]   rebuild the demo dataset (drops all tables first)
  migrate                                   create / upgrade tables
  create-user <username> <password> [--admin] [--name 显示名]
  reset-password <username> <password>

DB: ${config.dbPath}`);
}

db.raw.close();
