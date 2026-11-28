/**
 * Multi-platform catalog (the "多平台ERP" side of the product).
 * `modes` describes which fulfilment models the connector supports:
 *   fbm               – seller-fulfilled orders
 *   semi              – platform semi-managed (半托管)
 *   full              – platform fully-managed (全托管)
 *   platform_warehouse – ship to a platform warehouse (TEMU / SHEIN / Walmart style)
 *   publish           – listing can be published from openlingxing
 */
export interface Platform {
  code: string;
  name: string;
  nameEn: string;
  region: string;
  currencies: string[];
  modes: Array<'fbm' | 'semi' | 'full' | 'platform_warehouse' | 'publish'>;
  website?: string;
}

export const PLATFORMS: Platform[] = [
  { code: 'amazon', name: '亚马逊', nameEn: 'Amazon', region: '全球', currencies: ['USD', 'EUR', 'GBP', 'JPY'], modes: ['fbm', 'publish'], website: 'https://www.amazon.com' },
  { code: 'temu', name: 'Temu', nameEn: 'Temu', region: '北美/欧洲', currencies: ['USD', 'EUR'], modes: ['semi', 'full', 'platform_warehouse'], website: 'https://www.temu.com' },
  { code: 'tiktok', name: 'TikTok Shop', nameEn: 'TikTok Shop', region: '北美/东南亚/欧洲', currencies: ['USD', 'GBP', 'EUR'], modes: ['fbm', 'platform_warehouse', 'publish'], website: 'https://shop.tiktok.com' },
  { code: 'shopify', name: 'Shopify', nameEn: 'Shopify', region: '全球', currencies: ['USD', 'EUR', 'GBP'], modes: ['fbm', 'publish'], website: 'https://www.shopify.com' },
  { code: 'walmart', name: 'Walmart', nameEn: 'Walmart', region: '美国/加拿大', currencies: ['USD', 'CAD'], modes: ['fbm', 'platform_warehouse', 'publish'], website: 'https://www.walmart.com' },
  { code: 'aliexpress', name: '速卖通', nameEn: 'AliExpress', region: '全球', currencies: ['USD', 'EUR'], modes: ['fbm', 'semi'], website: 'https://www.aliexpress.com' },
  { code: 'ebay', name: 'eBay', nameEn: 'eBay', region: '全球', currencies: ['USD', 'GBP', 'EUR', 'AUD'], modes: ['fbm', 'publish'], website: 'https://www.ebay.com' },
  { code: 'shein', name: 'SHEIN', nameEn: 'SHEIN', region: '北美/欧洲/中东', currencies: ['USD', 'EUR'], modes: ['semi', 'full', 'platform_warehouse'], website: 'https://www.shein.com' },
  { code: 'mercadolibre', name: 'Mercado Libre', nameEn: 'Mercado Libre', region: '拉美', currencies: ['BRL', 'MXN'], modes: ['fbm', 'publish'], website: 'https://www.mercadolibre.com' },
  { code: 'coupang', name: 'Coupang', nameEn: 'Coupang', region: '韩国', currencies: ['KRW'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.coupang.com' },
  { code: 'shopee', name: 'Shopee', nameEn: 'Shopee', region: '东南亚/拉美', currencies: ['SGD', 'MYR', 'THB', 'BRL'], modes: ['fbm', 'publish'], website: 'https://shopee.com' },
  { code: 'lazada', name: 'Lazada', nameEn: 'Lazada', region: '东南亚', currencies: ['SGD', 'MYR', 'THB'], modes: ['fbm', 'publish'], website: 'https://www.lazada.com' },
  { code: 'wayfair', name: 'Wayfair', nameEn: 'Wayfair', region: '美国/欧洲', currencies: ['USD', 'EUR', 'GBP'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.wayfair.com' },
  { code: 'newegg', name: 'Newegg', nameEn: 'Newegg', region: '美国/加拿大', currencies: ['USD', 'CAD'], modes: ['fbm', 'publish'], website: 'https://www.newegg.com' },
  { code: 'otto', name: 'OTTO', nameEn: 'OTTO', region: '德国', currencies: ['EUR'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.otto.de' },
  { code: 'ozon', name: 'OZON', nameEn: 'OZON', region: '俄罗斯/独联体', currencies: ['RUB'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.ozon.ru' },
  { code: 'qoo10', name: 'Qoo10', nameEn: 'Qoo10', region: '新加坡/日本', currencies: ['SGD', 'JPY'], modes: ['fbm'], website: 'https://www.qoo10.com' },
  { code: 'rakuten', name: '乐天', nameEn: 'Rakuten', region: '日本', currencies: ['JPY'], modes: ['fbm', 'publish'], website: 'https://www.rakuten.co.jp' },
  { code: 'shoplazza', name: 'SHOPLAZZA', nameEn: 'SHOPLAZZA', region: '全球', currencies: ['USD'], modes: ['fbm', 'publish'], website: 'https://www.shoplazza.com' },
  { code: 'shopline', name: 'SHOPLINE', nameEn: 'SHOPLINE', region: '东南亚/港台', currencies: ['HKD', 'TWD', 'SGD'], modes: ['fbm', 'publish'], website: 'https://www.shopline.com' },
  { code: 'teapplix', name: 'Teapplix', nameEn: 'Teapplix', region: '全球', currencies: ['USD'], modes: ['fbm'] },
  { code: 'ueeshop', name: 'UEESHOP', nameEn: 'UEESHOP', region: '全球', currencies: ['USD'], modes: ['fbm', 'publish'], website: 'https://www.ueeshop.com' },
  { code: 'mirakl', name: 'MIRAKL', nameEn: 'Mirakl', region: '全球', currencies: ['USD', 'EUR'], modes: ['fbm', 'publish'], website: 'https://www.mirakl.com' },
  { code: 'kaufland', name: 'Kaufland', nameEn: 'Kaufland', region: '德国/欧洲', currencies: ['EUR'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.kaufland.de' },
  { code: 'line_shopping', name: 'LINE SHOPPING', nameEn: 'LINE Shopping', region: '日本/泰国/台湾', currencies: ['JPY', 'THB', 'TWD'], modes: ['fbm'] },
  { code: 'wish', name: 'Wish', nameEn: 'Wish', region: '北美/欧洲', currencies: ['USD', 'EUR'], modes: ['fbm'] },
  { code: 'manomano', name: 'ManoMano', nameEn: 'ManoMano', region: '法国/欧洲', currencies: ['EUR'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.manomano.fr' },
  { code: 'dhgate', name: '敦煌网', nameEn: 'DHgate', region: '全球', currencies: ['USD'], modes: ['fbm'], website: 'https://www.dhgate.com' },
  { code: 'flipkart', name: 'Flipkart', nameEn: 'Flipkart', region: '印度', currencies: ['INR'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.flipkart.com' },
  { code: 'bestbuy', name: 'Best Buy', nameEn: 'Best Buy', region: '美国/加拿大', currencies: ['USD', 'CAD'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.bestbuy.com' },
  { code: 'lowes', name: "Lowe's", nameEn: "Lowe's", region: '美国/加拿大', currencies: ['USD', 'CAD'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.lowes.com' },
  { code: 'etsy', name: 'Etsy', nameEn: 'Etsy', region: '全球', currencies: ['USD', 'EUR', 'GBP'], modes: ['fbm', 'publish'], website: 'https://www.etsy.com' },
  { code: 'alibaba', name: '阿里国际站', nameEn: 'Alibaba.com', region: '全球', currencies: ['USD'], modes: ['fbm', 'publish'], website: 'https://www.alibaba.com' },
  { code: 'target', name: 'Target Plus', nameEn: 'Target Plus', region: '美国', currencies: ['USD'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.target.com' },
  { code: 'woocommerce', name: 'WooCommerce', nameEn: 'WooCommerce', region: '全球', currencies: ['USD', 'EUR'], modes: ['fbm', 'publish'], website: 'https://woocommerce.com' },
  { code: 'wildberries', name: 'Wildberries', nameEn: 'Wildberries', region: '俄罗斯/独联体', currencies: ['RUB'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.wildberries.ru' },
  { code: 'yahoo_shopping', name: '雅虎购物', nameEn: 'Yahoo Shopping', region: '日本/台湾', currencies: ['JPY', 'TWD'], modes: ['fbm', 'publish'], website: 'https://shopping.yahoo.co.jp' },
  { code: 'jdglobalex', name: '京东全球售', nameEn: 'JD Worldwide', region: '欧洲', currencies: ['EUR'], modes: ['fbm', 'platform_warehouse'] },
  { code: 'douyin', name: '抖音电商', nameEn: 'Douyin E-commerce', region: '中国', currencies: ['CNY'], modes: ['fbm', 'publish'], website: 'https://www.douyin.com' },
  { code: 'kuaishou', name: '快手电商', nameEn: 'Kuaishou E-commerce', region: '中国', currencies: ['CNY'], modes: ['fbm'] },
  { code: 'pinduoduo', name: '拼多多', nameEn: 'Pinduoduo', region: '中国', currencies: ['CNY'], modes: ['fbm', 'semi'], website: 'https://www.pinduoduo.com' },
  { code: 'taobao', name: '淘宝/天猫', nameEn: 'Taobao / Tmall', region: '中国', currencies: ['CNY'], modes: ['fbm', 'publish'], website: 'https://www.taobao.com' },
  { code: 'xiaohongshu', name: '小红书', nameEn: 'Xiaohongshu', region: '中国', currencies: ['CNY'], modes: ['fbm', 'publish'], website: 'https://www.xiaohongshu.com' },
  { code: 'noon', name: 'Noon', nameEn: 'Noon', region: '中东', currencies: ['AED', 'SAR'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.noon.com' },
  { code: 'bol', name: 'bol.com', nameEn: 'bol.com', region: '荷兰/比利时', currencies: ['EUR'], modes: ['fbm', 'publish'], website: 'https://www.bol.com' },
  { code: 'allegro', name: 'Allegro', nameEn: 'Allegro', region: '波兰', currencies: ['PLN'], modes: ['fbm', 'publish'], website: 'https://allegro.pl' },
  { code: 'n11', name: 'n11', nameEn: 'n11', region: '土耳其', currencies: ['TRY'], modes: ['fbm', 'publish'], website: 'https://www.n11.com' },
  { code: 'jumia', name: 'Jumia', nameEn: 'Jumia', region: '非洲', currencies: ['EGP', 'ZAR'], modes: ['fbm', 'platform_warehouse'], website: 'https://www.jumia.com' },
  { code: 'mercadopago', name: 'Mercado Shops', nameEn: 'Mercado Shops', region: '拉美', currencies: ['MXN', 'BRL'], modes: ['fbm', 'publish'] },
  { code: 'pony', name: 'Petshop', nameEn: 'Petshop', region: '巴西', currencies: ['BRL'], modes: ['fbm', 'platform_warehouse'] },
];

export const PLATFORM_MAP: Record<string, Platform> = Object.fromEntries(PLATFORMS.map((p) => [p.code, p]));

export function getPlatform(code: string | null | undefined): Platform | undefined {
  if (!code) return undefined;
  return PLATFORM_MAP[code] ?? PLATFORM_MAP[code.toLowerCase()];
}

export const FULFILLMENT_MODES: Record<string, { label: string; color: string }> = {
  FBA: { label: 'FBA', color: 'blue' },
  FBM: { label: '自发货', color: 'green' },
  SEMI: { label: '半托管', color: 'orange' },
  FULL: { label: '全托管', color: 'purple' },
  PLATFORM_WAREHOUSE: { label: '平台仓', color: 'cyan' },
};
