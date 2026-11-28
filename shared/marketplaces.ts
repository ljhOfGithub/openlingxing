/**
 * Amazon marketplace registry.
 * Exchange rates are CNY per 1 unit of the marketplace currency and are only
 * demo defaults; the real table lives in `exchange_rates` and is editable in
 * 系统设置 → 币种汇率.
 */
export interface Marketplace {
  code: string;
  name: string;
  country: string;
  countryCode: string;
  currency: string;
  timezone: string;
  language: string;
  domain: string;
  /** default CNY per 1 unit of currency */
  rateToCny: number;
  /** default VAT / sales-tax rate used by the pricing calculator */
  taxRate: number;
  region: 'NA' | 'EU' | 'FE' | 'ME' | 'SA' | 'AU';
}

export const MARKETPLACES: Marketplace[] = [
  { code: 'US', name: '美国', country: '美国', countryCode: 'US', currency: 'USD', timezone: 'America/Los_Angeles', language: 'en', domain: 'amazon.com', rateToCny: 7.1, taxRate: 0, region: 'NA' },
  { code: 'CA', name: '加拿大', country: '加拿大', countryCode: 'CA', currency: 'CAD', timezone: 'America/Toronto', language: 'en', domain: 'amazon.ca', rateToCny: 5.2, taxRate: 0.05, region: 'NA' },
  { code: 'MX', name: '墨西哥', country: '墨西哥', countryCode: 'MX', currency: 'MXN', timezone: 'America/Mexico_City', language: 'es', domain: 'amazon.com.mx', rateToCny: 0.39, taxRate: 0.16, region: 'NA' },
  { code: 'BR', name: '巴西', country: '巴西', countryCode: 'BR', currency: 'BRL', timezone: 'America/Sao_Paulo', language: 'pt', domain: 'amazon.com.br', rateToCny: 1.25, taxRate: 0, region: 'NA' },
  { code: 'UK', name: '英国', country: '英国', countryCode: 'GB', currency: 'GBP', timezone: 'Europe/London', language: 'en', domain: 'amazon.co.uk', rateToCny: 9.0, taxRate: 0.2, region: 'EU' },
  { code: 'DE', name: '德国', country: '德国', countryCode: 'DE', currency: 'EUR', timezone: 'Europe/Berlin', language: 'de', domain: 'amazon.de', rateToCny: 7.8, taxRate: 0.19, region: 'EU' },
  { code: 'FR', name: '法国', country: '法国', countryCode: 'FR', currency: 'EUR', timezone: 'Europe/Paris', language: 'fr', domain: 'amazon.fr', rateToCny: 7.8, taxRate: 0.2, region: 'EU' },
  { code: 'IT', name: '意大利', country: '意大利', countryCode: 'IT', currency: 'EUR', timezone: 'Europe/Rome', language: 'it', domain: 'amazon.it', rateToCny: 7.8, taxRate: 0.22, region: 'EU' },
  { code: 'ES', name: '西班牙', country: '西班牙', countryCode: 'ES', currency: 'EUR', timezone: 'Europe/Madrid', language: 'es', domain: 'amazon.es', rateToCny: 7.8, taxRate: 0.21, region: 'EU' },
  { code: 'NL', name: '荷兰', country: '荷兰', countryCode: 'NL', currency: 'EUR', timezone: 'Europe/Amsterdam', language: 'nl', domain: 'amazon.nl', rateToCny: 7.8, taxRate: 0.21, region: 'EU' },
  { code: 'SE', name: '瑞典', country: '瑞典', countryCode: 'SE', currency: 'SEK', timezone: 'Europe/Stockholm', language: 'sv', domain: 'amazon.se', rateToCny: 0.71, taxRate: 0.25, region: 'EU' },
  { code: 'PL', name: '波兰', country: '波兰', countryCode: 'PL', currency: 'PLN', timezone: 'Europe/Warsaw', language: 'pl', domain: 'amazon.pl', rateToCny: 1.85, taxRate: 0.23, region: 'EU' },
  { code: 'BE', name: '比利时', country: '比利时', countryCode: 'BE', currency: 'EUR', timezone: 'Europe/Brussels', language: 'nl', domain: 'amazon.com.be', rateToCny: 7.8, taxRate: 0.21, region: 'EU' },
  { code: 'IE', name: '爱尔兰', country: '爱尔兰', countryCode: 'IE', currency: 'EUR', timezone: 'Europe/Dublin', language: 'en', domain: 'amazon.ie', rateToCny: 7.8, taxRate: 0.23, region: 'EU' },
  { code: 'TR', name: '土耳其', country: '土耳其', countryCode: 'TR', currency: 'TRY', timezone: 'Europe/Istanbul', language: 'tr', domain: 'amazon.com.tr', rateToCny: 0.21, taxRate: 0.2, region: 'EU' },
  { code: 'JP', name: '日本', country: '日本', countryCode: 'JP', currency: 'JPY', timezone: 'Asia/Tokyo', language: 'ja', domain: 'amazon.co.jp', rateToCny: 0.047, taxRate: 0.1, region: 'FE' },
  { code: 'AU', name: '澳大利亚', country: '澳大利亚', countryCode: 'AU', currency: 'AUD', timezone: 'Australia/Sydney', language: 'en', domain: 'amazon.com.au', rateToCny: 4.7, taxRate: 0.1, region: 'AU' },
  { code: 'IN', name: '印度', country: '印度', countryCode: 'IN', currency: 'INR', timezone: 'Asia/Kolkata', language: 'en', domain: 'amazon.in', rateToCny: 0.083, taxRate: 0.18, region: 'FE' },
  { code: 'SG', name: '新加坡', country: '新加坡', countryCode: 'SG', currency: 'SGD', timezone: 'Asia/Singapore', language: 'en', domain: 'amazon.sg', rateToCny: 5.45, taxRate: 0.09, region: 'FE' },
  { code: 'AE', name: '阿联酋', country: '阿联酋', countryCode: 'AE', currency: 'AED', timezone: 'Asia/Dubai', language: 'ar', domain: 'amazon.ae', rateToCny: 1.94, taxRate: 0.05, region: 'ME' },
  { code: 'SA', name: '沙特阿拉伯', country: '沙特阿拉伯', countryCode: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', language: 'ar', domain: 'amazon.sa', rateToCny: 1.9, taxRate: 0.15, region: 'ME' },
  { code: 'EG', name: '埃及', country: '埃及', countryCode: 'EG', currency: 'EGP', timezone: 'Africa/Cairo', language: 'ar', domain: 'amazon.eg', rateToCny: 0.15, taxRate: 0.14, region: 'ME' },
  { code: 'ZA', name: '南非', country: '南非', countryCode: 'ZA', currency: 'ZAR', timezone: 'Africa/Johannesburg', language: 'en', domain: 'amazon.co.za', rateToCny: 0.39, taxRate: 0.15, region: 'SA' },
];

export const MARKETPLACE_MAP: Record<string, Marketplace> = Object.fromEntries(MARKETPLACES.map((m) => [m.code, m]));

export function getMarketplace(code: string | null | undefined): Marketplace | undefined {
  if (!code) return undefined;
  return MARKETPLACE_MAP[code] ?? MARKETPLACE_MAP[code.toUpperCase()];
}

export const CURRENCIES: Record<string, { name: string; symbol: string; rateToCny: number }> = {
  CNY: { name: '人民币', symbol: '¥', rateToCny: 1 },
  USD: { name: '美元', symbol: '$', rateToCny: 7.1 },
  EUR: { name: '欧元', symbol: '€', rateToCny: 7.8 },
  GBP: { name: '英镑', symbol: '£', rateToCny: 9.0 },
  JPY: { name: '日元', symbol: '¥', rateToCny: 0.047 },
  CAD: { name: '加元', symbol: 'C$', rateToCny: 5.2 },
  MXN: { name: '墨西哥比索', symbol: 'MX$', rateToCny: 0.39 },
  BRL: { name: '巴西雷亚尔', symbol: 'R$', rateToCny: 1.25 },
  AUD: { name: '澳元', symbol: 'A$', rateToCny: 4.7 },
  INR: { name: '印度卢比', symbol: '₹', rateToCny: 0.083 },
  SGD: { name: '新加坡元', symbol: 'S$', rateToCny: 5.45 },
  AED: { name: '阿联酋迪拉姆', symbol: 'د.إ', rateToCny: 1.94 },
  SAR: { name: '沙特里亚尔', symbol: '﷼', rateToCny: 1.9 },
  EGP: { name: '埃及镑', symbol: 'E£', rateToCny: 0.15 },
  ZAR: { name: '南非兰特', symbol: 'R', rateToCny: 0.39 },
  SEK: { name: '瑞典克朗', symbol: 'kr', rateToCny: 0.71 },
  PLN: { name: '波兰兹罗提', symbol: 'zł', rateToCny: 1.85 },
  TRY: { name: '土耳其里拉', symbol: '₺', rateToCny: 0.21 },
  HKD: { name: '港币', symbol: 'HK$', rateToCny: 0.91 },
  KRW: { name: '韩元', symbol: '₩', rateToCny: 0.0051 },
  TWD: { name: '新台币', symbol: 'NT$', rateToCny: 0.22 },
  VND: { name: '越南盾', symbol: '₫', rateToCny: 0.00028 },
  THB: { name: '泰铢', symbol: '฿', rateToCny: 0.2 },
  MYR: { name: '马来西亚林吉特', symbol: 'RM', rateToCny: 1.6 },
  IDR: { name: '印尼盾', symbol: 'Rp', rateToCny: 0.00044 },
  PHP: { name: '菲律宾比索', symbol: '₱', rateToCny: 0.125 },
  RUB: { name: '俄罗斯卢布', symbol: '₽', rateToCny: 0.083 },
  NZD: { name: '新西兰元', symbol: 'NZ$', rateToCny: 4.3 },
  CHF: { name: '瑞士法郎', symbol: 'Fr', rateToCny: 8.2 },
  CZK: { name: '捷克克朗', symbol: 'Kč', rateToCny: 0.31 },
};

/** Major export/retail countries used for FBM order distribution maps. */
export const COUNTRIES: Record<string, { name: string; nameEn: string; iso2: string; lat: number; lng: number }> = {
  US: { name: '美国', nameEn: 'United States', iso2: 'US', lat: 38, lng: -97 },
  CA: { name: '加拿大', nameEn: 'Canada', iso2: 'CA', lat: 56.1, lng: -106.3 },
  MX: { name: '墨西哥', nameEn: 'Mexico', iso2: 'MX', lat: 23.6, lng: -102.5 },
  BR: { name: '巴西', nameEn: 'Brazil', iso2: 'BR', lat: -14.2, lng: -51.9 },
  GB: { name: '英国', nameEn: 'United Kingdom', iso2: 'GB', lat: 54.4, lng: -2.9 },
  DE: { name: '德国', nameEn: 'Germany', iso2: 'DE', lat: 51.2, lng: 10.4 },
  FR: { name: '法国', nameEn: 'France', iso2: 'FR', lat: 46.2, lng: 2.2 },
  IT: { name: '意大利', nameEn: 'Italy', iso2: 'IT', lat: 41.9, lng: 12.6 },
  ES: { name: '西班牙', nameEn: 'Spain', iso2: 'ES', lat: 40.5, lng: -3.7 },
  NL: { name: '荷兰', nameEn: 'Netherlands', iso2: 'NL', lat: 52.1, lng: 5.3 },
  SE: { name: '瑞典', nameEn: 'Sweden', iso2: 'SE', lat: 60.1, lng: 18.6 },
  PL: { name: '波兰', nameEn: 'Poland', iso2: 'PL', lat: 51.9, lng: 19.1 },
  JP: { name: '日本', nameEn: 'Japan', iso2: 'JP', lat: 36.2, lng: 138.2 },
  AU: { name: '澳大利亚', nameEn: 'Australia', iso2: 'AU', lat: -25.3, lng: 133.8 },
  IN: { name: '印度', nameEn: 'India', iso2: 'IN', lat: 20.6, lng: 79 },
  SG: { name: '新加坡', nameEn: 'Singapore', iso2: 'SG', lat: 1.35, lng: 103.8 },
  AE: { name: '阿联酋', nameEn: 'United Arab Emirates', iso2: 'AE', lat: 23.4, lng: 53.8 },
  SA: { name: '沙特阿拉伯', nameEn: 'Saudi Arabia', iso2: 'SA', lat: 23.9, lng: 45.1 },
  EG: { name: '埃及', nameEn: 'Egypt', iso2: 'EG', lat: 26.8, lng: 30.8 },
  ZA: { name: '南非', nameEn: 'South Africa', iso2: 'ZA', lat: -30.6, lng: 22.9 },
  KR: { name: '韩国', nameEn: 'South Korea', iso2: 'KR', lat: 35.9, lng: 127.8 },
  CN: { name: '中国', nameEn: 'China', iso2: 'CN', lat: 35.9, lng: 104.2 },
  TR: { name: '土耳其', nameEn: 'Turkey', iso2: 'TR', lat: 38.9, lng: 35.2 },
  VN: { name: '越南', nameEn: 'Vietnam', iso2: 'VN', lat: 14.1, lng: 108.3 },
  TH: { name: '泰国', nameEn: 'Thailand', iso2: 'TH', lat: 15.9, lng: 100.9 },
  MY: { name: '马来西亚', nameEn: 'Malaysia', iso2: 'MY', lat: 4.2, lng: 101.9 },
  PH: { name: '菲律宾', nameEn: 'Philippines', iso2: 'PH', lat: 12.9, lng: 121.8 },
  ID: { name: '印度尼西亚', nameEn: 'Indonesia', iso2: 'ID', lat: -0.8, lng: 113.9 },
  NZ: { name: '新西兰', nameEn: 'New Zealand', iso2: 'NZ', lat: -40.9, lng: 174.9 },
  RU: { name: '俄罗斯', nameEn: 'Russia', iso2: 'RU', lat: 61.5, lng: 105.3 },
  CL: { name: '智利', nameEn: 'Chile', iso2: 'CL', lat: -35.7, lng: -71.5 },
  AR: { name: '阿根廷', nameEn: 'Argentina', iso2: 'AR', lat: -38.4, lng: -63.6 },
  CO: { name: '哥伦比亚', nameEn: 'Colombia', iso2: 'CO', lat: 4.6, lng: -74.3 },
};
