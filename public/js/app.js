// Aplicación principal Odoo FastERP — Control total por teclado, rejilla editable y sincronización Odoo
import { DOC_TYPES, PURCHASE_DOC_TYPES } from './demo-data.js';
import { OdooClient } from './odoo-api.js';
import {
  createEmptyLine,
  createNewDocument,
  calculateDocumentTotals,
  recalcLine,
  loadParkedDocuments,
  saveParkedDocuments,
  formatMoney,
  parseLocaleNumber,
} from './state.js';
import { KeyboardManager } from './keyboard.js';
import { ModalManager } from './modals.js';
import { ModuleManager } from './modules.js';

const odoo = new OdooClient();
const keyboard = new KeyboardManager();
const modals = new ModalManager(keyboard, odoo);

let doc = null;
let salesDoc = null;
let purchaseDoc = null;
let activeDocMode = 'sales'; // 'sales' | 'purchases'
const isPurchaseMode = () => activeDocMode === 'purchases';
let parkedDocs = loadParkedDocuments('sales');
let currentView = 'login';
let salesInitialized = false;
let purchasesInitialized = false;

// Referencias DOM
const dom = {
  brandBadge: document.getElementById('brand-badge'),
  topCompany: document.getElementById('top-company'),
  topFiscal: document.getElementById('top-fiscal'),
  topStation: document.getElementById('top-station'),
  btnConfigOdoo: document.getElementById('btn-config-odoo'),
  connLabel: document.getElementById('conn-label'),
  docTypeBadge: document.getElementById('doc-type-badge'),
  docTypeTitle: document.getElementById('doc-type-title'),
  docOdooModel: document.getElementById('doc-odoo-model'),
  parkedIndicator: document.getElementById('parked-indicator'),
  parkedCount: document.getElementById('parked-count'),
  inpCustomerCode: document.getElementById('inp-customer-code'),
  lblCustomerName: document.getElementById('lbl-customer-name'),
  inpDocSerie: document.getElementById('inp-doc-serie'),
  inpDocNumber: document.getElementById('inp-doc-number'),
  inpDocDate: document.getElementById('inp-doc-date'),
  inpDeliveryDate: document.getElementById('inp-delivery-date'),
  wrapDeliveryDate: document.getElementById('wrap-delivery-date'),
  lblCustomerVat: document.getElementById('lbl-customer-vat'),
  lblCustomerAddr: document.getElementById('lbl-customer-addr'),
  lblCustomerTariff: document.getElementById('lbl-customer-tariff'),
  lblTariffKey: document.getElementById('lbl-tariff-key'),
  kbdTariff: document.getElementById('kbd-tariff'),
  lblPartyField: document.getElementById('lbl-party-field'),
  thPriceCol: document.getElementById('th-price-col'),
  hkPartyLabel: document.getElementById('hk-party-label'),
  hkHistLabel: document.getElementById('hk-hist-label'),
  btnChangeTariff: document.getElementById('btn-change-tariff'),
  lblCustomerDto: document.getElementById('lbl-customer-dto'),
  lblCustomerPayterm: document.getElementById('lbl-customer-payterm'),
  lblCustomerBalance: document.getElementById('lbl-customer-balance'),
  lblLineCount: document.getElementById('lbl-line-count'),
  lblUnitCount: document.getElementById('lbl-unit-count'),
  lblGrandTotal: document.getElementById('lbl-grand-total'),
  lblNetBaseMini: document.getElementById('lbl-net-base-mini'),
  lblVatMini: document.getElementById('lbl-vat-mini'),
  lblProfitPill: document.getElementById('lbl-profit-pill'),
  lblProfitMini: document.getElementById('lbl-profit-mini'),
  lblMarginMini: document.getElementById('lbl-margin-mini'),
  lblActiveProduct: document.getElementById('lbl-active-product'),
  lblActiveProductMeta: document.getElementById('lbl-active-product-meta'),
  linesTbody: document.getElementById('lines-tbody'),
  costBar: document.getElementById('cost-override-bar'),
  inpRealtimeCost: document.getElementById('inp-realtime-cost'),
  lblCostOrig: document.getElementById('lbl-cost-orig'),
  lblLineProfit: document.getElementById('lbl-line-profit'),
  lblDocCost: document.getElementById('lbl-doc-cost'),
  lblDocProfit: document.getElementById('lbl-doc-profit'),
  lblDocMargin: document.getElementById('lbl-doc-margin'),
  hkBtnCost: document.getElementById('hk-btn-cost'),
  hkFinalizeLabel: document.getElementById('hk-finalize-label'),
  sumGross: document.getElementById('sum-gross'),
  sumGlobalDto: document.getElementById('sum-global-dto'),
  sumEarlyDto: document.getElementById('sum-early-dto'),
  sumBase: document.getElementById('sum-base'),
  sumVat: document.getElementById('sum-vat'),
  sumTotal: document.getElementById('sum-total'),
  toastContainer: document.getElementById('toast-container'),
  printArea: document.getElementById('print-area'),
};

function showToast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  dom.toastContainer.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function updateConnectionBadge() {
  keyboard.setHudEnabled(odoo.config.showKeystrokeHud !== false);
  dom.topCompany.textContent = odoo.companyInfo.name;
  dom.topFiscal.textContent = `EJERCICIO ${odoo.companyInfo.fiscalYear}`;
  dom.topStation.textContent = `${odoo.companyInfo.station} · ${odoo.companyInfo.user}`;

  if (odoo.isDemo()) {
    if (dom.brandBadge) dom.brandBadge.textContent = 'DEMO';
    dom.btnConfigOdoo.classList.remove('live', 'sim');
    dom.btnConfigOdoo.classList.add('demo');
    dom.connLabel.textContent = 'MODO DEMO';
  } else if (odoo.isSimulation()) {
    dom.btnConfigOdoo.classList.remove('demo', 'live');
    dom.btnConfigOdoo.classList.add('sim');
    if (odoo.isFacturaScripts()) {
      if (dom.brandBadge) dom.brandBadge.textContent = 'FS·SIM';
      dom.connLabel.textContent = 'FS · SIMULACIÓN';
    } else {
      if (dom.brandBadge) dom.brandBadge.textContent = 'ODOO·SIM';
      dom.connLabel.textContent = 'ODOO · SIMULACIÓN';
    }
  } else if (odoo.isFacturaScripts()) {
    if (dom.brandBadge) dom.brandBadge.textContent = 'FS';
    dom.btnConfigOdoo.classList.remove('demo', 'sim');
    dom.btnConfigOdoo.classList.add('live');
    let hostLabel = odoo.config.fsUrl || 'FacturaScripts';
    try {
      hostLabel = new URL(odoo.config.fsUrl).host || hostLabel;
    } catch {}
    dom.connLabel.textContent = `FS: ${hostLabel}`;
  } else {
    if (dom.brandBadge) dom.brandBadge.textContent = 'ODOO';
    dom.btnConfigOdoo.classList.remove('demo', 'sim');
    dom.btnConfigOdoo.classList.add('live');
    dom.connLabel.textContent = `ODOO: ${odoo.config.db}`;
  }
}

function updateParkedBadge() {
  if (parkedDocs.length > 0) {
    dom.parkedIndicator.classList.remove('hidden');
    dom.parkedCount.textContent = String(parkedDocs.length);
  } else {
    dom.parkedIndicator.classList.add('hidden');
  }
}

async function initNewDocument(docType, openSelectorFirst = false) {
  const isPurch = isPurchaseMode();
  const typesList = isPurch ? PURCHASE_DOC_TYPES : DOC_TYPES;
  let chosenType = docType || typesList[0];
  if (openSelectorFirst) {
    const picked = await modals.openDocTypeSelector(
      doc?.type?.id || (isPurch ? 'purchase_invoice' : 'simplified'),
      isPurch ? 'Elija un documento de Compra — Compras' : 'Elija un documento — Facturación Comercial',
      typesList
    );
    if (!picked) {
      if (doc) focusCurrentCell();
      return;
    }
    chosenType = picked;
  }

  let defaultCustomer = null;
  if (!isPurch) {
    try {
      const customers = await odoo.getCustomers();
      if (chosenType.isTpv) {
        defaultCustomer =
          customers.find((c) => c.code === odoo.config.defaultCustomerCode) || customers[0] || null;
      }
    } catch (err) {
      showToast(`Aviso cargando clientes: ${err?.message || String(err)}`, 'warn');
    }
  }

  const nextNum = odoo.getNextDemoNumber(chosenType.id);
  doc = createNewDocument(chosenType, nextNum, defaultCustomer);
  if (isPurch) purchaseDoc = doc;
  else salesDoc = doc;
  renderAll();
  requestAnimationFrame(() => {
    dom.inpCustomerCode.focus();
    dom.inpCustomerCode.select();
  });
}

function renderAll() {
  if (!doc) return;
  renderHeader();
  renderLines();
  renderTotalsAndCostBar();
  updateActiveProductBanner();
  updateParkedBadge();
}

