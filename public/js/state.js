// Estado global del documento activo, documentos aparcados y cálculos en tiempo real
import { DOC_TYPES } from './demo-data.js';

const STORAGE_PARKED_KEY = 'odoo_fasterp_parked_v1';

export function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function createEmptyLine() {
  return {
    uid: Math.random().toString(36).slice(2, 9),
    productId: null,
    code: '',
    description: '',
    qty: 1,
    price: 0,
    discount: 0,
    taxRate: 21,
    cost: 0,
    originalCost: 0,
    costModified: false,
    stock: null,
    subtotal: 0,
  };
}

export function createNewDocument(docType = DOC_TYPES[1], seqNumber = 1, defaultCustomer = null) {
  return {
    type: docType,
    serie: docType.serie,
    number: seqNumber,
    date: todayISO(),
    deliveryDate: todayISO(),
    customer: defaultCustomer ? { ...defaultCustomer } : null,
    lines: [createEmptyLine()],
    activeLineIndex: 0,
    activeField: 'code', // 'code' | 'qty' | 'cost' | 'price' | 'discount'
    costModeEnabled: false, // Ctrl+F5
    pricelistId: defaultCustomer?.pricelistId ?? null,
    pricelistName: defaultCustomer?.pricelistName || '',
    pricelistOverridden: false,
    globalDiscount: defaultCustomer?.discount || 0,
    earlyPayDiscount: defaultCustomer?.earlyPayDiscount || 0,
    shippingCost: 0,
    shippingAddress: defaultCustomer
      ? `${defaultCustomer.address}, ${defaultCustomer.zip} ${defaultCustomer.city}`
      : '',
    contact: '',
    clientOrderRef: '',
    notes: '',
    paymentTerm: defaultCustomer?.paymentTerm || 'Contado',
  };
}

export function recalcLine(line) {
  const qty = Number(line.qty) || 0;
  const price = Number(line.price) || 0;
  const dto = Number(line.discount) || 0;
  const subtotal = qty * price * (1 - dto / 100);
  line.subtotal = Math.round(subtotal * 100) / 100;
  return line;
}

export function calculateDocumentTotals(doc) {
  let grossBase = 0;
  let totalCost = 0;
  let totalUnits = 0;
  let lineCount = 0;
  const vatBuckets = new Map();

  for (const l of doc.lines) {
    recalcLine(l);
    if (!l.code && !l.description && !l.productId) continue;
    lineCount++;
    totalUnits += Number(l.qty) || 0;
    grossBase += l.subtotal;
    totalCost += (Number(l.cost) || 0) * (Number(l.qty) || 0);
  }

  const globalDtoAmt = grossBase * ((Number(doc.globalDiscount) || 0) / 100);
  const afterGlobal = grossBase - globalDtoAmt;
  const earlyPayAmt = afterGlobal * ((Number(doc.earlyPayDiscount) || 0) / 100);
  const netBase = Math.round((afterGlobal - earlyPayAmt + (Number(doc.shippingCost) || 0)) * 100) / 100;

  // Reparto proporcional de IVA por tipo
  const factor = grossBase > 0 ? (afterGlobal - earlyPayAmt) / grossBase : 1;
  let totalVat = 0;

  for (const l of doc.lines) {
    if (!l.code && !l.description && !l.productId) continue;
    const rate = Number(l.taxRate ?? 21);
    const lineNet = l.subtotal * factor;
    const prev = vatBuckets.get(rate) || { rate, base: 0, vat: 0 };
    prev.base += lineNet;
    vatBuckets.set(rate, prev);
  }
  if (Number(doc.shippingCost) > 0) {
    const prev = vatBuckets.get(21) || { rate: 21, base: 0, vat: 0 };
    prev.base += Number(doc.shippingCost);
    vatBuckets.set(21, prev);
  }

  const vatBreakdown = [];
  for (const bucket of vatBuckets.values()) {
    bucket.base = Math.round(bucket.base * 100) / 100;
    bucket.vat = Math.round(bucket.base * (bucket.rate / 100) * 100) / 100;
    totalVat += bucket.vat;
    vatBreakdown.push(bucket);
  }

  totalVat = Math.round(totalVat * 100) / 100;
  const grandTotal = Math.round((netBase + totalVat) * 100) / 100;
  const totalProfit = Math.round((netBase - totalCost) * 100) / 100;
  const marginPct = netBase > 0 ? Math.round((totalProfit / netBase) * 1000) / 10 : 0;

  return {
    lineCount,
    totalUnits: Math.round(totalUnits * 100) / 100,
    grossBase: Math.round(grossBase * 100) / 100,
    globalDtoAmt: Math.round(globalDtoAmt * 100) / 100,
    earlyPayAmt: Math.round(earlyPayAmt * 100) / 100,
    netBase,
    totalVat,
    vatBreakdown,
    grandTotal,
    totalCost: Math.round(totalCost * 100) / 100,
    totalProfit,
    marginPct,
  };
}

export function loadParkedDocuments(mode = 'sales') {
  try {
    const key = mode === 'purchases' ? `${STORAGE_PARKED_KEY}_purchases` : STORAGE_PARKED_KEY;
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch {}
  return [];
}

export function saveParkedDocuments(list, mode = 'sales') {
  try {
    const key = mode === 'purchases' ? `${STORAGE_PARKED_KEY}_purchases` : STORAGE_PARKED_KEY;
    localStorage.setItem(key, JSON.stringify(list));
  } catch {}
}

export function formatMoney(val) {
  const n = Number(val) || 0;
  return n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function parseLocaleNumber(str) {
  if (typeof str === 'number') return str;
  if (!str) return 0;
  const cleaned = String(str).trim().replace(/\s/g, '').replace(',', '.');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}
