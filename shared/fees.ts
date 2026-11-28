/**
 * Shared fee estimation helpers. These are deliberately simple, transparent
 * estimates (they mirror the shape of Amazon's fee schedules, not exact
 * values) used by the pricing calculator, profit reports and demo data.
 * Everything is expressed in "marketplace currency units".
 */
import { getMarketplace } from './marketplaces.ts';

export const REFERRAL_FEE_RATES: Record<string, number> = {
  default: 0.15,
  electronics: 0.08,
  apparel: 0.17,
  jewelry: 0.2,
  automotive: 0.12,
  tools: 0.12,
  industrial: 0.12,
  grocery: 0.15,
  beauty: 0.15,
  health: 0.15,
  pet: 0.15,
  baby: 0.15,
  home: 0.15,
  kitchen: 0.15,
  furniture: 0.15,
  sports: 0.15,
  outdoors: 0.15,
  toys: 0.15,
  office: 0.15,
  lawn: 0.15,
  musical: 0.15,
};

export const REFERRAL_FEE_MINIMUM = 0.3;

export function referralFeeRate(categoryKey?: string | null): number {
  if (!categoryKey) return REFERRAL_FEE_RATES.default!;
  return REFERRAL_FEE_RATES[categoryKey.toLowerCase()] ?? REFERRAL_FEE_RATES.default!;
}

/** Referral (commission) fee: rate × sale price, with a per-item minimum. */
export function estimateReferralFee(price: number, categoryKey?: string | null): number {
  if (price <= 0) return 0;
  return Math.max(REFERRAL_FEE_MINIMUM, round2(price * referralFeeRate(categoryKey)));
}

export type SizeTier = 'small_standard' | 'large_standard' | 'large_bulky' | 'extra_large';