function renderHeader() {
  const isPurch = isPurchaseMode();
  if (viewEls?.sales) {
    viewEls.sales.classList.toggle('purchase-mode', isPurch);
  }
  dom.docTypeBadge.textContent = doc.type.label.toUpperCase();
  dom.docTypeBadge.classList.toggle('tpv', Boolean(doc.type.isTpv));
  dom.docTypeBadge.classList.toggle('refund', Boolean(doc.type.isRefund));
  dom.docTypeTitle.textContent = doc.type.title;
  dom.docOdooModel.textContent = odoo.isFacturaScripts()
    ? `FacturaScripts: ${doc.type.fsModel || doc.type.odooModel}`
    : `Odoo: ${doc.type.odooModel}`;
  dom.hkFinalizeLabel.textContent = isPurch
    ? 'Guardar Compra'
    : doc.type.isTpv
      ? 'Cobrar (TPV)'
      : 'Cerrar Doc';

  if (dom.lblPartyField) {
    dom.lblPartyField.innerHTML = isPurch ? 'PROVEEDOR <kbd>F4</kbd>' : 'CLIENTE <kbd>F4</kbd>';
  }
  if (dom.hkPartyLabel) dom.hkPartyLabel.textContent = isPurch ? 'Proveedor' : 'Cliente';
  if (dom.hkHistLabel) dom.hkHistLabel.textContent = isPurch ? 'Hist. Compras' : 'Hist. Cli/Art';
  if (dom.thPriceCol) dom.thPriceCol.textContent = isPurch ? 'COSTE €' : 'PRECIO €';
  if (dom.lblTariffKey) dom.lblTariffKey.textContent = isPurch ? 'Subcuenta:' : 'Tarifa:';
  if (dom.kbdTariff) dom.kbdTariff.classList.toggle('hidden', isPurch);

  dom.wrapDeliveryDate.classList.toggle('hidden', Boolean(doc.type.isTpv));

  dom.inpCustomerCode.value = doc.customer?.code || '';
  dom.lblCustomerName.textContent =
    doc.customer?.name || (isPurch ? 'Pulse F4 para elegir proveedor...' : 'Pulse F4 para elegir cliente...');
  dom.inpDocSerie.value = doc.serie;
  dom.inpDocNumber.value = odoo.isDemo() ? String(doc.number).padStart(4, '0') : 'AUTO';
  dom.inpDocDate.value = doc.date;
  dom.inpDeliveryDate.value = doc.deliveryDate;

  if (doc.customer) {
    dom.lblCustomerVat.textContent = doc.customer.vat || '—';
    dom.lblCustomerAddr.textContent = `${doc.customer.address || ''} ${doc.customer.city || ''}`.trim() || '—';
    dom.lblCustomerTariff.textContent = isPurch
      ? (doc.customer.codsubcuenta || '400')
      : (doc.pricelistName || doc.customer.pricelistName || 'General');
    dom.lblCustomerDto.textContent = `${formatMoney(doc.globalDiscount)}%`;
    dom.lblCustomerPayterm.textContent = doc.paymentTerm || 'Contado';
    dom.lblCustomerBalance.textContent = `${formatMoney(doc.customer.balance)} €`;
  } else {
    dom.lblCustomerVat.textContent = '—';
    dom.lblCustomerAddr.textContent = '—';
    dom.lblCustomerTariff.textContent = isPurch ? '—' : (doc.pricelistName || '—');
    dom.lblCustomerDto.textContent = '0,00%';
    dom.lblCustomerPayterm.textContent = '—';
    dom.lblCustomerBalance.textContent = '0,00 €';
  }
  if (dom.btnChangeTariff) {
    dom.btnChangeTariff.classList.toggle('overridden', !isPurch && Boolean(doc.pricelistOverridden));
  }
}

function renderLines() {
  const showCostCols = doc.costModeEnabled;
  document.querySelectorAll('.cost-col').forEach((th) => {
    th.classList.toggle('hidden', !showCostCols);
  });
  dom.costBar.classList.toggle('hidden', !showCostCols);
  dom.hkBtnCost.classList.toggle('active', showCostCols);

  dom.linesTbody.innerHTML = doc.lines
    .map((line, idx) => {
      recalcLine(line);
      const isActive = idx === doc.activeLineIndex;
      const lineCostTotal = (Number(line.cost) || 0) * (Number(line.qty) || 0);
      const lineProfit = line.subtotal - lineCostTotal;
      const lineMarginPct = line.subtotal > 0 ? (lineProfit / line.subtotal) * 100 : 0;

      return `
        <tr class="${isActive ? 'active-row' : ''}" data-row="${idx}" tabindex="-1">
          <td class="idx-cell">${idx + 1}</td>
          <td>
            <input type="text" class="cell-input" data-row="${idx}" data-field="code"
              value="${escapeAttr(line.code)}" placeholder="${isActive ? 'F4 o código' : ''}" autocomplete="off" />
          </td>
          <td>
            <input type="text" class="cell-input" data-row="${idx}" data-field="description"
              value="${escapeAttr(line.description)}" tabindex="-1" autocomplete="off" />
          </td>
          <td>
            <input type="text" class="cell-input num" data-row="${idx}" data-field="qty"
              value="${line.code || line.productId ? formatMoney(line.qty) : ''}" autocomplete="off" />
          </td>
          <td class="cost-col ${showCostCols ? '' : 'hidden'}">
            <input type="text" class="cell-input num ${line.costModified ? 'cell-cost-modified' : ''}" data-row="${idx}" data-field="cost"
              value="${line.code || line.productId ? formatMoney(line.cost) : ''}" autocomplete="off" />
          </td>
          <td>
            <input type="text" class="cell-input num" data-row="${idx}" data-field="price"
              value="${line.code || line.productId ? formatMoney(line.price) : ''}" autocomplete="off" />
          </td>
          <td>
            <input type="text" class="cell-input num" data-row="${idx}" data-field="discount"
              value="${line.code || line.productId ? formatMoney(line.discount) : ''}" autocomplete="off" />
          </td>
          <td class="num cell-static">${line.code || line.productId ? `${line.taxRate}%` : ''}</td>
          <td class="num cell-static cost-col ${showCostCols ? '' : 'hidden'} ${lineProfit >= 0 ? 'margin-pos' : 'margin-neg'}">
            ${line.code || line.productId ? `${formatMoney(lineProfit)}€ (${lineMarginPct.toFixed(0)}%)` : ''}
          </td>
          <td class="num cell-static">${line.code || line.productId ? formatMoney(line.subtotal) : ''}</td>
          <td style="text-align:center">
            ${line.code || line.productId ? `<button type="button" class="row-del-btn" data-del="${idx}" tabindex="-1" title="Borrar línea (Supr)">✕</button>` : ''}
          </td>
        </tr>
      `;
    })
    .join('');

  bindLineEvents();
}

function escapeAttr(val) {
  return String(val ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function bindLineEvents() {
  dom.linesTbody.querySelectorAll('tr[data-row]').forEach((tr) => {
    const row = Number(tr.dataset.row);

    tr.addEventListener('focus', () => {
      dom.linesTbody.querySelectorAll('tr.row-selected').forEach((el) => el.classList.remove('row-selected'));
      tr.classList.add('row-selected');
    });

    tr.addEventListener('blur', () => {
      tr.classList.remove('row-selected');
    });

    tr.addEventListener('click', (e) => {
      if (e.target.closest('.cell-input') || e.target.closest('.row-del-btn')) return;
      selectRow(row);
    });

    tr.addEventListener('keydown', (e) => {
      if (e.target !== tr) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (row < doc.lines.length - 1) selectRow(row + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (row > 0) selectRow(row - 1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        focusCell(row, 'code');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        focusCell(row, 'description');
      }
    });
  });

  dom.linesTbody.querySelectorAll('.cell-input').forEach((inp) => {
    const row = Number(inp.dataset.row);
    const field = inp.dataset.field;

    inp.addEventListener('focus', () => {
      if (doc.activeLineIndex !== row) {
        doc.activeLineIndex = row;
        highlightActiveRowOnly();
      }
      doc.activeField = field;
      updateActiveProductBanner();
      syncRealtimeCostBar();
      inp.select();
    });

    inp.addEventListener('input', () => {
      const line = doc.lines[row];
      if (!line) return;
      if (field === 'code') line.code = inp.value;
      else if (field === 'description') line.description = inp.value;
      else if (field === 'qty') line.qty = parseLocaleNumber(inp.value);
      else if (field === 'price') line.price = parseLocaleNumber(inp.value);
      else if (field === 'discount') line.discount = parseLocaleNumber(inp.value);
      else if (field === 'cost') {
        line.cost = parseLocaleNumber(inp.value);
        line.costModified = true;
      }
      recalcLine(line);
      updateRowCalculatedCells(row);
      renderTotalsAndCostBar();
    });

    inp.addEventListener('keydown', (e) => handleCellKeyDown(e, row, field, inp));
  });

  dom.linesTbody.querySelectorAll('.row-del-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      deleteLine(Number(btn.dataset.del));
    });
  });
}

