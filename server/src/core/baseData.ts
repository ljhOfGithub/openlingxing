import { CURRENCIES } from '../../../shared/marketplaces.ts';
import { ROLE_PRESETS } from '../../../shared/permissions.ts';
import type { Db } from '../db/db.ts';
import { hashPassword } from '../lib/auth.ts';
import { config } from '../lib/config.ts';

export const DEFAULT_SETTINGS: Record<string, unknown> = {
  company: {
    name: '星海跨境科技有限公司',
    shortName: '星海跨境',
    countryCode: 'CN',
    currency: 'CNY',
    timezone: 'Asia/Shanghai',
    fiscalYearStart: '01-01',
    address: '深圳市南山区科技园',
    contact: 'finance@example.com',
  },
  finance: {
    /** fifo | moving_avg | month_avg */
    costMethod: 'moving_avg',
    includeFirstLegInCost: true,
    allocateStoreFeesBy: 'units',
    closingDay: 'month_end',
    receivablePredictionDays: 14,
  },
  numbering: {
    purchase_order: 'PO',
    purchase_return: 'PR',
    payment_request: 'QK',
    shipment: 'FBA',
    overseas_stocking: 'HW',
    transfer: 'DB',
    stocktaking: 'PD',
    adjustment: 'TZ',
    stock_in: 'RK',
    stock_out: 'CK',
    first_leg: 'TC',
    processing: 'JG',
    service_ticket: 'GD',
    invoice: 'INV',
    wave: 'BC',
    platform_order: 'PW',
  },
  ops: {
    defaultDateRangeDays: 30,
    orderReplySlaHours: 24,
    defaultSafetyStockDays: 15,
    defaultTargetCoverDays: 45,
  },
  ads: {
    defaultAcosTarget: 0.3,
    rulesCheckIntervalMinutes: 60,
  },
  warnings: {
    cooldownHours: 24,
  },
  notifications: {
    channels: ['in_app', 'email'],
  },
};

/** Idempotent: roles, departments, admin user, exchange rates and default settings. */
export function ensureBaseData(db: Db): void {
  db.tx(() => {
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      if (!db.get('SELECT key FROM settings WHERE key = ?', key)) db.insert('settings', { key, value });
    }
    for (const [currency, meta] of Object.entries(CURRENCIES)) {
      if (!db.get('SELECT currency FROM exchange_rates WHERE currency = ?', currency)) db.insert('exchange_rates', { currency, rate: meta.rateToCny, source: 'default' });
    }
    if (db.count('roles') === 0) {
      for (const preset of ROLE_PRESETS) db.insert('roles', { code: preset.code, name: preset.name, description: preset.description, permissions: preset.permissions, data_scope: { stores: 'all', products: 'all' }, is_system: 1, sort: preset.code === 'admin' ? 0 : 1 });
    }
    if (db.count('departments') === 0) {
      const root = db.insert<{ id: number }>('departments', { name: '星海跨境', code: 'HQ', sort: 0 });
      const children: Array<[string, string, number]> = [
        ['运营部', 'OPS', 1],
        ['广告组', 'ADS', 2],
        ['供应链部', 'SCM', 3],
        ['采购组', 'PUR', 4],
        ['仓储物流组', 'WMS', 5],
        ['财务部', 'FIN', 6],
        ['客服部', 'CS', 7],
        ['技术部', 'IT', 8],
      ];
      for (const [name, code, sort] of children) db.insert('departments', { name, code, sort });
    }
    if (db.count('users') === 0) {
      const adminRole = db.get<{ id: number }>("SELECT id FROM roles WHERE code = 'admin'");
      db.insert('users', {
        username: config.adminUsername,
        password_hash: hashPassword(config.adminPassword),
        name: '系统管理员',
        email: 'admin@example.com',
        title: '管理员',
        role_id: adminRole!.id,
        status: 'active',
        is_system: 1,
      });
    }
  });
}