export interface PackageDims {
  weightGrams: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

const OZ_PER_GRAM = 0.035274;
const LB_PER_GRAM = 0.00220462;

/** Longest side, median side, shortest side. */
export function sortDims(dims: { lengthCm: number; widthCm: number; heightCm: number }): [number, number, number] {
  const arr = [dims.lengthCm, dims.widthCm, dims.heightCm].map((v) => Math.max(0.1, v)).sort((a, b) => b - a);
  return [arr[0]!, arr[1]!, arr[2]!];
}

/** Girth in inches = 2 × (median + shortest). */
export function girthInches(dims: { lengthCm: number; widthCm: number; heightCm: number }): number {
  const [, b, c] = sortDims(dims);
  return 2 * (b + c) * 0.393701;
}

export function sizeTier(dims: PackageDims): SizeTier {
  const [longest, b, c] = sortDims(dims);
  const longestIn = longest * 0.393701;
  const girth = girthInches(dims);
  const lb = dims.weightGrams * LB_PER_GRAM;
  const sum = (longest + b + c) * 0.393701;
  if (longestIn <= 15 && b * 0.393701 <= 12 && c * 0.393701 <= 0.75 && lb <= 0.75) return 'small_standard';
  if (longestIn <= 18 && girth + longestIn <= 130 && lb <= 20) return 'large_standard';
  if (sum <= 130 && girth + longestIn <= 165 && lb <= 50) return 'large_bulky';
  return 'extra_large';
}

export const SIZE_TIER_LABELS: Record<SizeTier, string> = {
  small_standard: '小标准尺寸',
  large_standard: '大标准尺寸',
  large_bulky: '大件',
  extra_large: '超大件',
};

/**
 * Estimated per-unit FBA fulfilment fee in USD (2025-style schedule).
 * Non-USD marketplaces are converted with the demo exchange rate.
 */
export function estimateFbaFeeUsd(dims: PackageDims, priceUsd: number): number {
  const tier = sizeTier(dims);
  const oz = Math.max(1, Math.ceil(dims.weightGrams * OZ_PER_GRAM));
  const lb = dims.weightGrams * LB_PER_GRAM;
  let fee = 0;
  if (tier === 'small_standard') {
    fee = oz <= 2 ? 2.78 : oz <= 4 ? 3.06 : oz <= 6 ? 3.4 : oz <= 8 ? 3.7 : oz <= 10 ? 3.95 : oz <= 12 ? 4.2 : oz <= 14 ? 4.35 : 4.5;
  } else if (tier === 'large_standard') {
    fee = lb <= 4 / 16 ? 4.56 : lb <= 8 / 16 ? 4.78 : lb <= 12 / 16 ? 5.1 : lb <= 16 / 16 ? 5.45 : lb <= 2 ? 6.2 : lb <= 3 ? 7.2 : 8.3 + Math.max(0, lb - 3) * 0.3;
  } else if (tier === 'large_bulky') {
    fee = 9.4 + Math.max(0, lb - 3) * 0.38;
  } else {
    fee = 40 + Math.max(0, lb - 50) * 0.4;
  }
  // Dangerous goods / special-handling surcharges and the high-price fee are not modelled beyond this:
  if (priceUsd > 200 && tier !== 'extra_large') fee *= 0.8;
  return round2(fee);
}

export function estimateFbaFee(dims: PackageDims, price: number, marketplaceCode: string): number {
  const mp = getMarketplace(marketplaceCode) ?? getMarketplace('US')!;
  const usd = getMarketplace('US')!.rateToCny;
  const priceUsd = (price * mp.rateToCny) / usd;
  const feeUsd = estimateFbaFeeUsd(dims, priceUsd);
  return round2((feeUsd * usd) / mp.rateToCny);
}

/** Monthly storage fee per cubic foot in USD (Q4 is higher). */
export function storageFeePerCubicFootUsd(month: number /* 1-12 */): number {
  return month >= 10 ? 2.4 : 0.78;
}

/** Monthly storage fee for one unit, in marketplace currency. */
export function estimateMonthlyStorageFee(dims: PackageDims, marketplaceCode: string, month = new Date().getMonth() + 1): number {
  const cubicFeet = (dims.lengthCm * dims.widthCm * dims.heightCm) / 28316.8;
  const mp = getMarketplace(marketplaceCode) ?? getMarketplace('US')!;
  const usd = getMarketplace('US')!.rateToCny;
  const feeUsd = cubicFeet * storageFeePerCubicFootUsd(month);
  return round2((feeUsd * usd) / mp.rateToCny);
}

/** Aged inventory surcharge per cubic foot (USD) by age bucket. */
export function agedSurchargePerCubicFootUsd(ageDays: number): number {
  if (ageDays > 365) return 6.9;
  if (ageDays > 270) return 4.75;
  if (ageDays > 180) return 2.4;
  if (ageDays > 120) return 1.0;
  return 0;
}

/** Net revenue after VAT (EU-style VAT-inclusive pricing). */
export function netOfVat(price: number, marketplaceCode: string): number {
  const mp = getMarketplace(marketplaceCode);
  const rate = mp?.taxRate ?? 0;
  if (!rate) return price;
  return price / (1 + rate);
}

export function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export function round4(v: number): number {
  return Math.round((v + Number.EPSILON) * 10000) / 10000;
}

/**
 * Full per-unit profit breakdown used by 定价利润试算 and the profit reports.
 * All inputs in marketplace currency except costs given in CNY.
 */
export interface UnitEconomicsInput {
  price: number;
  marketplace: string;
  categoryKey?: string | null;
  dims: PackageDims;
  /** landed cost per unit in CNY (purchase + first-leg + tariff) */
  landedCostCny: number;
  /** ad spend as a share of sales (TACOS) */
  adRate: number;
  storageMonths: number;
  refundRate: number;
  otherCostRate: number;
}

export interface UnitEconomics {
  currency: string;
  rate: number;
  price: number;
  netSales: number;
  referralFee: number;
  fbaFee: number;
  storageFee: number;
  adFee: number;
  refundLoss: number;
  otherFee: number;
  landedCost: number;
  profit: number;
  margin: number;
  roi: number;
  breakEvenPrice: number;
}

export function unitEconomics(input: UnitEconomicsInput): UnitEconomics {
  const mp = getMarketplace(input.marketplace) ?? getMarketplace('US')!;
  const rate = mp.rateToCny;
  const netSales = netOfVat(input.price, input.marketplace);
  const referralFee = estimateReferralFee(netSales, input.categoryKey);
  const fbaFee = estimateFbaFee(input.dims, input.price, input.marketplace);
  const storageFee = estimateMonthlyStorageFee(input.dims, input.marketplace) * input.storageMonths;
  const adFee = round2(netSales * input.adRate);
  // A refunded unit costs the refund administration fee (lesser of $5 or 20% of referral fee),
  // the un-refunded FBA fee, and the share of returns that come back unsellable.
  const usdRate = getMarketplace('US')!.rateToCny;
  const adminFeeUsd = Math.min(5, 0.2 * (referralFee * rate) / usdRate);
  const adminFee = (adminFeeUsd * usdRate) / rate;
  const refundLoss = round2((adminFee + fbaFee + 0.3 * (input.landedCostCny / rate)) * input.refundRate);
  const otherFee = round2(netSales * input.otherCostRate);
  const landedCost = round2(input.landedCostCny / rate);
  const profit = round2(netSales - referralFee - fbaFee - storageFee - adFee - refundLoss - otherFee - landedCost);
  const margin = netSales > 0 ? profit / netSales : 0;
  const roi = landedCost > 0 ? profit / landedCost : 0;
  const variableRate = netSales > 0 ? (referralFee + fbaFee + adFee + otherFee + refundLoss) / netSales : 0;
  const breakEvenPrice = variableRate < 1 ? (storageFee + landedCost) / (1 - variableRate) / (netSales / input.price || 1) : input.price;
  return { currency: mp.currency, rate, price: input.price, netSales: round2(netSales), referralFee, fbaFee, storageFee, adFee, refundLoss, otherFee, landedCost, profit, margin, roi, breakEvenPrice: round2(breakEvenPrice) };
}