function highlightActiveRowOnly() {
  dom.linesTbody.querySelectorAll('tr').forEach((tr) => {
    tr.classList.toggle('active-row', Number(tr.dataset.row) === doc.activeLineIndex);
  });
}

function updateRowCalculatedCells(row) {
  const tr = dom.linesTbody.querySelector(`tr[data-row="${row}"]`);
  const line = doc.lines[row];
  if (!tr || !line) return;
  const cells = tr.querySelectorAll('td');
  const lineCostTotal = (Number(line.cost) || 0) * (Number(line.qty) || 0);
  const lineProfit = line.subtotal - lineCostTotal;
  const lineMarginPct = line.subtotal > 0 ? (lineProfit / line.subtotal) * 100 : 0;

  if (cells[8]) {
    cells[8].textContent = line.code || line.productId ? `${formatMoney(lineProfit)}€ (${lineMarginPct.toFixed(0)}%)` : '';
    cells[8].className = `num cell-static cost-col ${doc.costModeEnabled ? '' : 'hidden'} ${lineProfit >= 0 ? 'margin-pos' : 'margin-neg'}`;
  }
  if (cells[9]) {
    cells[9].textContent = line.code || line.productId ? formatMoney(line.subtotal) : '';
  }
}

function renderTotalsAndCostBar() {
  const t = calculateDocumentTotals(doc);
  dom.lblLineCount.textContent = String(t.lineCount);
  dom.lblUnitCount.textContent = formatMoney(t.totalUnits);
  dom.lblGrandTotal.textContent = formatMoney(t.grandTotal);
  dom.lblNetBaseMini.textContent = `${formatMoney(t.netBase)} €`;
  dom.lblVatMini.textContent = `${formatMoney(t.totalVat)} €`;

  dom.sumGross.textContent = `${formatMoney(t.grossBase)} €`;
  dom.sumGlobalDto.textContent = t.globalDtoAmt > 0 ? `-${formatMoney(t.globalDtoAmt)} €` : '0,00 €';
  dom.sumEarlyDto.textContent = t.earlyPayAmt > 0 ? `-${formatMoney(t.earlyPayAmt)} €` : '0,00 €';
  dom.sumBase.textContent = `${formatMoney(t.netBase)} €`;
  dom.sumVat.textContent = `${formatMoney(t.totalVat)} €`;
  dom.sumTotal.textContent = `${formatMoney(t.grandTotal)} €`;

  const hasCostInfo = doc.costModeEnabled || doc.lines.some((l) => l.costModified);
  dom.lblProfitPill.classList.toggle('hidden', !hasCostInfo || t.lineCount === 0);
  dom.lblProfitMini.textContent = `${formatMoney(t.totalProfit)} €`;
  dom.lblMarginMini.textContent = `${t.marginPct.toFixed(1)}%`;

  dom.lblDocCost.textContent = `${formatMoney(t.totalCost)} €`;
  dom.lblDocProfit.textContent = `${formatMoney(t.totalProfit)} €`;
  dom.lblDocMargin.textContent = `${t.marginPct.toFixed(1)}%`;

  syncRealtimeCostBar();
}

function syncRealtimeCostBar() {
  const line = doc.lines[doc.activeLineIndex];
  if (!line || (!line.productId && !line.code)) {
    if (document.activeElement !== dom.inpRealtimeCost) dom.inpRealtimeCost.value = '';
    dom.lblCostOrig.textContent = '0,00 €';
    dom.lblLineProfit.textContent = '0,00 €';
    return;
  }
  if (document.activeElement !== dom.inpRealtimeCost) {
    dom.inpRealtimeCost.value = formatMoney(line.cost);
  }
  dom.lblCostOrig.textContent = `${formatMoney(line.originalCost)} €`;
  const lineProfit = line.subtotal - (Number(line.cost) || 0) * (Number(line.qty) || 0);
  dom.lblLineProfit.textContent = `${formatMoney(lineProfit)} €`;
}

function updateActiveProductBanner() {
  const line = doc.lines[doc.activeLineIndex];
  if (!line || (!line.productId && !line.description)) {
    dom.lblActiveProduct.innerHTML =
      'Pulse <kbd>F4</kbd> en CÓDIGO para buscar artículos o escriba el código y pulse <kbd>Intro</kbd>';
    dom.lblActiveProductMeta.innerHTML = '';
    return;
  }
  dom.lblActiveProduct.textContent = line.description;
  const stockBadge =
    line.stock !== null && line.stock !== undefined
      ? `<span class="stock-chip ${line.stock > 0 ? 'ok' : 'zero'}">Stock: ${formatMoney(line.stock)}</span>`
      : '';
  dom.lblActiveProductMeta.innerHTML = `
    ${stockBadge}
    <span>Coste: <strong>${formatMoney(line.cost)} €</strong></span>
    <span><kbd>Ctrl+H</kbd> ${isPurchaseMode() ? 'Hist. Compras' : 'Hist. Cliente'}</span>
    <span><kbd>Ctrl+F5</kbd> Modificar Coste</span>
  `;
}

function getEditableLineFields() {
  return doc.costModeEnabled
    ? ['code', 'description', 'qty', 'cost', 'price', 'discount']
    : ['code', 'description', 'qty', 'price', 'discount'];
}

function selectRow(row) {
  if (row < 0 || row >= doc.lines.length) return;
  doc.activeLineIndex = row;
  doc.activeField = 'row';
  highlightActiveRowOnly();
  updateActiveProductBanner();
  syncRealtimeCostBar();
  const tr = dom.linesTbody.querySelector(`tr[data-row="${row}"]`);
  if (tr) {
    tr.scrollIntoView({ block: 'nearest' });
    tr.focus();
  }
}

function focusCell(row, field) {
  if (row < 0 || row >= doc.lines.length) return;
  doc.activeLineIndex = row;
  doc.activeField = field;
  highlightActiveRowOnly();
  const inp = dom.linesTbody.querySelector(`input[data-row="${row}"][data-field="${field}"]`);
  if (inp) {
    inp.scrollIntoView({ block: 'nearest' });
    inp.focus();
    inp.select();
  }
}

function focusCurrentCell() {
  if (doc.activeField === 'row') {
    selectRow(doc.activeLineIndex);
  } else {
    focusCell(doc.activeLineIndex, doc.activeField || 'code');
  }
}

function getTariffForCustomer(product, customer) {
  const targetId = doc?.pricelistId ?? customer?.pricelistId;
  if (targetId == null || !product.tariffs || product.tariffs.length === 0) {
    return null;
  }
  return product.tariffs.find((t) => String(t.id) === String(targetId)) || null;
}

function getPriceForCustomer(product, customer) {
  const match = getTariffForCustomer(product, customer);
  return match ? match.price : product.price;
}

function applyProductToLine(row, product) {
  const line = doc.lines[row];
  const isPurch = isPurchaseMode();
  const matchedTariff = isPurch ? null : getTariffForCustomer(product, doc.customer);
  line.productId = product.id;
  line.code = product.code;
  line.description = product.name;
  line.qty = line.qty > 0 ? line.qty : 1;
  line.price = isPurch
    ? Number(product.cost || product.price || 0)
    : (matchedTariff ? matchedTariff.price : product.price);
  line.discount = isPurch ? 0 : (matchedTariff?.lineDiscount || 0);
  line.taxRate = product.taxRate ?? 21;
  line.codimpuesto = product.codimpuesto || null;
  line.cost = Number(product.cost || 0);
  line.originalCost = Number(product.cost || 0);
  line.costModified = false;
  line.stock = product.stock;
  recalcLine(line);

  doc.activeLineIndex = row;
  renderLines();
  renderTotalsAndCostBar();
  updateActiveProductBanner();
  if (doc.costModeEnabled) {
    syncRealtimeCostBar();
    dom.inpRealtimeCost.focus();
    dom.inpRealtimeCost.select();
  } else {
    focusCell(row, 'qty');
  }
}

async function lookupAndSelectProduct(row, initialQuery = '', options = {}) {
  const product = await modals.openProductLookup(initialQuery, options);
  if (product) {
    applyProductToLine(row, product);
  } else {
    focusCurrentCell();
  }
}

async function openProductLookupForActiveLine(typedCode = '') {
  const row = doc.activeLineIndex;
  const line = doc.lines[row];
  const hasLineProduct = Boolean(line && (line.productId != null || line.code));
  const cleanTyped = String(typedCode || '').trim();
  const isNewQuery =
    Boolean(cleanTyped) &&
    (!hasLineProduct || cleanTyped.toLowerCase() !== String(line.code || '').trim().toLowerCase());

  if (isNewQuery) {
    await lookupAndSelectProduct(row, cleanTyped);
  } else if (hasLineProduct) {
    await lookupAndSelectProduct(row, '', {
      initialProductId: line.productId ?? null,
      initialProductCode: line.code || '',
    });
  } else {
    await lookupAndSelectProduct(row, '');
  }
}

async function handleCellKeyDown(e, row, field, inp) {
  const line = doc.lines[row];

  // Navegación entre filas (↑ / ↓) señalando la línea sin entrar en edición de código, y columnas (← / →)
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (row < doc.lines.length - 1) selectRow(row + 1);
    return;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (row > 0) selectRow(row - 1);
    return;
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const fields = getEditableLineFields();
    const colIdx = fields.indexOf(field);
    if (colIdx >= 0) {
      const selStart = inp.selectionStart ?? 0;
      const selEnd = inp.selectionEnd ?? 0;
      const len = inp.value.length;
      const allSelected = selStart === 0 && selEnd === len;
      if (e.key === 'ArrowLeft' && colIdx > 0 && (allSelected || (selStart === 0 && selEnd === 0))) {
        e.preventDefault();
        if (field === 'description') {
          selectRow(row);
        } else {
          focusCell(row, fields[colIdx - 1]);
        }
        return;
      }
      if (e.key === 'ArrowRight' && colIdx < fields.length - 1 && (allSelected || (selStart === len && selEnd === len))) {
        e.preventDefault();
        focusCell(row, fields[colIdx + 1]);
        return;
      }
    }
  }

  // Flujo 100% Intro
  if (e.key === 'Enter') {
    e.preventDefault();

    if (field === 'code') {
      const codeText = inp.value.trim();
      if (!codeText) {
        await lookupAndSelectProduct(row, '');
        return;
      }
      // Buscar coincidencia exacta por código o código de barras
      const products = await odoo.getProducts();
      const exact = products.find(
        (p) =>
          p.code.toLowerCase() === codeText.toLowerCase() ||
          (p.barcode && p.barcode.toLowerCase() === codeText.toLowerCase())
      );
      if (exact) {
        applyProductToLine(row, exact);
      } else {
        await lookupAndSelectProduct(row, codeText);
      }
      return;
    }

    if (field === 'qty') {
      line.qty = parseLocaleNumber(inp.value) || 1;
      inp.value = formatMoney(line.qty);
      recalcLine(line);
      updateRowCalculatedCells(row);
      renderTotalsAndCostBar();

      // Alerta de stock si no hay suficiente
      if (line.stock !== null && line.stock !== undefined && line.qty > line.stock) {
        await modals.openStockAlert(line.description, line.stock, line.qty);
      }

      focusCell(row, 'price');
      return;
    }

    if (field === 'cost') {
      line.cost = parseLocaleNumber(inp.value);
      line.costModified = true;
      inp.value = formatMoney(line.cost);
      updateRowCalculatedCells(row);
      renderTotalsAndCostBar();
      focusCell(row, 'price');
      return;
    }

    if (field === 'price') {
      line.price = parseLocaleNumber(inp.value);
      inp.value = formatMoney(line.price);
      recalcLine(line);
      updateRowCalculatedCells(row);
      renderTotalsAndCostBar();
      focusCell(row, 'discount');
      return;
    }

    if (field === 'discount') {
      line.discount = parseLocaleNumber(inp.value);
      inp.value = formatMoney(line.discount);
      recalcLine(line);
      updateRowCalculatedCells(row);
      renderTotalsAndCostBar();

      // Si estamos en la última línea y tiene artículo, añadimos nueva línea vacía automáticamente
      if (row === doc.lines.length - 1 && (line.productId || line.code)) {
        doc.lines.push(createEmptyLine());
        doc.activeLineIndex = doc.lines.length - 1;
        renderLines();
        renderTotalsAndCostBar();
        focusCell(doc.activeLineIndex, 'code');
      } else if (row < doc.lines.length - 1) {
        focusCell(row + 1, 'code');
      }
      return;
    }
  }
}

function deleteLine(idx) {
  if (doc.lines.length === 1) {
    doc.lines[0] = createEmptyLine();
    doc.activeLineIndex = 0;
  } else {
    doc.lines.splice(idx, 1);
    doc.activeLineIndex = Math.min(idx, doc.lines.length - 1);
  }
  renderLines();
  renderTotalsAndCostBar();
  updateActiveProductBanner();
  selectRow(doc.activeLineIndex);
}

// SELECCIÓN DE CLIENTE / PROVEEDOR (F4 o F3 desde cualquier sitio)
async function selectCustomerFlow(initialQuery = '') {
  if (isPurchaseMode()) {
    const chosenSup = await modals.openSupplierLookup(initialQuery);
    if (!chosenSup) {
      dom.inpCustomerCode.focus();
      return;
    }
    applyCustomerToDoc(chosenSup);
    dom.inpDocSerie.focus();
    dom.inpDocSerie.select();
    return;
  }

  const chosen = await modals.openCustomerLookup(initialQuery);
  if (!chosen) {
    dom.inpCustomerCode.focus();
    return;
  }
  const accepted = await modals.openCustomerStatus(chosen);
  if (!accepted) {
    dom.inpCustomerCode.focus();
    return;
  }
  applyCustomerToDoc(chosen);
  // Al aceptar el cliente en TPV vamos directo a Código; en documento comercial a Serie/Fecha
  if (doc.type.isTpv) {
    focusCell(doc.activeLineIndex, 'code');
  } else {
    dom.inpDocSerie.focus();
    dom.inpDocSerie.select();
  }
}

function applyCustomerToDoc(customer) {
  doc.customer = { ...customer };
  doc.pricelistId = customer.pricelistId ?? null;
  doc.pricelistName = customer.pricelistName || 'Sin tarifa (PVP base)';
  doc.pricelistOverridden = false;
  doc.globalDiscount = customer.discount || 0;
  doc.earlyPayDiscount = customer.earlyPayDiscount || 0;
  doc.paymentTerm = customer.paymentTerm || 'Contado';
  doc.shippingAddress = `${customer.address || ''}, ${customer.zip || ''} ${customer.city || ''}`.trim();
  renderHeader();
  renderTotalsAndCostBar();
}

// CAMBIAR TARIFA ACTIVA DEL DOCUMENTO (Ctrl + T)
async function changeTariffFlow() {
  if (!doc) return;
  if (isPurchaseMode()) {
    showToast('En Compras se aplica el coste de proveedor (sin tarifa de venta).', 'info');
    return;
  }
  let tariffs = [];
  try {
    tariffs = await odoo.ensurePricelistsLoaded();
  } catch {
    tariffs = odoo.getPricelists();
  }
  if (!odoo.isDemo() && (!odoo.cachedPricelists || odoo.cachedPricelists.length === 0) && !odoo.cachedProducts) {
    try {
      await odoo.getProducts();
      tariffs = odoo.getPricelists();
    } catch {}
  }
  if (!tariffs || tariffs.length === 0) {
    showToast('No hay tarifas disponibles.', 'warn');
    focusCurrentCell();
    return;
  }

  const validLines = doc.lines.filter((l) => l.productId || l.code);
  const picked = await modals.openTariffSelector(tariffs, {
    currentId: doc.pricelistId ?? doc.customer?.pricelistId ?? tariffs[0].id,
    customerDefaultId: doc.customer?.pricelistId ?? null,
    hasLines: validLines.length > 0,
  });
  if (!picked) {
    focusCurrentCell();
    return;
  }

  doc.pricelistId = picked.tariff.id;
  doc.pricelistName = picked.tariff.name;
  doc.pricelistOverridden = doc.customer
    ? String(picked.tariff.id) !== String(doc.customer.pricelistId)
    : true;

  let updatedCount = 0;
  if (picked.recalcLines && validLines.length > 0) {
    try {
      const products = await odoo.getProducts();
      const byId = new Map(products.map((p) => [String(p.id), p]));
      const byCode = new Map(products.map((p) => [String(p.code || '').toLowerCase(), p]));
      for (const line of doc.lines) {
        if (!line.productId && !line.code) continue;
        const prod =
          (line.productId != null && byId.get(String(line.productId))) ||
          (line.code && byCode.get(String(line.code).toLowerCase())) ||
          null;
        if (!prod) continue;
        const matched = getTariffForCustomer(prod, doc.customer);
        line.price = matched ? matched.price : Number(prod.price ?? line.price ?? 0);
        line.discount = matched?.lineDiscount || 0;
        recalcLine(line);
        updatedCount++;
      }
    } catch {}
  }

  renderAll();
  showToast(
    updatedCount > 0
      ? `Tarifa cambiada a ${doc.pricelistName} (${updatedCount} ${updatedCount === 1 ? 'línea recalculada' : 'líneas recalculadas'}).`
      : `Tarifa activa: ${doc.pricelistName}.`,
    'success'
  );
  focusCurrentCell();
}

// HISTÓRICO DE VENTAS CLIENTE + ARTÍCULO / HISTÓRICO DE COMPRAS (Ctrl + H)
async function openClientArticleHistoryFlow() {
  const line = doc.lines[doc.activeLineIndex];
  if (isPurchaseMode()) {
    if (!line || (!line.productId && !line.code)) {
      showToast('Sitúate sobre una línea con artículo para consultar su histórico de compras (Ctrl+H).', 'warn');
      return;
    }
    await modals.openProductPurchaseHistory(
      { id: line.productId ?? line.code, code: line.code, name: line.description }
    );
    focusCurrentCell();
    return;
  }
  if (!doc.customer) {
    showToast('Primero selecciona un cliente (F3 / F4).', 'warn');
    return;
  }
  if (!line || (!line.productId && !line.code)) {
    showToast('Sitúate sobre una línea con artículo para consultar su histórico (Ctrl+H).', 'warn');
    return;
  }
  const pickedHist = await modals.openProductSalesHistory(
    { id: line.productId ?? line.code, code: line.code, name: line.description },
    doc.customer
  );
  if (pickedHist) {
    line.price = pickedHist.price;
    line.discount = pickedHist.discount;
    recalcLine(line);
    renderLines();
    renderTotalsAndCostBar();
    showToast(`Aplicado precio histórico: ${formatMoney(pickedHist.price)} € (Dto ${pickedHist.discount}%)`, 'success');
  }
  focusCurrentCell();
}

// COPIAR LÍNEAS DE DOCUMENTOS EXISTENTES (Ctrl + I)
async function copyDocumentLinesFlow() {
  const prefillCustomer =
    doc.customer && (!doc.type.isTpv || doc.customer.code !== odoo.config.defaultCustomerCode)
      ? doc.customer
      : null;

  let currentFilters = {
    yearFrom: String(odoo.companyInfo?.fiscalYear || new Date().getFullYear()),
    yearTo: String(odoo.companyInfo?.fiscalYear || new Date().getFullYear()),
    docTypes: ['delivery_unbilled'],
    serie: '',
    number: '',
    date: '',
    customerCode: prefillCustomer?.code || '',
    customerName: prefillCustomer?.name || '',
    customerId: prefillCustomer?.id ?? null,
  };

  while (true) {
    const filterResult = await modals.openCopyLinesFilterModal(currentFilters);
    if (!filterResult) {
      focusCurrentCell();
      return;
    }
    currentFilters = filterResult;

    let docs = [];
    try {
      showToast('Buscando documentos de venta...', 'info');
      docs = await odoo.searchDocumentsForCopy(currentFilters);
    } catch (err) {
      showToast(`Error buscando documentos: ${err?.message || String(err)}`, 'error');
      continue;
    }

    const pickResult = await modals.openCopyLinesResultsModal(docs);
    if (!pickResult) {
      focusCurrentCell();
      return;
    }
    if (pickResult.action === 'back') {
      continue;
    }

    // Si el documento actual no tiene cliente y el origen sí, asignarlo automáticamente
    if (!doc.customer && pickResult.doc?.customer) {
      try {
        const customers = await odoo.getCustomers();
        const srcCust = pickResult.doc.customer;
        const match = customers.find(
          (c) =>
            (srcCust.id != null && String(c.id) === String(srcCust.id)) ||
            (srcCust.code && String(c.code || '').toLowerCase() === String(srcCust.code).toLowerCase())
        );
        if (match) applyCustomerToDoc(match);
      } catch {}
    }

    let productsById = null;
    let productsByCode = null;
    if (!pickResult.keepOriginPrices) {
      try {
        const products = await odoo.getProducts();
        productsById = new Map(products.map((p) => [String(p.id), p]));
        productsByCode = new Map(products.map((p) => [String(p.code || '').toLowerCase(), p]));
      } catch {}
    }

    const existingValidLines = doc.lines.filter((l) => l.productId || l.code || l.description);
    const copiedLines = pickResult.lines.map((src) => {
      const line = createEmptyLine();
      line.productId = src.productId ?? null;
      line.code = src.code || '';
      line.description = src.description || '';
      line.qty = Number(src.qty ?? 1) || 1;
      line.taxRate = Number(src.taxRate ?? 21);
      line.codimpuesto = src.codimpuesto || null;
      line.cost = Number(src.cost ?? 0);
      line.originalCost = Number(src.cost ?? 0);
      line.costModified = false;
      line.stock = src.stock ?? null;

      if (!pickResult.keepOriginPrices && (productsById || productsByCode)) {
        const prod =
          (line.productId != null && productsById?.get(String(line.productId))) ||
          (line.code && productsByCode?.get(line.code.toLowerCase())) ||
          null;
        if (prod) {
          const matchedTariff = getTariffForCustomer(prod, doc.customer);
          line.price = matchedTariff ? matchedTariff.price : Number(prod.price ?? src.price ?? 0);
          line.discount = matchedTariff?.lineDiscount || 0;
        } else {
          line.price = Number(src.price ?? 0);
          line.discount = Number(src.discount ?? 0);
        }
      } else {
        line.price = Number(src.price ?? 0);
        line.discount = Number(src.discount ?? 0);
      }

      recalcLine(line);
      return line;
    });

    doc.lines = [...existingValidLines, ...copiedLines, createEmptyLine()];
    doc.activeLineIndex = doc.lines.length - 1;
    doc.activeField = 'row';

    renderLines();
    renderTotalsAndCostBar();
    updateActiveProductBanner();
    selectRow(doc.activeLineIndex);
    showToast(
      `Copiadas ${copiedLines.length} ${copiedLines.length === 1 ? 'línea' : 'líneas'} desde ${pickResult.doc.ref}.`,
      'success'
    );
    return;
  }
}

// ACTIVAR / DESACTIVAR MODO COSTE EN TIEMPO REAL (Ctrl + F5)
function toggleCostMode() {
  doc.costModeEnabled = !doc.costModeEnabled;
  renderLines();
  renderTotalsAndCostBar();
  showToast(
    doc.costModeEnabled
      ? 'Modo COSTE activado para un artículo (Ctrl+F5): se desactivará automáticamente al confirmar el coste.'
      : 'Modo COSTE en tiempo real desactivado.',
    doc.costModeEnabled ? 'success' : 'info'
  );
  if (doc.costModeEnabled && doc.lines[doc.activeLineIndex]?.productId) {
    dom.inpRealtimeCost.focus();
    dom.inpRealtimeCost.select();
  } else {
    focusCurrentCell();
  }
}

// CERRAR / COBRAR DOCUMENTO (F10)
async function finalizeDocumentFlow() {
  const validLines = doc.lines.filter((l) => l.productId || l.code);
  if (isPurchaseMode()) {
    if (!doc.customer) {
      showToast('Debes seleccionar un proveedor antes de guardar el documento de compra.', 'warn');
      dom.inpCustomerCode.focus();
      return;
    }
    if (validLines.length === 0) {
      showToast('Añade al menos un artículo antes de guardar la compra (F10).', 'warn');
      focusCell(0, 'code');
      return;
    }
    const docData = await modals.openDocDataModal(doc);
    if (!docData) {
      focusCurrentCell();
      return;
    }
    Object.assign(doc, docData);
    renderHeader();
    renderTotalsAndCostBar();
    try {
      showToast('Guardando documento de compra...', 'info');
      const saved = await odoo.savePurchaseDocument({
        typeId: doc.type.id,
        docType: doc.type.title,
        ref: `${doc.serie}/${String(doc.number).padStart(4, '0')}`,
        supplierCode: doc.customer.codproveedor || doc.customer.code,
        supplierId: doc.customer.id,
        supplierName: doc.customer.name,
        codpago: doc.customer.codpago || '',
        date: doc.date,
        notes: doc.notes || '',
        lines: validLines,
      });
      showToast(`Documento de compra ${saved?.ref || doc.type.label} guardado correctamente.`, 'success');
      await initNewDocument(doc.type, true);
    } catch (err) {
      showToast(`Error guardando compra: ${err?.message || String(err)}`, 'error');
      focusCurrentCell();
    }
    return;
  }

  if (!doc.customer) {
    showToast('Debes seleccionar un cliente antes de cerrar el documento.', 'warn');
    dom.inpCustomerCode.focus();
    return;
  }
  if (validLines.length === 0) {
    showToast('Añade al menos un artículo antes de cerrar el documento (F10).', 'warn');
    focusCell(0, 'code');
    return;
  }

  let paymentInfo = null;

  if (doc.type.isTpv) {
    // Flujo TPV / Factura Simplificada: directo a Método de Cobro
    const totals = calculateDocumentTotals(doc);
    paymentInfo = await modals.openPaymentModal(totals.grandTotal, { isDeposit: false });
    if (!paymentInfo) {
      focusCurrentCell();
      return;
    }
  } else {
    // Flujo Comercial (Factura / Albarán / Pedido / Proforma / Presupuesto):
    // 1. Datos del documento (F10 confirma)
    const docData = await modals.openDocDataModal(doc);
    if (!docData) {
      focusCurrentCell();
      return;
    }
    Object.assign(doc, docData);
    renderHeader();
    renderTotalsAndCostBar();

    // 2. Entrega a cuenta opcional (Esc omite)
    if (doc.type.id === 'invoice' || doc.type.id === 'delivery' || doc.type.id === 'order') {
      const totals = calculateDocumentTotals(doc);
      const deposit = await modals.openPaymentModal(totals.grandTotal, { isDeposit: true });
      if (deposit && !deposit.skipped && deposit.delivered > 0) {
        paymentInfo = deposit;
      } else {
        showToast('No se registró entrega a cuenta.', 'info');
      }
    }
  }

  // 3. Guardar en ERP (o Simulación / Demo)
  const finalTotals = calculateDocumentTotals(doc);
  try {
    const sendingMsg = odoo.isDemo()
      ? 'Guardando documento...'
      : odoo.isSimulation()
        ? 'Simulando documento (sin escritura en ERP)...'
        : odoo.isFacturaScripts()
          ? 'Enviando documento a FacturaScripts...'
          : 'Enviando documento a Odoo...';
    showToast(sendingMsg, 'info');
    const saved = await odoo.saveDocument(doc, finalTotals, paymentInfo);
    showToast(
      saved.simulated
        ? `🧪 Simulación ${saved.ref} generada (NO enviada al ERP).`
        : `Documento ${saved.ref} guardado correctamente.`,
      saved.simulated ? 'warn' : 'success'
    );

    // 4. Diálogo de impresión
    const printChoice = await modals.openPrintModal(saved, doc.type.isTpv);
    if (printChoice?.print) {
      if (printChoice.format === 'fs-pdf') {
        await printFacturaScriptsPdf(doc.type.id, saved.id, saved.ref, printChoice.fsFormatId || null);
      } else {
        printDocument(saved.record, printChoice.format, printChoice.unvalued);
      }
    }

    // 5. Preparar siguiente documento (en TPV nuevo ticket directo; en comercial volver al selector o nuevo del mismo tipo)
    if (doc.type.isTpv) {
      await initNewDocument(doc.type, false);
    } else {
      await initNewDocument(doc.type, true);
    }
  } catch (err) {
    showToast(`Error guardando documento: ${err?.message || String(err)}`, 'error');
    focusCurrentCell();
  }
}

// DESCARGA E IMPRESIÓN DEL PDF OFICIAL DE FACTURASCRIPTS
async function printFacturaScriptsPdf(typeId, docId, refLabel, formatId = null) {
  try {
    showToast('Descargando PDF oficial desde FacturaScripts...', 'info');
    const blob = await odoo.exportFacturaScriptsPdf(typeId, docId, formatId);
    const blobUrl = URL.createObjectURL(blob);
    const safeRef = String(refLabel || docId).replace(/[^a-zA-Z0-9_-]/g, '_');
    await modals.openPdfPreviewModal({
      title: `Documento oficial FacturaScripts — ${refLabel || docId}`,
      blobUrl,
      filename: `${safeRef}.pdf`,
    });
  } catch (err) {
    showToast(`Error descargando PDF de FacturaScripts: ${err?.message || String(err)}`, 'error');
  }
}

async function reprintPickedDocument(picked) {
  if (!picked) return;
  if (odoo.isFacturaScripts() && !picked.simulated && picked.id != null) {
    await printFacturaScriptsPdf(picked.typeId || 'invoice', picked.id, picked.ref, null);
  } else {
    printDocument(picked, picked.typeId === 'simplified' ? 'ticket' : 'a4', false);
  }
}

// IMPRESIÓN LIMPIA (Ticket 80mm o A4)
function printDocument(record, format = 'a4', unvalued = false) {
  const c = odoo.companyInfo;
  const isTicket = format === 'ticket';
  const lines = record.lines || [];
  const t = record.totals || calculateDocumentTotals(doc);
  const nonFiscalBannerText = record.simulated
    ? '*** SIMULACIÓN — SIN VALIDEZ FISCAL ***'
    : odoo.isDemo()
      ? '*** MODO DEMO — SIN VALIDEZ FISCAL ***'
      : '';
  const ticketBanner = nonFiscalBannerText
    ? `<div style="text-align:center;font-weight:800;font-size:11px;border:1px dashed #000;padding:3px;margin:4px 0">${nonFiscalBannerText}</div>`
    : '';
  const a4Banner = nonFiscalBannerText
    ? `<div style="text-align:center;font-weight:800;font-size:12px;background:#fef3c7;border:2px dashed #b45309;color:#92400e;padding:6px;margin-bottom:10px">${nonFiscalBannerText}</div>`
    : '';

  if (isTicket) {
    dom.printArea.innerHTML = `
      <div class="print-ticket">
        ${ticketBanner}
        <div style="text-align:center;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px">
          <div style="font-size:14px;font-weight:800">${c.name}</div>
          <div>CIF: ${c.vat}</div>
          <div>${c.address} · ${c.city}</div>
          <div style="margin-top:4px;font-weight:700">${record.typeLabel || doc.type.label} ${record.ref}</div>
          <div>Fecha: ${record.date} · Cliente: ${record.customer?.name || ''}</div>
        </div>
        <table class="print-table">
          <thead><tr><th>ARTÍCULO</th><th class="num">UD</th><th class="num">IMP</th></tr></thead>
          <tbody>
            ${lines
              .map(
                (l) => `
              <tr>
                <td>${l.description}</td>
                <td class="num">${formatMoney(l.qty)}</td>
                <td class="num">${unvalued ? '-' : formatMoney(l.subtotal)}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
        ${
          unvalued
            ? ''
            : `
        <div style="border-top:1px dashed #000;padding-top:6px;text-align:right">
          <div>Base Imponible: ${formatMoney(t.netBase)} €</div>
          <div>IVA: ${formatMoney(t.totalVat)} €</div>
          <div style="font-size:15px;font-weight:800;margin-top:4px">TOTAL: ${formatMoney(t.grandTotal)} €</div>
          ${
            record.paymentInfo
              ? `<div style="margin-top:4px">Pago: ${record.paymentInfo.method?.name || ''} · Entregado: ${formatMoney(record.paymentInfo.delivered)} € · Cambio: ${formatMoney(record.paymentInfo.change)} €</div>`
              : ''
          }
        </div>`
        }
        <div style="text-align:center;margin-top:10px;font-size:10px">Gracias por su compra · FastERP</div>
        ${ticketBanner}
      </div>
    `;
  } else {
    dom.printArea.innerHTML = `
      <div class="print-a4">
        ${a4Banner}
        <div style="display:flex;justify-content:space-between;border-bottom:2px solid #0a1f36;padding-bottom:10px;margin-bottom:14px">
          <div>
            <div style="font-size:18px;font-weight:800;color:#0a1f36">${c.name}</div>
            <div>CIF: ${c.vat}</div>
            <div>${c.address} · ${c.city} · Tel: ${c.phone}</div>
          </div>
          <div style="text-align:right">
            <div style="font-size:16px;font-weight:800">${record.typeLabel || doc.type.title}</div>
            <div><strong>Número:</strong> ${record.ref}</div>
            <div><strong>Fecha:</strong> ${record.date}</div>
          </div>
        </div>
        <div style="background:#f1f5f9;padding:8px 10px;border-radius:4px;margin-bottom:14px">
          <div><strong>Cliente:</strong> ${record.customer?.code || ''} — ${record.customer?.name || ''}</div>
          <div><strong>CIF:</strong> ${record.customer?.vat || ''} · <strong>Dirección:</strong> ${record.shippingAddress || record.customer?.address || ''}</div>
          ${record.notes ? `<div><strong>Observaciones:</strong> ${record.notes}</div>` : ''}
        </div>
        <table class="print-table">
          <thead>
            <tr>
              <th>CÓDIGO</th>
              <th>DESCRIPCIÓN</th>
              <th class="num">CANT.</th>
              ${unvalued ? '' : '<th class="num">PRECIO €</th><th class="num">DTO.%</th><th class="num">IMPORTE €</th>'}
            </tr>
          </thead>
          <tbody>
            ${lines
              .map(
                (l) => `
              <tr>
                <td>${l.code}</td>
                <td>${l.description}</td>
                <td class="num">${formatMoney(l.qty)}</td>
                ${
                  unvalued
                    ? ''
                    : `<td class="num">${formatMoney(l.price)}</td><td class="num">${formatMoney(l.discount)}%</td><td class="num">${formatMoney(l.subtotal)}</td>`
                }
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
        ${
          unvalued
            ? '<div style="margin-top:14px;font-style:italic">Documento sin valorar.</div>'
            : `
        <div style="margin-top:14px;display:flex;justify-content:flex-end">
          <table style="width:260px;border-collapse:collapse">
            <tr><td>Base Imponible:</td><td class="num"><strong>${formatMoney(t.netBase)} €</strong></td></tr>
            <tr><td>IVA:</td><td class="num">${formatMoney(t.totalVat)} €</td></tr>
            <tr style="border-top:2px solid #0a1f36;font-size:15px"><td><strong>TOTAL:</strong></td><td class="num"><strong>${formatMoney(t.grandTotal)} €</strong></td></tr>
          </table>
        </div>`
        }
        ${a4Banner ? `<div style="margin-top:16px">${a4Banner}</div>` : ''}
      </div>
    `;
  }
  window.print();
}

// CAMBIAR EL TIPO DEL DOCUMENTO ABIERTO CONSERVANDO SUS LÍNEAS (Ctrl+F11)
async function convertDocumentTypeFlow() {
  if (!doc) return;
  const isPurch = isPurchaseMode();
  const picked = await modals.openDocTypeSelector(
    doc.type.id,
    isPurch ? 'Cambiar tipo del documento de compra — Ctrl+F11' : 'Cambiar tipo del documento abierto — Ctrl+F11',
    isPurch ? PURCHASE_DOC_TYPES : DOC_TYPES
  );
  if (!picked || picked.id === doc.type.id) {
    focusCurrentCell();
    return;
  }

  const prevType = doc.type;
  doc.type = picked;
  if (!doc.serie || doc.serie === prevType.serie) {
    doc.serie = picked.serie;
  }
  doc.number = odoo.getNextDemoNumber(picked.id);

  if (picked.isTpv && !doc.customer) {
    try {
      const customers = await odoo.getCustomers();
      const defCustomer =
        customers.find((c) => c.code === odoo.config.defaultCustomerCode) || customers[0] || null;
      if (defCustomer) {
        applyCustomerToDoc(defCustomer);
      }
    } catch {}
  }

  renderAll();
  showToast(`Documento cambiado de ${prevType.label} a ${picked.label} (líneas conservadas).`, 'success');
  focusCurrentCell();
}

// APARCAR / RECUPERAR (Ctrl+A)
async function parkedDocsFlow() {
  const validLines = doc.lines.filter((l) => l.productId || l.code);
  const res = await modals.openParkedModal(parkedDocs, validLines.length > 0);
  if (!res) {
    focusCurrentCell();
    return;
  }
  if (res.action === 'park') {
    const totals = calculateDocumentTotals(doc);
    parkedDocs.unshift({ ...JSON.parse(JSON.stringify(doc)), savedTotal: totals.grandTotal });
    saveParkedDocuments(parkedDocs, activeDocMode);
    showToast('Documento aparcado correctamente (Ctrl+A para recuperar).', 'success');
    await initNewDocument(doc.type, false);
  } else if (res.action === 'recall') {
    const [recalled] = parkedDocs.splice(res.idx, 1);
    saveParkedDocuments(parkedDocs, activeDocMode);
    doc = recalled;
    if (isPurchaseMode()) purchaseDoc = doc;
    else salesDoc = doc;
    renderAll();
    showToast('Documento recuperado.', 'success');
    focusCurrentCell();
  }
}

// CONFIGURACIÓN ERP (ODOO / FACTURASCRIPTS) (F12)
async function configOdooFlow() {
  const next = await modals.openOdooConfigModal();
  if (next) {
    updateConnectionBadge();
    if (next.mode === 'odoo') {
      try {
        showToast(`Conectando con Odoo (${next.odooUrl} / ${next.db})...`, 'info');
        const info = await odoo.authenticate();
        updateConnectionBadge();
        await initNewDocument(doc.type, false);
        showToast(`✔ Conectado a ${info.version} (${odoo.companyInfo.name}).`, 'success');
        if (info.verifactu?.installed) {
          showToast(`Aviso: módulo VeriFactu detectado (${info.verifactu.modules.join(', ')}).`, 'warn');
        }
        return;
      } catch (err) {
        showToast(`Error autenticando en Odoo: ${err?.message || String(err)}`, 'error');
      }
    } else if (next.mode === 'facturascripts') {
      try {
        showToast(`Conectando con FacturaScripts (${next.fsUrl})...`, 'info');
        const info = await odoo.authenticate();
        updateConnectionBadge();
        await initNewDocument(doc.type, false);
        showToast(`✔ Conectado a ${info.version} (${odoo.companyInfo.name}).`, 'success');
        return;
      } catch (err) {
        showToast(`Error autenticando en FacturaScripts: ${err?.message || String(err)}`, 'error');
      }
    } else {
      await initNewDocument(doc.type, false);
      showToast('Modo Demo Local activado.', 'info');
      return;
    }
  }
  focusCurrentCell();
}

// EVENTOS DE CABECERA (Intro avanza campo a campo)
dom.inpCustomerCode.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const val = dom.inpCustomerCode.value.trim();
    if (!val) {
      await selectCustomerFlow('');
      return;
    }
    const list = isPurchaseMode() ? await odoo.getSuppliers() : await odoo.getCustomers();
    const exact = list.find((c) => c.code.toLowerCase() === val.toLowerCase());
    if (exact) {
      applyCustomerToDoc(exact);
      if (!isPurchaseMode() && doc.type.isTpv) focusCell(doc.activeLineIndex, 'code');
      else {
        dom.inpDocSerie.focus();
        dom.inpDocSerie.select();
      }
    } else {
      await selectCustomerFlow(val);
    }
  }
});

dom.inpDocSerie.addEventListener('input', () => {
  doc.serie = dom.inpDocSerie.value;
});
dom.inpDocSerie.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    dom.inpDocDate.focus();
  }
});

dom.inpDocDate.addEventListener('change', () => {
  doc.date = dom.inpDocDate.value;
});
dom.inpDocDate.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    if (doc.type.isTpv) focusCell(doc.activeLineIndex, 'code');
    else dom.inpDeliveryDate.focus();
  }
});

dom.inpDeliveryDate.addEventListener('change', () => {
  doc.deliveryDate = dom.inpDeliveryDate.value;
});
dom.inpDeliveryDate.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    focusCell(doc.activeLineIndex, 'code');
  }
});

// CAMPO COSTE EN TIEMPO REAL (Ctrl+F5)
dom.inpRealtimeCost.addEventListener('input', () => {
  const line = doc.lines[doc.activeLineIndex];
  if (!line) return;
  line.cost = parseLocaleNumber(dom.inpRealtimeCost.value);
  line.costModified = true;
  const rowCostInp = dom.linesTbody.querySelector(
    `input[data-row="${doc.activeLineIndex}"][data-field="cost"]`
  );
  if (rowCostInp) {
    rowCostInp.value = formatMoney(line.cost);
    rowCostInp.classList.add('cell-cost-modified');
  }
  updateRowCalculatedCells(doc.activeLineIndex);
  renderTotalsAndCostBar();
});

dom.inpRealtimeCost.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const row = doc.activeLineIndex;
    const line = doc.lines[row];
    if (line) {
      const nextCost = parseLocaleNumber(dom.inpRealtimeCost.value);
      line.cost = nextCost;
      line.costModified = line.costModified || nextCost !== Number(line.originalCost || 0);
      dom.inpRealtimeCost.value = formatMoney(line.cost);
    }
    doc.costModeEnabled = false;
    renderLines();
    renderTotalsAndCostBar();
    updateActiveProductBanner();
    focusCell(row, 'qty');
  }
});

// ATAJOS GLOBALES DE TECLADO (sin modal abierto)
keyboard.setGlobalHandler(async (e) => {
  if (e.key === 'F1') {
    modals.openHelpModal();
    return;
  }
  if (e.key === 'F12') {
    await configOdooFlow();
    if (currentView === 'login') {
      modules.renderLogin(() => {
        updateConnectionBadge();
        navigateTo('menu');
      });
    } else if (currentView === 'menu') {
      modules.renderMenu();
    }
    return;
  }
  if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'm') {
    if (odoo.activeFastErpUser && currentView !== 'login' && currentView !== 'menu') {
      e.preventDefault();
      await navigateTo('menu');
      return;
    }
  }
  if (currentView !== 'sales' && currentView !== 'purchases') {
    modules.handleKeyDown(currentView, e);
    return;
  }
  if (e.key === 'F2') {
    if (isPurchaseMode()) {
      await modals.openSearchPurchaseDocsModal();
    } else {
      const picked = await modals.openSearchDocsModal();
      await reprintPickedDocument(picked);
    }
    focusCurrentCell();
    return;
  }
  if (e.key === 'F3') {
    await selectCustomerFlow('');
    return;
  }
  if (e.key === 'F4') {
    const active = document.activeElement;
    if (active?.classList?.contains('cell-input') || active?.closest?.('#lines-table')) {
      const q = active.dataset?.field === 'code' ? active.value.trim() : '';
      await openProductLookupForActiveLine(q);
    } else {
      const q = active === dom.inpCustomerCode ? dom.inpCustomerCode.value.trim() : '';
      await selectCustomerFlow(q);
    }
    return;
  }
  if (e.ctrlKey && e.key === 'F5') {
    toggleCostMode();
    return;
  }
  if (e.ctrlKey && e.key.toLowerCase() === 'h') {
    await openClientArticleHistoryFlow();
    return;
  }
  if (e.ctrlKey && e.key.toLowerCase() === 'i') {
    await copyDocumentLinesFlow();
    return;
  }
  if (e.ctrlKey && e.key.toLowerCase() === 'n') {
    await initNewDocument(doc.type, true);
    return;
  }
  if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 't') {
    await changeTariffFlow();
    return;
  }
  if (e.key === 'F7') {
    const val = await modals.openQuickInputModal({
      title: 'Descuento Comercial Global (%) — F7',
      label: 'Porcentaje de descuento aplicado a todo el documento:',
      value: formatMoney(doc.globalDiscount),
    });
    if (val !== null) {
      doc.globalDiscount = parseLocaleNumber(val);
      renderHeader();
      renderTotalsAndCostBar();
    }
    focusCurrentCell();
    return;
  }
  if (e.key === 'F8') {
    const val = await modals.openQuickInputModal({
      title: 'Observaciones del Documento — F8',
      label: 'Texto de observaciones / notas internas:',
      value: doc.notes,
      multiline: true,
    });
    if (val !== null) {
      doc.notes = val.trim();
      showToast('Observaciones actualizadas.', 'info');
    }
    focusCurrentCell();
    return;
  }
  if (e.key === 'F10') {
    await finalizeDocumentFlow();
    return;
  }
  if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'a') {
    await parkedDocsFlow();
    return;
  }
  if (e.ctrlKey && e.key === 'F11') {
    await convertDocumentTypeFlow();
    return;
  }
  if (e.key === 'F12') {
    await configOdooFlow();
    return;
  }
  if (e.key === 'Delete' && !e.ctrlKey && !e.altKey && !e.metaKey) {
    const active = document.activeElement;
    const isLineCell = Boolean(active?.classList?.contains('cell-input'));
    const isOtherInput = Boolean(active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) && !isLineCell);
    if (!isOtherInput) {
      e.preventDefault();
      deleteLine(doc.activeLineIndex);
      return;
    }
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const active = document.activeElement;
    if (!active || (!/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) && !active.matches?.('tr[data-row]'))) {
      e.preventDefault();
      const targetRow =
        e.key === 'ArrowDown'
          ? Math.min(doc.lines.length - 1, doc.activeLineIndex + 1)
          : Math.max(0, doc.activeLineIndex - 1);
      selectRow(targetRow);
      return;
    }
  }
  if (e.key === 'Escape') {
    const hasLines = doc.lines.some((l) => l.productId || l.code);
    if (!hasLines) {
      await initNewDocument(doc.type, true);
    } else {
      selectRow(doc.activeLineIndex);
    }
  }
});

// GESTOR DE VISTAS Y MÓDULOS AMPLIADOS
const viewEls = {
  login: document.getElementById('view-login'),
  menu: document.getElementById('view-menu'),
  sales: document.getElementById('view-sales'),
  module: document.getElementById('view-module'),
};
const btnHomeMenu = document.getElementById('btn-home-menu');
const salesOnlyBtns = document.querySelectorAll('.sales-only');

async function openSalesWithCustomer(customer) {
  await navigateTo('sales', { skipSelector: true, customer });
}

const modules = new ModuleManager({
  odoo,
  modals,
  showToast,
  navigateTo,
  openSalesWithCustomer,
  openConfigFlow: configOdooFlow,
});

async function navigateTo(view, opts = {}) {
  if (view !== 'login' && !odoo.activeFastErpUser) {
    view = 'login';
  }
  currentView = view;

  const isDocWorkspace = view === 'sales' || view === 'purchases';

  viewEls.login.classList.toggle('hidden', view !== 'login');
  viewEls.menu.classList.toggle('hidden', view !== 'menu');
  viewEls.sales.classList.toggle('hidden', !isDocWorkspace);
  viewEls.module.classList.toggle(
    'hidden',
    !['customers', 'suppliers', 'collections', 'payments'].includes(view)
  );

  if (btnHomeMenu) {
    btnHomeMenu.classList.toggle('hidden', view === 'login' || view === 'menu');
  }
  salesOnlyBtns.forEach((btn) => btn.classList.toggle('hidden', !isDocWorkspace));

  if (view === 'login') {
    await modules.renderLogin(() => {
      updateConnectionBadge();
      navigateTo('menu');
    });
    return;
  }

  if (view === 'menu') {
    modules.renderMenu();
    return;
  }

  if (view === 'sales') {
    activeDocMode = 'sales';
    parkedDocs = loadParkedDocuments('sales');
    if (salesDoc) doc = salesDoc;
    if (!salesInitialized) {
      await initNewDocument(DOC_TYPES[1], false);
      salesInitialized = true;
      if (!opts.skipSelector) {
        const picked = await modals.openDocTypeSelector('invoice', 'Elija un documento — Facturación Comercial', DOC_TYPES);
        if (picked) {
          await initNewDocument(picked, false);
        }
      }
    }
    if (opts.customer && doc) {
      applyCustomerToDoc(opts.customer);
      focusCell(0, 'code');
    } else if (doc) {
      renderAll();
    }
    return;
  }

  if (view === 'purchases') {
    activeDocMode = 'purchases';
    parkedDocs = loadParkedDocuments('purchases');
    if (purchaseDoc) doc = purchaseDoc;
    if (!purchasesInitialized) {
      await initNewDocument(PURCHASE_DOC_TYPES[0], false);
      purchasesInitialized = true;
      if (!opts.skipSelector) {
        const picked = await modals.openDocTypeSelector(
          'purchase_invoice',
          'Elija un documento de Compra — Compras',
          PURCHASE_DOC_TYPES
        );
        if (picked) {
          await initNewDocument(picked, false);
        }
      }
    }
    if (opts.newWithSupplier && doc) {
      applyCustomerToDoc(opts.newWithSupplier);
      focusCell(0, 'code');
    } else if (doc) {
      renderAll();
    }
    return;
  }

  if (view === 'customers') return modules.renderCustomers(opts);
  if (view === 'suppliers') return modules.renderSuppliers(opts);
  if (view === 'collections') return modules.renderCollections(opts);
  if (view === 'payments') return modules.renderPayments(opts);
}

// BOTONES SUPERIORES Y BARRA INFERIOR (para quien también quiera hacer clic)
if (btnHomeMenu) {
  btnHomeMenu.addEventListener('click', () => navigateTo('menu'));
}
if (dom.topStation) {
  dom.topStation.addEventListener('click', () => navigateTo('login'));
}
document.getElementById('btn-config-odoo').addEventListener('click', async () => {
  await configOdooFlow();
  if (currentView === 'login') {
    modules.renderLogin(() => {
      updateConnectionBadge();
      navigateTo('menu');
    });
  } else if (currentView === 'menu') {
    modules.renderMenu();
  }
});
document.getElementById('btn-change-doc').addEventListener('click', () => initNewDocument(doc.type, true));
document.getElementById('btn-convert-doc').addEventListener('click', convertDocumentTypeFlow);
document.getElementById('btn-help').addEventListener('click', () => modals.openHelpModal());
document.getElementById('btn-lookup-customer').addEventListener('click', () => selectCustomerFlow(''));
document.getElementById('btn-change-tariff').addEventListener('click', changeTariffFlow);
document.getElementById('parked-indicator').addEventListener('click', parkedDocsFlow);

document.getElementById('hotkey-bar').addEventListener('click', async (e) => {
  const btn = e.target.closest('.hk-btn');
  if (!btn) return;
  const action = btn.dataset.action;
  if (action === 'search-docs') {
    if (isPurchaseMode()) {
      await modals.openSearchPurchaseDocsModal();
    } else {
      const picked = await modals.openSearchDocsModal();
      await reprintPickedDocument(picked);
    }
  } else if (action === 'lookup-customer') {
    await selectCustomerFlow('');
  } else if (action === 'context-f4') {
    if (document.activeElement === dom.inpCustomerCode) await selectCustomerFlow('');
    else await openProductLookupForActiveLine('');
  } else if (action === 'toggle-cost') {
    toggleCostMode();
  } else if (action === 'client-product-history') {
    await openClientArticleHistoryFlow();
  } else if (action === 'copy-doc-lines') {
    await copyDocumentLinesFlow();
  } else if (action === 'global-discount') {
    const val = await modals.openQuickInputModal({
      title: 'Descuento Comercial Global (%) — F7',
      label: 'Porcentaje de descuento:',
      value: formatMoney(doc.globalDiscount),
    });
    if (val !== null) {
      doc.globalDiscount = parseLocaleNumber(val);
      renderHeader();
      renderTotalsAndCostBar();
    }
  } else if (action === 'doc-notes') {
    const val = await modals.openQuickInputModal({
      title: 'Observaciones del Documento — F8',
      label: 'Observaciones:',
      value: doc.notes,
      multiline: true,
    });
    if (val !== null) doc.notes = val.trim();
  } else if (action === 'park-doc') {
    await parkedDocsFlow();
  } else if (action === 'delete-line') {
    deleteLine(doc.activeLineIndex);
  } else if (action === 'finalize-doc') {
    await finalizeDocumentFlow();
  }
});

// ARRANQUE INICIAL
async function bootstrap() {
  await odoo.initConfig();
  updateConnectionBadge();
  if (!odoo.isDemo()) {
    try {
      await odoo.authenticate();
      updateConnectionBadge();
    } catch {}
  }
  // Al entrar, pedimos primero el usuario de FastERP y después mostramos el Menú Principal con iconos
  await navigateTo('login');
}

bootstrap();
