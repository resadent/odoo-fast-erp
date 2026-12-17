// Todos los modales apilables 100% navegables por teclado (F4, F5, F6, Ctrl+H, F10, F11, F12, F1, Esc)
import { DOC_TYPES, PURCHASE_DOC_TYPES } from './demo-data.js';
import { formatMoney, parseLocaleNumber } from './state.js';

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeSearchText(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function createVirtualTable({ tableWrap, tbody, colCount, rowHeight = 27, overscan = 8, buildRowHtml }) {
  let items = [];
  let selectedIdx = 0;
  let lastStart = -1;
  let lastEnd = -1;
  let scrollRaf = 0;
  let emptyHtml = '';

  const getBodyViewport = () => {
    const headerH = tbody.parentElement?.tHead?.offsetHeight || 28;
    return Math.max(rowHeight * 4, (tableWrap.clientHeight || 260) - headerH);
  };

  const renderWindow = (force = false, scrollTopOverride = null) => {
    if (items.length === 0) {
      if (force || lastStart !== -1 || lastEnd !== -1) {
        tbody.innerHTML = emptyHtml;
        lastStart = -1;
        lastEnd = -1;
      }
      return;
    }

    const scrollTop = scrollTopOverride !== null ? scrollTopOverride : tableWrap.scrollTop;
    const viewport = getBodyViewport();
    const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
    const end = Math.min(items.length, Math.ceil((scrollTop + viewport) / rowHeight) + overscan);

    if (!force && start === lastStart && end === lastEnd) return;

    let html = '';
    if (start > 0) {
      html += `<tr class="v-spacer"><td colspan="${colCount}" style="height:${start * rowHeight}px"></td></tr>`;
    }
    for (let i = start; i < end; i++) {
      html += buildRowHtml(items[i], i, selectedIdx);
    }
    if (end < items.length) {
      html += `<tr class="v-spacer"><td colspan="${colCount}" style="height:${(items.length - end) * rowHeight}px"></td></tr>`;
    }

    tbody.innerHTML = html;
    lastStart = start;
    lastEnd = end;
  };

  const scrollToIndex = (idx) => {
    const rowTop = idx * rowHeight;
    const rowBottom = rowTop + rowHeight;
    const viewport = getBodyViewport();
    if (rowTop < tableWrap.scrollTop) {
      tableWrap.scrollTop = rowTop;
      return true;
    }
    if (rowBottom > tableWrap.scrollTop + viewport) {
      tableWrap.scrollTop = Math.max(0, rowBottom - viewport);
      return true;
    }
    return false;
  };

  const onScroll = () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      renderWindow(false);
    });
  };

  tableWrap.addEventListener('scroll', onScroll, { passive: true });

  return {
    setData(nextItems, nextSelectedIdx, emptyMessage) {
      items = nextItems;
      selectedIdx = nextSelectedIdx;
      emptyHtml = `<tr><td colspan="${colCount}" style="text-align:center;padding:18px;color:#64748b">${emptyMessage}</td></tr>`;
      lastStart = -1;
      lastEnd = -1;
      let targetTop = 0;
      if (items.length > 0 && selectedIdx > 0) {
        const viewport = getBodyViewport();
        const maxScroll = Math.max(0, items.length * rowHeight - viewport);
        targetTop = Math.max(
          0,
          Math.min(maxScroll, selectedIdx * rowHeight - Math.floor((viewport - rowHeight) / 2))
        );
      }
      renderWindow(true, targetTop);
      tableWrap.scrollTop = targetTop;
    },
    setSelected(prevIdx, nextIdx) {
      selectedIdx = nextIdx;
      const scrolled = scrollToIndex(nextIdx);
      if (scrolled || nextIdx < lastStart || nextIdx >= lastEnd) {
        renderWindow(true);
        return;
      }
      const prevRow = tbody.querySelector(`tr[data-idx="${prevIdx}"]`);
      if (prevRow) prevRow.classList.remove('selected');
      const nextRow = tbody.querySelector(`tr[data-idx="${nextIdx}"]`);
      if (nextRow) nextRow.classList.add('selected');
    },
    destroy() {
      if (scrollRaf) {
        cancelAnimationFrame(scrollRaf);
        scrollRaf = 0;
      }
      tableWrap.removeEventListener('scroll', onScroll);
    },
  };
}

export class ModalManager {
  constructor(keyboard, odoo) {
    this.keyboard = keyboard;
    this.odoo = odoo;
    this.root = document.getElementById('modal-root');
  }

  createModal({ id, title, size = 'md', bodyHtml, footerHtml, onKeyDown, onAfterClose }) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.dataset.modalId = id;
    backdrop.innerHTML = `
      <div class="modal-window ${size}" role="dialog" aria-modal="true">
        <div class="modal-titlebar">
          <span>${escHtml(title)}</span>
          <button type="button" class="modal-close-btn" title="Cerrar (Esc)">✕</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
      </div>
    `;

    const close = () => {
      this.keyboard.popModal(id);
      backdrop.remove();
      if (onAfterClose) onAfterClose();
    };

    backdrop.querySelector('.modal-close-btn').addEventListener('click', close);
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) close();
    });

    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    this.root.appendChild(backdrop);
    this.keyboard.pushModal({
      id,
      element: backdrop,
      onKeyDown,
      onClose: close,
    });

    return { backdrop, close };
  }

  // 1. SELECTOR DE TIPO DE DOCUMENTO ("Elija un documento")
  openDocTypeSelector(currentTypeId, customTitle = null, docTypesList = DOC_TYPES) {
    const list = Array.isArray(docTypesList) && docTypesList.length > 0 ? docTypesList : DOC_TYPES;
    return new Promise((resolve) => {
      let selectedIdx = Math.max(
        0,
        list.findIndex((d) => d.id === currentTypeId)
      );

      const renderList = (el) => {
        const useFs = this.odoo.isFacturaScripts();
        el.innerHTML = list.map(
          (d, i) => `
          <li class="doc-selector-item ${i === selectedIdx ? 'selected' : ''}" data-idx="${i}">
            <span>${i + 1}. ${escHtml(d.label)} — ${escHtml(d.title)}</span>
            <span class="doc-sel-sub">${escHtml(useFs ? d.fsModel || d.odooModel : d.odooModel)}</span>
          </li>`
        ).join('');
      };

      let resolved = false;
      const done = (val) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(val);
      };

      const modal = this.createModal({
        id: 'doc-type-selector',
        title: customTitle || 'Elija un documento — Facturación Comercial',
        size: 'md',
        bodyHtml: `<ul class="doc-selector-list" id="doc-sel-ul"></ul>`,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Elegir</span>
            <span><kbd>1</kbd>-<kbd>${list.length}</kbd> Acceso directo</span>
            <span><kbd>Intro</kbd> Abrir</span>
            <span><kbd>Esc</kbd> Cancelar</span>
          </div>
          <button type="button" class="btn btn-primary" id="btn-sel-doc-ok">Abrir (Intro)</button>
        `,
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            selectedIdx = (selectedIdx + 1) % list.length;
            renderList(ul);
            return true;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            selectedIdx = (selectedIdx - 1 + list.length) % list.length;
            renderList(ul);
            return true;
          }
          if (/^[1-9]$/.test(e.key)) {
            const numIdx = Number(e.key) - 1;
            if (numIdx >= 0 && numIdx < list.length) {
              e.preventDefault();
              e.stopPropagation();
              const chosen = list[numIdx];
              setTimeout(() => done(chosen), 0);
              return true;
            }
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            const chosen = list[selectedIdx];
            setTimeout(() => done(chosen), 0);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const ul = modal.backdrop.querySelector('#doc-sel-ul');
      renderList(ul);
      ul.addEventListener('click', (e) => {
        const li = e.target.closest('.doc-selector-item');
        if (!li) return;
        done(list[Number(li.dataset.idx)]);
      });
      modal.backdrop.querySelector('#btn-sel-doc-ok').addEventListener('click', () => {
        done(list[selectedIdx]);
      });
    });
  }

  // 2b. CONSULTA DE PROVEEDORES (F4 en modo Compras)
  async openSupplierLookup(initialQuery = '') {
    const allSuppliers = await this.odoo.getSuppliers();
    return new Promise((resolve) => {
      let filtered = [...allSuppliers];
      let selectedIdx = 0;
      let resolved = false;
      let vtable = null;

      const done = (val) => {
        if (resolved) return;
        resolved = true;
        if (vtable) vtable.destroy();
        modal.close();
        resolve(val);
      };

      const applyFilter = (q) => {
        const n = normalizeSearchText(q);
        filtered = !n
          ? [...allSuppliers]
          : allSuppliers.filter(
              (s) =>
                normalizeSearchText(s.code).includes(n) ||
                normalizeSearchText(s.name).includes(n) ||
                normalizeSearchText(s.vat).includes(n) ||
                normalizeSearchText(s.phone).includes(n)
            );
        selectedIdx = 0;
        if (vtable) vtable.setData(filtered, selectedIdx, 'Sin proveedores coincidentes.');
        updateDetail();
      };

      const updateDetail = () => {
        const s = filtered[selectedIdx];
        const det = modal.backdrop.querySelector('#sup-lkp-detail');
        if (!det) return;
        if (!s) {
          det.innerHTML = `<div style="color:var(--slate-500)">Sin selección</div>`;
          return;
        }
        det.innerHTML = `
          <div class="detail-card">
            <h4>Datos Fiscales y Contacto</h4>
            <div class="kv-grid">
              <span class="k">Código:</span><span class="v">${escHtml(s.code)}</span>
              <span class="k">CIF/NIF:</span><span class="v">${escHtml(s.vat || '-')}</span>
              <span class="k">Teléfono:</span><span class="v">${escHtml(s.phone || '-')}</span>
              <span class="k">Email:</span><span class="v">${escHtml(s.email || '-')}</span>
            </div>
          </div>
          <div class="detail-card">
            <h4>Condiciones y Saldo</h4>
            <div class="kv-grid">
              <span class="k">Forma Pago:</span><span class="v">${escHtml(s.paymentTerm || '-')}</span>
              <span class="k">Subcuenta:</span><span class="v">${escHtml(s.codsubcuenta || '-')}</span>
              <span class="k">Saldo Acreedor:</span><span class="v">${formatMoney(s.balance || 0)} €</span>
              <span class="k">Ciudad:</span><span class="v">${escHtml(s.city || '-')}</span>
            </div>
          </div>
        `;
      };

      const buildRowHtml = (s, idx, selIdx) => `
        <tr class="${idx === selIdx ? 'selected' : ''}" data-idx="${idx}">
          <td><strong>${escHtml(s.code)}</strong></td>
          <td title="${escHtml(s.name)}">${escHtml(s.name)}</td>
          <td>${escHtml(s.vat || '-')}</td>
          <td>${escHtml(s.paymentTerm || '-')}</td>
          <td class="num"><strong>${formatMoney(s.balance || 0)} €</strong></td>
        </tr>`;

      const moveSelection = (next) => {
        if (filtered.length === 0) return;
        const prevIdx = selectedIdx;
        selectedIdx = Math.max(0, Math.min(filtered.length - 1, next));
        if (vtable) vtable.setSelected(prevIdx, selectedIdx);
        updateDetail();
      };

      const modal = this.createModal({
        id: 'supplier-lookup',
        title: `Consulta de Proveedores (${allSuppliers.length}) — F4`,
        size: 'lg',
        bodyHtml: `
          <div class="lookup-search-bar">
            <input type="text" id="sup-lkp-search" placeholder="Filtrar por código, nombre, CIF o teléfono…" value="${escHtml(initialQuery)}" autocomplete="off" />
          </div>
          <div class="lookup-table-wrap" style="height:260px">
            <table class="lookup-table virtual">
              <thead>
                <tr>
                  <th style="width:90px">CÓDIGO</th>
                  <th>PROVEEDOR / RAZÓN SOCIAL</th>
                  <th style="width:105px">CIF/NIF</th>
                  <th style="width:120px">FORMA PAGO</th>
                  <th class="num" style="width:100px">SALDO €</th>
                </tr>
              </thead>
              <tbody id="sup-lkp-tbody"></tbody>
            </table>
          </div>
          <div class="detail-pane" id="sup-lkp-detail"></div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Mover</span>
            <span><kbd>Intro</kbd> Seleccionar proveedor</span>
            <span><kbd>Esc</kbd> Cancelar</span>
          </div>
          <div>
            <button type="button" class="btn btn-primary" id="btn-sup-lkp-ok">Seleccionar (Intro)</button>
            <button type="button" class="btn" id="btn-sup-lkp-close">Cancelar (Esc)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); moveSelection(selectedIdx + 1); return true; }
          if (e.key === 'ArrowUp') { e.preventDefault(); moveSelection(selectedIdx - 1); return true; }
          if (e.key === 'PageDown') { e.preventDefault(); moveSelection(selectedIdx + 10); return true; }
          if (e.key === 'PageUp') { e.preventDefault(); moveSelection(selectedIdx - 10); return true; }
          if (e.key === 'Enter' && filtered[selectedIdx]) {
            e.preventDefault();
            done(filtered[selectedIdx]);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            if (vtable) vtable.destroy();
            resolve(null);
          }
        },
      });

      const searchInp = modal.backdrop.querySelector('#sup-lkp-search');
      const tableWrap = modal.backdrop.querySelector('.lookup-table-wrap');
      const tbody = modal.backdrop.querySelector('#sup-lkp-tbody');
      vtable = createVirtualTable({ tableWrap, tbody, colCount: 5, rowHeight: 27, overscan: 8, buildRowHtml });
      applyFilter(initialQuery);

      searchInp.addEventListener('input', () => applyFilter(searchInp.value));
      tbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        moveSelection(Number(tr.dataset.idx));
      });
      tbody.addEventListener('dblclick', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        done(filtered[Number(tr.dataset.idx)]);
      });
      modal.backdrop.querySelector('#btn-sup-lkp-ok').addEventListener('click', () => done(filtered[selectedIdx] || null));
      modal.backdrop.querySelector('#btn-sup-lkp-close').addEventListener('click', () => done(null));
      requestAnimationFrame(() => searchInp.focus());
    });
  }

  // 2. CONSULTA DE CLIENTES (F4 en campo Cliente)
  async openCustomerLookup(initialQuery = '') {
    let customers = await this.odoo.getCustomers();
    return new Promise((resolve) => {
      const buildSearchIndex = (list) => {
        const index = new Map();
        for (const c of list) {
          index.set(
            c,
            normalizeSearchText(
              `${c.code || ''} ${c.name || ''} ${c.commercialName || ''} ${c.vat || ''} ${c.city || ''} ${c.phone || ''}`
            )
          );
        }
        return index;
      };

      let searchIndex = buildSearchIndex(customers);
      let query = initialQuery;
      let sortField = 'name';
      let sortDir = 1; // 1 = asc, -1 = desc
      let filtered = [];
      let selectedIdx = 0;
      let detailRaf = 0;
      let resolved = false;
      let vtable = null;

      const done = (val) => {
        if (resolved) return;
        resolved = true;
        if (detailRaf) cancelAnimationFrame(detailRaf);
        if (vtable) vtable.destroy();
        modal.close();
        resolve(val);
      };

      const scheduleDetail = () => {
        if (detailRaf) return;
        detailRaf = requestAnimationFrame(() => {
          detailRaf = 0;
          renderDetail();
        });
      };

      const buildCustomerRowHtml = (c, i, selIdx) => `
        <tr class="${i === selIdx ? 'selected' : ''}" data-idx="${i}">
          <td><strong>${escHtml(c.code)}</strong></td>
          <td title="${escHtml(c.name)}">${escHtml(c.name)}</td>
          <td title="${escHtml(c.commercialName)}">${escHtml(c.commercialName)}</td>
          <td>${escHtml(c.vat)}</td>
          <td>${escHtml(c.city)}</td>
          <td class="num">${formatMoney(c.balance)} €</td>
        </tr>`;

      const moveSelection = (nextIdx) => {
        if (filtered.length === 0) return;
        const clamped = Math.max(0, Math.min(filtered.length - 1, nextIdx));
        if (clamped === selectedIdx) return;
        const prevIdx = selectedIdx;
        selectedIdx = clamped;
        vtable.setSelected(prevIdx, selectedIdx);
        scheduleDetail();
      };

      const sortFiltered = () => {
        filtered.sort((a, b) => {
          const va = a[sortField];
          const vb = b[sortField];
          if (typeof va === 'number' || typeof vb === 'number') {
            return ((Number(va) || 0) - (Number(vb) || 0)) * sortDir;
          }
          return String(va || '').localeCompare(String(vb || ''), 'es', { numeric: true, sensitivity: 'base' }) * sortDir;
        });
      };

      const setSort = (field) => {
        if (sortField === field) sortDir = -sortDir;
        else {
          sortField = field;
          sortDir = 1;
        }
        selectedIdx = 0;
        sortFiltered();
        updateSortHeaders();
        renderRows();
        renderDetail();
      };

      const updateSortHeaders = () => {
        modal.backdrop.querySelectorAll('th.sortable').forEach((th) => {
          const active = th.dataset.sort === sortField;
          th.classList.toggle('sort-active', active);
          const ind = th.querySelector('.sort-ind');
          if (ind) ind.textContent = active ? (sortDir === 1 ? '▲' : '▼') : '';
        });
      };

      const applyFilter = () => {
        const tokens = normalizeSearchText(query).trim().split(/\s+/).filter(Boolean);
        filtered =
          tokens.length > 0
            ? customers.filter((c) => {
                const haystack = searchIndex.get(c) || '';
                return tokens.every((t) => haystack.includes(t));
              })
            : [...customers];
        sortFiltered();
        if (selectedIdx >= filtered.length) selectedIdx = Math.max(0, filtered.length - 1);
        if (countLabelEl) {
          countLabelEl.innerHTML =
            tokens.length > 0
              ? `<strong>${filtered.length}</strong> de ${customers.length} clientes`
              : `<strong>${customers.length}</strong> clientes`;
        }
        updateSortHeaders();
        renderRows();
        renderDetail();
      };

      const renderRows = () => {
        vtable.setData(filtered, selectedIdx, `Sin resultados para "${escHtml(query)}"`);
      };

      const renderDetail = () => {
        const c = filtered[selectedIdx];
        if (!c) {
          detailEl.innerHTML = '';
          return;
        }
        detailEl.innerHTML = `
          <div class="detail-card">
            <h4>Datos Generales y Dirección</h4>
            <div class="kv-grid">
              <span class="k">Razón Social:</span><span class="v">${escHtml(c.name)}</span>
              <span class="k">CIF / NIF:</span><span class="v">${escHtml(c.vat || '—')}</span>
              <span class="k">Dirección:</span><span class="v">${escHtml(c.address || '—')}</span>
              <span class="k">Población:</span><span class="v">${escHtml(`${c.zip} ${c.city} (${c.province})`.trim())}</span>
              <span class="k">Teléfono:</span><span class="v">${escHtml(c.phone || '—')}</span>
            </div>
          </div>
          <div class="detail-card">
            <h4>Tarifas, Descuentos y Saldo</h4>
            <div class="kv-grid">
              <span class="k">Tarifa asignada:</span><span class="v">${escHtml(c.pricelistName)}</span>
              <span class="k">Dto. Comercial / P. Pago:</span><span class="v">${formatMoney(c.discount)}% / ${formatMoney(c.earlyPayDiscount)}%</span>
              <span class="k">Forma de Pago:</span><span class="v">${escHtml(c.paymentTerm)}</span>
              <span class="k">Saldo pendiente:</span><span class="v">${formatMoney(c.balance)} €</span>
              <span class="k">Albaranes sin facturar:</span><span class="v">${c.pendingDeliveryCount} (${formatMoney(c.pendingDeliveryTotal)} €)</span>
              <span class="k">Observaciones:</span><span class="v" style="font-weight:500">${escHtml(c.notes || '—')}</span>
            </div>
          </div>
        `;
      };

      const modal = this.createModal({
        id: 'customer-lookup',
        title: 'Consulta de Clientes (res.partner)',
        size: 'lg',
        bodyHtml: `
          <div class="lookup-toolbar">
            <input type="text" id="cust-search-inp" class="lookup-search" value="${escHtml(initialQuery)}" placeholder="Buscar por cualquier parte del nombre, código, CIF o población... (↑/↓ moverse, Intro elegir)" />
            <span id="cust-count-label" style="font-size:11.5px;color:#64748b;white-space:nowrap"><strong>${customers.length}</strong> clientes</span>
            <button type="button" class="btn" id="btn-cust-refresh" title="Recargar clientes desde Odoo" style="padding:4px 8px;font-size:12px">↻</button>
          </div>
          <div class="lookup-table-wrap">
            <table class="lookup-table virtual">
              <thead>
                <tr>
                  <th class="sortable" data-sort="code" style="width:95px" title="Ordenar por Código (Alt+1)">CÓDIGO<span class="sort-ind"></span></th>
                  <th class="sortable" data-sort="name" title="Ordenar por Nombre (Alt+2)">NOMBRE / RAZÓN SOCIAL<span class="sort-ind"></span></th>
                  <th class="sortable" data-sort="commercialName" title="Ordenar por Nombre Comercial (Alt+3)">NOMBRE COMERCIAL<span class="sort-ind"></span></th>
                  <th class="sortable" data-sort="vat" style="width:110px" title="Ordenar por CIF/NIF (Alt+4)">CIF/NIF<span class="sort-ind"></span></th>
                  <th class="sortable" data-sort="city" style="width:130px" title="Ordenar por Población (Alt+5)">POBLACIÓN<span class="sort-ind"></span></th>
                  <th class="sortable num" data-sort="balance" style="width:98px" title="Ordenar por Saldo (Alt+6)">SALDO<span class="sort-ind"></span></th>
                </tr>
              </thead>
              <tbody id="cust-tbody"></tbody>
            </table>
          </div>
          <div class="detail-pane" id="cust-detail"></div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Seleccionar</span>
            <span><kbd>Intro</kbd> Elegir cliente</span>
            <span><kbd>Esc</kbd> Cancelar</span>
          </div>
          <div>
            <button type="button" class="btn" id="btn-cust-cancel">Cancelar (Esc)</button>
            <button type="button" class="btn btn-primary" id="btn-cust-ok">Aceptar (Intro)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            moveSelection(selectedIdx + 1);
            return true;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            moveSelection(selectedIdx - 1);
            return true;
          }
          if (e.key === 'PageDown') {
            e.preventDefault();
            moveSelection(selectedIdx + 12);
            return true;
          }
          if (e.key === 'PageUp') {
            e.preventDefault();
            moveSelection(selectedIdx - 12);
            return true;
          }
          if (e.altKey && /^[1-6]$/.test(e.key)) {
            e.preventDefault();
            const map = ['code', 'name', 'commercialName', 'vat', 'city', 'balance'];
            setSort(map[Number(e.key) - 1]);
            return true;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            if (filtered[selectedIdx]) done(filtered[selectedIdx]);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (vtable) vtable.destroy();
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const searchInp = modal.backdrop.querySelector('#cust-search-inp');
      const countLabelEl = modal.backdrop.querySelector('#cust-count-label');
      const refreshBtn = modal.backdrop.querySelector('#btn-cust-refresh');
      const tbody = modal.backdrop.querySelector('#cust-tbody');
      const tableWrap = modal.backdrop.querySelector('.lookup-table-wrap');
      const detailEl = modal.backdrop.querySelector('#cust-detail');

      vtable = createVirtualTable({
        tableWrap,
        tbody,
        colCount: 6,
        rowHeight: 27,
        overscan: 8,
        buildRowHtml: buildCustomerRowHtml,
      });

      refreshBtn.addEventListener('click', async () => {
        refreshBtn.disabled = true;
        try {
          customers = await this.odoo.getCustomers(true);
          searchIndex = buildSearchIndex(customers);
          selectedIdx = 0;
          applyFilter();
        } finally {
          refreshBtn.disabled = false;
          searchInp.focus();
        }
      });

      modal.backdrop.querySelectorAll('th.sortable').forEach((th) => {
        th.addEventListener('click', () => {
          setSort(th.dataset.sort);
          searchInp.focus();
        });
      });

      searchInp.addEventListener('input', () => {
        query = searchInp.value;
        selectedIdx = 0;
        applyFilter();
      });

      tbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        moveSelection(Number(tr.dataset.idx));
      });

      tbody.addEventListener('dblclick', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        done(filtered[Number(tr.dataset.idx)]);
      });

      modal.backdrop.querySelector('#btn-cust-cancel').addEventListener('click', () => done(null));
      modal.backdrop.querySelector('#btn-cust-ok').addEventListener('click', () => {
        if (filtered[selectedIdx]) done(filtered[selectedIdx]);
      });

      applyFilter(true);
      searchInp.focus();
      searchInp.select();
    });
  }

  // 3. ESTADO DEL CLIENTE (apertura instantánea 0ms + actualización en segundo plano)
  openCustomerStatus(customer) {
    return new Promise((resolve) => {
      let resolved = false;
      const done = (ok) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(ok);
      };

      const modal = this.createModal({
        id: 'customer-status',
        title: `Estado del cliente — ${customer.code}`,
        size: 'md',
        bodyHtml: `
          <div style="margin-bottom:10px;padding:8px 10px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:4px">
            <div style="font-size:14px;font-weight:800;color:#0a1f36">${escHtml(customer.code)} — ${escHtml(customer.name)}</div>
            <div style="font-size:12px;color:#334155">${escHtml(customer.address)} · ${escHtml(customer.city)} · Tel: ${escHtml(customer.phone || '—')}</div>
          </div>
          <div class="detail-pane" style="margin-top:0">
            <div class="detail-card">
              <h4>Saldo y Cartera</h4>
              <div class="kv-grid">
                <span class="k">Saldo actual:</span><span class="v">${formatMoney(customer.balance)} €</span>
                <span class="k">Tarifa:</span><span class="v">${escHtml(customer.pricelistName)}</span>
                <span class="k">Forma de pago:</span><span class="v">${escHtml(customer.paymentTerm)}</span>
              </div>
            </div>
            <div class="detail-card">
              <h4>Albaranes sin facturar</h4>
              <div class="kv-grid">
                <span class="k">Nº Albaranes pend.:</span><span class="v" id="st-pend-cnt">${this.odoo.isDemo() ? customer.pendingDeliveryCount : '…'}</span>
                <span class="k">Importe pendiente:</span><span class="v" id="st-pend-tot">${this.odoo.isDemo() ? `${formatMoney(customer.pendingDeliveryTotal)} €` : '…'}</span>
                <span class="k">Última entrega:</span><span class="v" id="st-pend-date">${this.odoo.isDemo() ? escHtml(customer.lastDeliveryDate) : '…'}</span>
              </div>
            </div>
          </div>
          ${customer.notes ? `<div style="margin-top:8px;font-size:12px;color:#92400e;background:#fef9c3;padding:6px 8px;border-radius:4px"><strong>Nota:</strong> ${escHtml(customer.notes)}</div>` : ''}
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>Intro</kbd> Aceptar cliente</span>
            <span><kbd>Esc</kbd> Cancelar</span>
          </div>
          <div>
            <button type="button" class="btn" id="btn-st-cancel">Cancelar (Esc)</button>
            <button type="button" class="btn btn-primary" id="btn-st-ok">Aceptar (Intro)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            done(true);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        },
      });

      modal.backdrop.querySelector('#btn-st-ok').addEventListener('click', () => done(true));
      modal.backdrop.querySelector('#btn-st-cancel').addEventListener('click', () => done(false));

      if (!this.odoo.isDemo()) {
        this.odoo.getCustomerStatus(customer).then((status) => {
          if (resolved) return;
          const cnt = modal.backdrop.querySelector('#st-pend-cnt');
          const tot = modal.backdrop.querySelector('#st-pend-tot');
          const dt = modal.backdrop.querySelector('#st-pend-date');
          if (cnt) cnt.textContent = String(status.pendingDeliveryCount);
          if (tot) tot.textContent = `${formatMoney(status.pendingDeliveryTotal)} €`;
          if (dt) dt.textContent = status.lastDeliveryDate;
        });
      }
    });
  }

  // 4. CONSULTA DE ARTÍCULOS (F4 en Código — con F4 Búsqueda Avanzada, Ctrl+H Hist. Ventas, F6 Hist. Compras)
  async openProductLookup(initialQuery = '', { initialProductId = null, initialProductCode = '' } = {}) {
    let products = await this.odoo.getProducts();
    return new Promise((resolve) => {
      const buildSearchIndex = (list) => {
        const index = new Map();
        for (const p of list) {
          index.set(
            p,
            normalizeSearchText(`${p.code || ''} ${p.name || ''} ${p.barcode || ''} ${p.category || ''}`)
          );
        }
        return index;
      };

      let searchIndex = buildSearchIndex(products);
      let query = initialQuery;
      let sortField = 'code';
      let sortDir = 1; // 1 = asc, -1 = desc
      let advFilters = { code: '', desc: '', category: '', supplier: '', onlyStock: false };
      let filtered = [];
      let selectedIdx = 0;
      let detailRaf = 0;
      let resolved = false;
      let vtable = null;

      const done = (val) => {
        if (resolved) return;
        resolved = true;
        if (detailRaf) cancelAnimationFrame(detailRaf);
        if (vtable) vtable.destroy();
        modal.close();
        resolve(val);
      };

      const scheduleDetail = () => {
        if (detailRaf) return;
        detailRaf = requestAnimationFrame(() => {
          detailRaf = 0;
          renderDetail();
        });
      };

      const buildProductRowHtml = (p, i, selIdx) => `
        <tr class="${i === selIdx ? 'selected' : ''}" data-idx="${i}">
          <td><strong>${escHtml(p.code)}</strong></td>
          <td title="${escHtml(p.name)}">${escHtml(p.name)}</td>
          <td>${escHtml(p.barcode || '—')}</td>
          <td class="num">${p.stock === null ? '…' : p.stock <= 0 ? `<span class="stock-zero">${formatMoney(p.stock)}</span>` : formatMoney(p.stock)}</td>
          <td class="num"><strong>${formatMoney(p.price)} €</strong></td>
        </tr>`;

      const moveSelection = (nextIdx) => {
        if (filtered.length === 0) return;
        const clamped = Math.max(0, Math.min(filtered.length - 1, nextIdx));
        if (clamped === selectedIdx) return;
        const prevIdx = selectedIdx;
        selectedIdx = clamped;
        vtable.setSelected(prevIdx, selectedIdx);
        scheduleDetail();
      };

      const sortFiltered = () => {
        filtered.sort((a, b) => {
          const va = a[sortField];
          const vb = b[sortField];
          if (sortField === 'stock' || sortField === 'price') {
            return ((Number(va) || 0) - (Number(vb) || 0)) * sortDir;
          }
          return String(va || '').localeCompare(String(vb || ''), 'es', { numeric: true, sensitivity: 'base' }) * sortDir;
        });
      };

      const setSort = (field) => {
        if (sortField === field) sortDir = -sortDir;
        else {
          sortField = field;
          sortDir = 1;
        }
        selectedIdx = 0;
        sortFiltered();
        updateSortHeaders();
        renderRows();
        renderDetail();
      };

      const updateSortHeaders = () => {
        modal.backdrop.querySelectorAll('th.sortable').forEach((th) => {
          const active = th.dataset.sort === sortField;
          th.classList.toggle('sort-active', active);
          const ind = th.querySelector('.sort-ind');
          if (ind) ind.textContent = active ? (sortDir === 1 ? '▲' : '▼') : '';
        });
      };

      const applyFilter = (selectInitialProduct = false) => {
        const tokens = normalizeSearchText(query).trim().split(/\s+/).filter(Boolean);
        const advCode = normalizeSearchText(advFilters.code);
        const advDesc = normalizeSearchText(advFilters.desc);
        const advCat = normalizeSearchText(advFilters.category);
        const advSup = normalizeSearchText(advFilters.supplier);
        const hasFilter =
          tokens.length > 0 ||
          Boolean(advCode || advDesc || advCat || advSup || advFilters.onlyStock);

        filtered = products.filter((p) => {
          if (tokens.length > 0) {
            const haystack = searchIndex.get(p) || '';
            if (!tokens.every((t) => haystack.includes(t))) return false;
          }
          if (advCode && !normalizeSearchText(p.code).includes(advCode)) return false;
          if (advDesc && !normalizeSearchText(p.name).includes(advDesc)) return false;
          if (advCat && !normalizeSearchText(p.category).includes(advCat)) return false;
          if (advSup && !normalizeSearchText(p.supplier).includes(advSup)) return false;
          if (advFilters.onlyStock && (p.stock ?? 0) <= 0) return false;
          return true;
        });
        sortFiltered();
        if (selectInitialProduct && (initialProductId != null || initialProductCode)) {
          const targetCode = String(initialProductCode || '').trim().toLowerCase();
          const matchIdx = filtered.findIndex(
            (p) =>
              (initialProductId != null && String(p.id) === String(initialProductId)) ||
              (targetCode && String(p.code || '').trim().toLowerCase() === targetCode)
          );
          if (matchIdx >= 0) selectedIdx = matchIdx;
        }
        if (selectedIdx >= filtered.length) selectedIdx = Math.max(0, filtered.length - 1);
        if (countLabelEl) {
          countLabelEl.innerHTML = hasFilter
            ? `<strong>${filtered.length}</strong> de ${products.length} arts.`
            : `<strong>${products.length}</strong> arts.`;
        }
        updateSortHeaders();
        renderRows();
        renderDetail();
      };

      const renderRows = () => {
        vtable.setData(filtered, selectedIdx, 'Sin artículos que coincidan');
      };

      const renderDetail = () => {
        const p = filtered[selectedIdx];
        if (!p) {
          detailEl.innerHTML = '';
          return;
        }
        const costWithTax = p.cost * (1 + (p.taxRate || 21) / 100);
        const marginPct = p.price > 0 ? ((p.price - p.cost) / p.price) * 100 : 0;

        detailEl.innerHTML = `
          <div class="detail-card">
            <h4>Datos de Coste y Stock — ${escHtml(p.category)}</h4>
            <div class="kv-grid">
              <span class="k">Tipo IVA:</span><span class="v">${p.taxRate}%</span>
              <span class="k">Precio última compra:</span><span class="v">${formatMoney(p.lastPurchasePrice)} €</span>
              <span class="k">Coste estándar:</span><span class="v">${formatMoney(p.cost)} €</span>
              <span class="k">Coste + Impuestos:</span><span class="v">${formatMoney(costWithTax)} €</span>
              <span class="k">Precio medio compra:</span><span class="v">${formatMoney(p.avgPurchasePrice)} €</span>
              <span class="k">Stock Disp. / Virtual:</span><span class="v">${formatMoney(p.stock)} / ${formatMoney(p.virtualStock)} ${escHtml(p.uom)}</span>
              <span class="k">Margen sobre PVP:</span><span class="v">${marginPct.toFixed(1)}%</span>
              <span class="k">Proveedor habitual:</span><span class="v">${escHtml(p.supplier || '—')}</span>
            </div>
          </div>
          <div class="detail-card">
            <h4>Tarifas de Venta (${this.odoo.isFacturaScripts() ? 'FacturaScripts' : 'product.pricelist'})</h4>
            ${(() => {
              const tariffs = p.tariffs || [];
              const hasMarginCol = tariffs.some((t) => t.margen !== null && t.margen !== undefined);
              return `
                <table class="mini-table">
                  <thead>
                    <tr>
                      <th>TARIFA</th>
                      ${hasMarginCol ? '<th class="num">% MARGEN</th>' : ''}
                      <th class="num">% DTO</th>
                      <th class="num">PVP SIN IVA</th>
                      <th class="num">PVP CON IVA</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${tariffs
                      .map((t) => {
                        const netPrice = t.price * (1 - (Number(t.lineDiscount) || 0) / 100);
                        return `
                      <tr>
                        <td><strong>${escHtml(t.name)}</strong></td>
                        ${hasMarginCol ? `<td class="num">${t.margen !== null && t.margen !== undefined ? `${formatMoney(t.margen)}%` : '—'}</td>` : ''}
                        <td class="num">${formatMoney(t.dto)}%</td>
                        <td class="num"><strong>${formatMoney(t.price)} €</strong></td>
                        <td class="num">${formatMoney(netPrice * (1 + (p.taxRate || 21) / 100))} €</td>
                      </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>`;
            })()}
          </div>
        `;
      };

      const openAdvancedSearch = () => {
        const advModal = this.createModal({
          id: 'product-adv-search',
          title: 'Búsqueda Avanzada de Artículos (F4)',
          size: 'md',
          bodyHtml: `
            <div class="form-grid">
              <div class="form-field">
                <label>Código contiene</label>
                <input type="text" id="adv-code" value="${escHtml(advFilters.code)}" />
              </div>
              <div class="form-field">
                <label>Familia / Categoría</label>
                <input type="text" id="adv-cat" value="${escHtml(advFilters.category)}" placeholder="Ej. Fachadas, Esmaltes..." />
              </div>
              <div class="form-field full">
                <label>Descripción contiene</label>
                <input type="text" id="adv-desc" value="${escHtml(advFilters.desc)}" />
              </div>
              <div class="form-field">
                <label>Proveedor</label>
                <input type="text" id="adv-sup" value="${escHtml(advFilters.supplier)}" placeholder="Ej. Fabricante Demo..." />
              </div>
              <div class="form-field" style="justify-content:end">
                <label style="display:flex;align-items:center;gap:6px;cursor:pointer;margin-top:16px">
                  <input type="checkbox" id="adv-stock" ${advFilters.onlyStock ? 'checked' : ''} />
                  Solo artículos con stock disponible
                </label>
              </div>
            </div>
          `,
          footerHtml: `
            <div class="modal-hints">
              <span><kbd>Intro</kbd> Aplicar filtro</span>
              <span><kbd>Esc</kbd> Volver</span>
            </div>
            <div>
              <button type="button" class="btn" id="btn-adv-clear">Limpiar</button>
              <button type="button" class="btn btn-primary" id="btn-adv-ok">Buscar (Intro)</button>
            </div>
          `,
          onKeyDown: (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              applyAdv();
              return true;
            }
            return false;
          },
          onAfterClose: () => searchInp.focus(),
        });

        const applyAdv = () => {
          advFilters = {
            code: advModal.backdrop.querySelector('#adv-code').value.trim(),
            desc: advModal.backdrop.querySelector('#adv-desc').value.trim(),
            category: advModal.backdrop.querySelector('#adv-cat').value.trim(),
            supplier: advModal.backdrop.querySelector('#adv-sup').value.trim(),
            onlyStock: advModal.backdrop.querySelector('#adv-stock').checked,
          };
          advModal.close();
          selectedIdx = 0;
          applyFilter();
        };

        advModal.backdrop.querySelector('#btn-adv-ok').addEventListener('click', applyAdv);
        advModal.backdrop.querySelector('#btn-adv-clear').addEventListener('click', () => {
          advFilters = { code: '', desc: '', category: '', supplier: '', onlyStock: false };
          advModal.close();
          applyFilter();
        });
        advModal.backdrop.querySelector('#adv-desc').focus();
      };

      const modal = this.createModal({
        id: 'product-lookup',
        title: 'Consulta de Artículos (product.product)',
        size: 'xl',
        bodyHtml: `
          <div class="lookup-toolbar">
            <input type="text" id="prod-search-inp" class="lookup-search" value="${escHtml(initialQuery)}" placeholder="Buscar por cualquier parte del nombre, código o EAN... (F4 Avanz. · Ctrl+H Ventas · F6 Compras)" />
            <span id="prod-count-label" style="font-size:11.5px;color:#64748b;white-space:nowrap"><strong>${products.length}</strong> arts.</span>
            <button type="button" class="btn" id="btn-prod-refresh" title="Recargar artículos desde Odoo" style="padding:4px 8px;font-size:12px">↻</button>
            <button type="button" class="btn" id="btn-prod-adv">Búsq. Avanz. <kbd>F4</kbd></button>
            <button type="button" class="btn" id="btn-prod-hventas">Hist. Ventas <kbd>Ctrl+H</kbd></button>
            <button type="button" class="btn" id="btn-prod-hcompras">Hist. Compras <kbd>F6</kbd></button>
          </div>
          <div class="lookup-table-wrap">
            <table class="lookup-table virtual">
              <thead>
                <tr>
                  <th class="sortable" data-sort="code" style="width:125px" title="Ordenar por Código (Alt+1)">CÓDIGO<span class="sort-ind"></span></th>
                  <th class="sortable" data-sort="name" title="Ordenar por Descripción (Alt+2)">DESCRIPCIÓN<span class="sort-ind"></span></th>
                  <th class="sortable" data-sort="barcode" style="width:155px" title="Ordenar por EAN / Alternativo (Alt+3)">EAN / ALTERNATIVO<span class="sort-ind"></span></th>
                  <th class="sortable num" data-sort="stock" style="width:88px" title="Ordenar por Stock (Alt+4)">STOCK<span class="sort-ind"></span></th>
                  <th class="sortable num" data-sort="price" style="width:108px" title="Ordenar por PVP (Alt+5)">PVP BASE<span class="sort-ind"></span></th>
                </tr>
              </thead>
              <tbody id="prod-tbody"></tbody>
            </table>
          </div>
          <div class="detail-pane" id="prod-detail"></div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Navegar</span>
            <span><kbd>Intro</kbd> Seleccionar</span>
            <span><kbd>F4</kbd> Búsqueda avanzada</span>
            <span><kbd>Ctrl+H</kbd> Hist. Ventas</span>
            <span><kbd>F6</kbd> Hist. Compras</span>
            <span><kbd>Esc</kbd> Cerrar</span>
          </div>
          <div>
            <button type="button" class="btn" id="btn-prod-cancel">Cancelar (Esc)</button>
            <button type="button" class="btn btn-primary" id="btn-prod-ok">Aceptar (Intro)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            moveSelection(selectedIdx + 1);
            return true;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            moveSelection(selectedIdx - 1);
            return true;
          }
          if (e.key === 'PageDown') {
            e.preventDefault();
            moveSelection(selectedIdx + 12);
            return true;
          }
          if (e.key === 'PageUp') {
            e.preventDefault();
            moveSelection(selectedIdx - 12);
            return true;
          }
          if (e.key === 'F4') {
            e.preventDefault();
            openAdvancedSearch();
            return true;
          }
          if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'h') {
            e.preventDefault();
            const p = filtered[selectedIdx];
            if (p) this.openProductSalesHistory(p, null, () => searchInp.focus());
            return true;
          }
          if (e.key === 'F6') {
            e.preventDefault();
            const p = filtered[selectedIdx];
            if (p) this.openProductPurchaseHistory(p, () => searchInp.focus());
            return true;
          }
          if (e.altKey && /^[1-5]$/.test(e.key)) {
            e.preventDefault();
            const map = ['code', 'name', 'barcode', 'stock', 'price'];
            setSort(map[Number(e.key) - 1]);
            return true;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            if (filtered[selectedIdx]) done(filtered[selectedIdx]);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (vtable) vtable.destroy();
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const searchInp = modal.backdrop.querySelector('#prod-search-inp');
      const countLabelEl = modal.backdrop.querySelector('#prod-count-label');
      const refreshBtn = modal.backdrop.querySelector('#btn-prod-refresh');
      const tbody = modal.backdrop.querySelector('#prod-tbody');
      const tableWrap = modal.backdrop.querySelector('.lookup-table-wrap');
      const detailEl = modal.backdrop.querySelector('#prod-detail');

      refreshBtn.addEventListener('click', async () => {
        refreshBtn.disabled = true;
        try {
          products = await this.odoo.getProducts(true);
          searchIndex = buildSearchIndex(products);
          selectedIdx = 0;
          applyFilter();
        } finally {
          refreshBtn.disabled = false;
          searchInp.focus();
        }
      });

      vtable = createVirtualTable({
        tableWrap,
        tbody,
        colCount: 5,
        rowHeight: 27,
        overscan: 8,
        buildRowHtml: buildProductRowHtml,
      });

      modal.backdrop.querySelectorAll('th.sortable').forEach((th) => {
        th.addEventListener('click', () => {
          setSort(th.dataset.sort);
          searchInp.focus();
        });
      });

      searchInp.addEventListener('input', () => {
        query = searchInp.value;
        selectedIdx = 0;
        applyFilter();
      });

      tbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        moveSelection(Number(tr.dataset.idx));
      });
      tbody.addEventListener('dblclick', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        done(filtered[Number(tr.dataset.idx)]);
      });

      modal.backdrop.querySelector('#btn-prod-adv').addEventListener('click', openAdvancedSearch);
      modal.backdrop.querySelector('#btn-prod-hventas').addEventListener('click', () => {
        const p = filtered[selectedIdx];
        if (p) this.openProductSalesHistory(p, null, () => searchInp.focus());
      });
      modal.backdrop.querySelector('#btn-prod-hcompras').addEventListener('click', () => {
        const p = filtered[selectedIdx];
        if (p) this.openProductPurchaseHistory(p, () => searchInp.focus());
      });
      modal.backdrop.querySelector('#btn-prod-cancel').addEventListener('click', () => done(null));
      modal.backdrop.querySelector('#btn-prod-ok').addEventListener('click', () => {
        if (filtered[selectedIdx]) done(filtered[selectedIdx]);
      });

      applyFilter(true);
      searchInp.focus();
      searchInp.select();
    });
  }

  // 5. HISTÓRICO DE VENTAS (Ctrl+H en Artículos o Ctrl+H en línea filtrado por cliente + artículo)
  async openProductSalesHistory(product, customer = null, onAfterClose = null) {
    const custKey = customer ? (customer.codcliente ?? customer.id ?? customer.code) : null;
    const rows = await this.odoo.getProductSalesHistory(product.id, custKey);
    return new Promise((resolve) => {
      let selectedIdx = 0;
      let resolved = false;
      let vtable = null;

      const done = (val) => {
        if (resolved) return;
        resolved = true;
        if (vtable) vtable.destroy();
        modal.close();
        resolve(val);
      };

      const buildRowHtml = (r, i, selIdx) => `
        <tr class="${i === selIdx ? 'selected' : ''}" data-idx="${i}">
          <td>${escHtml(r.date)}</td>
          <td>${escHtml(r.docType)}</td>
          <td><strong>${escHtml(r.docNum)}</strong></td>
          <td title="${escHtml(r.customerName)}">${escHtml(r.customerName)}</td>
          <td class="num">${formatMoney(r.qty)}</td>
          <td class="num"><strong>${formatMoney(r.price)} €</strong></td>
          <td class="num">${formatMoney(r.discount)}%</td>
        </tr>`;

      const moveSelection = (nextIdx) => {
        if (rows.length === 0) return;
        const clamped = Math.max(0, Math.min(rows.length - 1, nextIdx));
        if (clamped === selectedIdx) return;
        const prevIdx = selectedIdx;
        selectedIdx = clamped;
        vtable.setSelected(prevIdx, selectedIdx);
      };

      const title = customer
        ? `Histórico de ventas: ${product.code} → ${customer.name} (Ctrl+H)`
        : `Histórico de ventas artículo: ${product.code} — ${product.name}`;

      const modal = this.createModal({
        id: customer ? 'client-product-history' : 'product-sales-history',
        title,
        size: 'lg',
        bodyHtml: `
          <div style="margin-bottom:8px;font-weight:700;color:#0f2d4d">
            ${escHtml(product.code)} — ${escHtml(product.name)}
            ${customer ? `<span style="color:#0284c7"> · Cliente: ${escHtml(customer.name)}</span>` : ''}
          </div>
          <div class="lookup-table-wrap" style="height:290px">
            <table class="lookup-table virtual">
              <thead>
                <tr>
                  <th style="width:95px">FECHA</th>
                  <th style="width:85px">TIPO</th>
                  <th style="width:130px">DOCUMENTO</th>
                  <th>CLIENTE</th>
                  <th class="num" style="width:75px">CANT.</th>
                  <th class="num" style="width:95px">PRECIO €</th>
                  <th class="num" style="width:70px">DTO.%</th>
                </tr>
              </thead>
              <tbody id="hist-sales-tbody"></tbody>
            </table>
          </div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Mover</span>
            ${rows.length > 0 ? '<span><kbd>Ctrl+V</kbd> Ver documento</span>' : ''}
            ${customer && rows.length > 0 ? '<span><kbd>Intro</kbd> Aplicar este precio a la línea</span>' : ''}
            <span><kbd>Esc</kbd> Volver</span>
          </div>
          <div>
            ${rows.length > 0 ? '<button type="button" class="btn" id="btn-hist-view">Ver doc. (Ctrl+V)</button>' : ''}
            ${customer && rows.length > 0 ? '<button type="button" class="btn btn-primary" id="btn-hist-apply">Aplicar precio (Intro)</button>' : ''}
            <button type="button" class="btn" id="btn-hist-close">Cerrar (Esc)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown' && rows.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx + 1);
            return true;
          }
          if (e.key === 'ArrowUp' && rows.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx - 1);
            return true;
          }
          if (e.key === 'PageDown' && rows.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx + 12);
            return true;
          }
          if (e.key === 'PageUp' && rows.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx - 12);
            return true;
          }
          if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'v' && rows[selectedIdx]) {
            e.preventDefault();
            this.openDocumentViewerModal(rows[selectedIdx], product.code || product.referencia || '');
            return true;
          }
          if (e.key === 'Enter' && customer && rows[selectedIdx]) {
            e.preventDefault();
            done(rows[selectedIdx]);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (vtable) vtable.destroy();
          if (onAfterClose) onAfterClose();
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const tbody = modal.backdrop.querySelector('#hist-sales-tbody');
      const tableWrap = modal.backdrop.querySelector('.lookup-table-wrap');
      vtable = createVirtualTable({
        tableWrap,
        tbody,
        colCount: 7,
        rowHeight: 27,
        overscan: 8,
        buildRowHtml,
      });
      vtable.setData(
        rows,
        selectedIdx,
        `No hay ventas anteriores registradas${customer ? ` para ${escHtml(customer.name)}` : ''}.`
      );
      tbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        moveSelection(Number(tr.dataset.idx));
      });
      if (customer) {
        tbody.addEventListener('dblclick', (e) => {
          const tr = e.target.closest('tr[data-idx]');
          if (tr) done(rows[Number(tr.dataset.idx)]);
        });
        const applyBtn = modal.backdrop.querySelector('#btn-hist-apply');
        if (applyBtn) applyBtn.addEventListener('click', () => done(rows[selectedIdx]));
      }
      const btnView = modal.backdrop.querySelector('#btn-hist-view');
      if (btnView) {
        btnView.addEventListener('click', () => {
          if (rows[selectedIdx]) {
            this.openDocumentViewerModal(rows[selectedIdx], product.code || product.referencia || '');
          }
        });
      }
      modal.backdrop.querySelector('#btn-hist-close').addEventListener('click', () => done(null));
    });
  }

  // 6. HISTÓRICO DE COMPRAS DEL ARTÍCULO (F6)
  async openProductPurchaseHistory(product, onAfterClose = null) {
    const rows = await this.odoo.getProductPurchaseHistory(product.id);
    return new Promise((resolve) => {
      let selectedIdx = 0;
      let vtable = null;

      const buildRowHtml = (r, i, selIdx) => `
        <tr class="${i === selIdx ? 'selected' : ''}" data-idx="${i}">
          <td>${escHtml(r.date)}</td>
          <td><strong>${escHtml(r.docNum)}</strong></td>
          <td title="${escHtml(r.supplier)}">${escHtml(r.supplier)}</td>
          <td class="num">${formatMoney(r.qty)}</td>
          <td class="num"><strong>${formatMoney(r.price)} €</strong></td>
          <td class="num">${formatMoney(r.discount)}%</td>
        </tr>`;

      const moveSelection = (nextIdx) => {
        if (rows.length === 0) return;
        const clamped = Math.max(0, Math.min(rows.length - 1, nextIdx));
        if (clamped === selectedIdx) return;
        const prevIdx = selectedIdx;
        selectedIdx = clamped;
        vtable.setSelected(prevIdx, selectedIdx);
      };

      const modal = this.createModal({
        id: 'product-purchase-history',
        title: `Histórico de compras: ${product.code} — ${product.name}`,
        size: 'lg',
        bodyHtml: `
          <div class="lookup-table-wrap" style="height:280px">
            <table class="lookup-table virtual">
              <thead>
                <tr>
                  <th style="width:100px">FECHA</th>
                  <th style="width:130px">DOCUMENTO</th>
                  <th>PROVEEDOR</th>
                  <th class="num" style="width:80px">CANTIDAD</th>
                  <th class="num" style="width:100px">PRECIO €</th>
                  <th class="num" style="width:75px">DTO.%</th>
                </tr>
              </thead>
              <tbody id="hist-purch-tbody"></tbody>
            </table>
          </div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Mover</span>
            ${rows.length > 0 ? '<span><kbd>Ctrl+V</kbd> Ver documento</span>' : ''}
            <span><kbd>Esc</kbd> Volver a consulta de artículos</span>
          </div>
          <div>
            ${rows.length > 0 ? '<button type="button" class="btn" id="btn-pch-view">Ver doc. (Ctrl+V)</button>' : ''}
            <button type="button" class="btn" id="btn-pch-close">Cerrar (Esc)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown' && rows.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx + 1);
            return true;
          }
          if (e.key === 'ArrowUp' && rows.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx - 1);
            return true;
          }
          if (e.key === 'PageDown' && rows.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx + 12);
            return true;
          }
          if (e.key === 'PageUp' && rows.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx - 12);
            return true;
          }
          if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'v' && rows[selectedIdx]) {
            e.preventDefault();
            this.openDocumentViewerModal(rows[selectedIdx], product.code || product.referencia || '');
            return true;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            modal.close();
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (vtable) vtable.destroy();
          if (onAfterClose) onAfterClose();
          resolve();
        },
      });

      const tbody = modal.backdrop.querySelector('#hist-purch-tbody');
      const tableWrap = modal.backdrop.querySelector('.lookup-table-wrap');
      vtable = createVirtualTable({
        tableWrap,
        tbody,
        colCount: 6,
        rowHeight: 27,
        overscan: 8,
        buildRowHtml,
      });
      vtable.setData(rows, selectedIdx, 'Sin compras anteriores registradas.');
      tbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        moveSelection(Number(tr.dataset.idx));
      });
      const btnView = modal.backdrop.querySelector('#btn-pch-view');
      if (btnView) {
        btnView.addEventListener('click', () => {
          if (rows[selectedIdx]) {
            this.openDocumentViewerModal(rows[selectedIdx], product.code || product.referencia || '');
          }
        });
      }
      modal.backdrop.querySelector('#btn-pch-close').addEventListener('click', () => modal.close());
    });
  }

  openDocumentViewerModal(historyRow, highlightProductCode = '') {
    return new Promise((resolve) => {
      let closed = false;
      const docTitleNum = historyRow?.docNum || 'Documento';
      const docTypeLabel = historyRow?.docType || (historyRow?.supplier !== undefined ? 'Compra' : 'Documento');
      const modal = this.createModal({
        id: 'doc-viewer',
        title: `Visor de Documento — ${escHtml(docTypeLabel)} ${escHtml(docTitleNum)}`,
        size: 'xl',
        bodyHtml: `
          <div id="dv-body">
            <div style="padding:28px;text-align:center;color:var(--text-muted)">
              Cargando documento completo <strong>${escHtml(docTitleNum)}</strong>…
            </div>
          </div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Desplazar líneas</span>
            <span><kbd>Esc</kbd> o <kbd>Intro</kbd> Volver al histórico</span>
          </div>
          <button type="button" class="btn btn-primary" id="btn-dv-close">Volver (Esc)</button>
        `,
        onKeyDown: (e) => {
          const wrap = modal.backdrop.querySelector('#dv-lines-wrap');
          if (wrap) {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              wrap.scrollTop += 34;
              return true;
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              wrap.scrollTop -= 34;
              return true;
            }
            if (e.key === 'PageDown') {
              e.preventDefault();
              wrap.scrollTop += wrap.clientHeight * 0.8;
              return true;
            }
            if (e.key === 'PageUp') {
              e.preventDefault();
              wrap.scrollTop -= wrap.clientHeight * 0.8;
              return true;
            }
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            modal.close();
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          closed = true;
          resolve();
        },
      });

      modal.backdrop.querySelector('#btn-dv-close').addEventListener('click', () => modal.close());

      const bodyEl = modal.backdrop.querySelector('#dv-body');
      const normHighlight = String(highlightProductCode || '').trim().toUpperCase();

      this.odoo
        .getFullDocumentForPreview(historyRow)
        .then((doc) => {
          if (closed) return;
          if (!doc) {
            bodyEl.innerHTML = `
              <div style="padding:24px;text-align:center;color:var(--text-muted)">
                No se ha podido recuperar el detalle completo de <strong>${escHtml(docTitleNum)}</strong>.
              </div>
            `;
            return;
          }

          const titleEl = modal.backdrop.querySelector('.modal-title');
          if (titleEl) {
            titleEl.textContent = `Documento Completo — ${doc.docType} ${doc.ref}`;
          }

          const partyDisplay = [doc.partyCode ? `[${doc.partyCode}]` : '', doc.partyName || '-']
            .filter(Boolean)
            .join(' ');

          const linesHtml = (doc.lines || []).length > 0
            ? doc.lines
                .map((l, idx) => {
                  const lineCode = String(l.code || '').trim().toUpperCase();
                  const isHighlighted =
                    (normHighlight && lineCode === normHighlight) ||
                    (!normHighlight && historyRow?.productId && lineCode === String(historyRow.productId).trim().toUpperCase());
                  return `
                    <tr class="${isHighlighted ? 'is-selected' : ''}" data-dv-idx="${idx}">
                      <td class="num" style="color:var(--text-muted)">${idx + 1}</td>
                      <td><strong>${escHtml(l.code || '-')}</strong>${isHighlighted ? ' <span class="badge-tag" style="background:#fef3c7;color:#92400e;border:1px solid #f59e0b;font-size:10px;padding:0 4px">★</span>' : ''}</td>
                      <td>${escHtml(l.description || '')}</td>
                      <td class="num">${Number(l.qty || 0)}</td>
                      <td class="num">${formatMoney(l.price || 0)} €</td>
                      <td class="num">${Number(l.discount || 0)}%</td>
                      <td class="num">${Number(l.taxRate ?? 21)}%</td>
                      <td class="num"><strong>${formatMoney(l.subtotal || 0)} €</strong></td>
                    </tr>
                  `;
                })
                .join('')
            : `<tr><td colspan="8" style="text-align:center;padding:18px;color:var(--text-muted)">Sin líneas registradas en este documento.</td></tr>`;

          bodyEl.innerHTML = `
            <div class="product-meta-strip" style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:10px">
              <div><small>${escHtml(doc.docType)}</small><div><strong>${escHtml(doc.ref)}</strong></div></div>
              <div><small>Fecha</small><div><strong>${escHtml(doc.date || '-')}</strong></div></div>
              <div><small>${escHtml(doc.partyLabel || 'Cliente')}${doc.partyVat ? ` (${escHtml(doc.partyVat)})` : ''}</small><div><strong>${escHtml(partyDisplay)}</strong></div></div>
              <div><small>Estado</small><div><strong>${escHtml(doc.state || 'Emitido')}</strong></div></div>
            </div>
            <div class="lookup-table-wrap" id="dv-lines-wrap" style="height:290px">
              <table class="lookup-table">
                <thead>
                  <tr>
                    <th class="num" style="width:42px">#</th>
                    <th style="width:125px">CÓDIGO</th>
                    <th>DESCRIPCIÓN</th>
                    <th class="num" style="width:72px">CANT.</th>
                    <th class="num" style="width:92px">PRECIO €</th>
                    <th class="num" style="width:65px">DTO.%</th>
                    <th class="num" style="width:62px">IVA%</th>
                    <th class="num" style="width:105px">SUBTOTAL €</th>
                  </tr>
                </thead>
                <tbody id="dv-lines-tbody">${linesHtml}</tbody>
              </table>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:14px;margin-top:10px;flex-wrap:wrap">
              <div style="font-size:12px;color:var(--text-muted);flex:1;min-width:220px">
                ${doc.notes ? `<strong>Observaciones:</strong> ${escHtml(doc.notes)}` : `<span>${(doc.lines || []).length} línea(s) en el documento</span>`}
              </div>
              <div style="display:flex;gap:18px;align-items:center;background:var(--bg-subtle,#f8fafc);border:1px solid var(--border,#cbd5e1);border-radius:6px;padding:8px 14px;font-size:13px">
                <div><span style="color:var(--text-muted)">Base Imp.:</span> <strong>${formatMoney(doc.netBase || 0)} €</strong></div>
                <div><span style="color:var(--text-muted)">IVA:</span> <strong>${formatMoney(doc.totalVat || 0)} €</strong></div>
                <div style="font-size:15px"><span style="color:var(--text-muted)">TOTAL:</span> <strong style="color:var(--accent,#1d4ed8)">${formatMoney(doc.grandTotal || 0)} €</strong></div>
              </div>
            </div>
          `;

          const highlightedRow = bodyEl.querySelector('#dv-lines-tbody tr.is-selected');
          if (highlightedRow) {
            highlightedRow.scrollIntoView({ block: 'center' });
          }
        })
        .catch((err) => {
          if (closed) return;
          bodyEl.innerHTML = `
            <div style="padding:24px;text-align:center;color:#b91c1c">
              Error al cargar el documento <strong>${escHtml(docTitleNum)}</strong>: ${escHtml(err?.message || err)}
            </div>
          `;
        });
    });
  }

  // 7. ALERTA DE STOCK ("Artículo sin stock disponible", se cierra con Esc o Intro)
  openStockAlert(productName, currentStock, requestedQty) {
    return new Promise((resolve) => {
      let resolved = false;
      const done = () => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve();
      };

      const modal = this.createModal({
        id: 'stock-alert',
        title: 'Información de Almacén',
        size: 'sm',
        bodyHtml: `
          <div class="alert-box">
            <div class="alert-icon">⚠️</div>
            <div>
              <div style="color:#991b1b;font-size:15px;margin-bottom:4px">Artículo sin stock disponible</div>
              <div style="font-size:12.5px;color:#334155">${escHtml(productName)}</div>
              <div style="font-size:12px;color:#64748b;margin-top:4px">
                Stock actual: <strong>${formatMoney(currentStock)}</strong> · Solicitado: <strong>${formatMoney(requestedQty)}</strong>
              </div>
            </div>
          </div>
        `,
        footerHtml: `
          <div class="modal-hints"><span><kbd>Intro</kbd> o <kbd>Esc</kbd> Continuar igualmente</span></div>
          <button type="button" class="btn btn-primary" id="btn-stock-ok">Aceptar (Intro)</button>
        `,
        onKeyDown: (e) => {
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.preventDefault();
            done();
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve();
          }
        },
      });
      modal.backdrop.querySelector('#btn-stock-ok').addEventListener('click', done);
    });
  }

  // 8. DATOS DEL DOCUMENTO (F10 en Albarán / Factura / Pedido / Presupuesto)
  openDocDataModal(doc) {
    return new Promise((resolve) => {
      let resolved = false;
      const done = (val) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(val);
      };

      const modal = this.createModal({
        id: 'doc-data-modal',
        title: `Datos del documento — ${doc.type.title}`,
        size: 'md',
        bodyHtml: `
          <div class="form-grid">
            <div class="form-field full">
              <label>Dirección de envío / obra</label>
              <input type="text" id="dd-ship-addr" value="${escHtml(doc.shippingAddress)}" />
            </div>
            <div class="form-field">
              <label>Persona de contacto</label>
              <input type="text" id="dd-contact" value="${escHtml(doc.contact)}" />
            </div>
            <div class="form-field">
              <label>Su Nº Pedido / Referencia</label>
              <input type="text" id="dd-client-ref" value="${escHtml(doc.clientOrderRef)}" />
            </div>
            <div class="form-field">
              <label>Forma de pago</label>
              <input type="text" id="dd-payterm" value="${escHtml(doc.paymentTerm)}" />
            </div>
            <div class="form-field">
              <label>Gastos de envío (€)</label>
              <input type="text" id="dd-ship-cost" class="num" value="${formatMoney(doc.shippingCost)}" />
            </div>
            <div class="form-field">
              <label>Descuento comercial (%)</label>
              <input type="text" id="dd-global-dto" class="num" value="${formatMoney(doc.globalDiscount)}" />
            </div>
            <div class="form-field">
              <label>Dto. pronto pago (%)</label>
              <input type="text" id="dd-early-dto" class="num" value="${formatMoney(doc.earlyPayDiscount)}" />
            </div>
            <div class="form-field full">
              <label>Observaciones del documento</label>
              <textarea id="dd-notes" rows="3">${escHtml(doc.notes)}</textarea>
            </div>
          </div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>Tab</kbd> / <kbd>Intro</kbd> Siguiente campo</span>
            <span><kbd>F10</kbd> Confirmar documento</span>
            <span><kbd>Esc</kbd> Volver</span>
          </div>
          <div>
            <button type="button" class="btn" id="btn-dd-cancel">Volver (Esc)</button>
            <button type="button" class="btn btn-success" id="btn-dd-ok">Confirmar (F10)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'F10') {
            e.preventDefault();
            submit();
            return true;
          }
          if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
            e.preventDefault();
            const inputs = Array.from(modal.backdrop.querySelectorAll('input, textarea'));
            const idx = inputs.indexOf(e.target);
            if (idx >= 0 && idx < inputs.length - 1) {
              inputs[idx + 1].focus();
              inputs[idx + 1].select?.();
            } else {
              submit();
            }
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const submit = () => {
        done({
          shippingAddress: modal.backdrop.querySelector('#dd-ship-addr').value.trim(),
          contact: modal.backdrop.querySelector('#dd-contact').value.trim(),
          clientOrderRef: modal.backdrop.querySelector('#dd-client-ref').value.trim(),
          paymentTerm: modal.backdrop.querySelector('#dd-payterm').value.trim(),
          shippingCost: parseLocaleNumber(modal.backdrop.querySelector('#dd-ship-cost').value),
          globalDiscount: parseLocaleNumber(modal.backdrop.querySelector('#dd-global-dto').value),
          earlyPayDiscount: parseLocaleNumber(modal.backdrop.querySelector('#dd-early-dto').value),
          notes: modal.backdrop.querySelector('#dd-notes').value.trim(),
        });
      };

      modal.backdrop.querySelector('#btn-dd-ok').addEventListener('click', submit);
      modal.backdrop.querySelector('#btn-dd-cancel').addEventListener('click', () => done(null));
      const firstInp = modal.backdrop.querySelector('#dd-ship-addr');
      firstInp.focus();
      firstInp.select();
    });
  }

  // 9. MÉTODO DE COBRO / ENTREGA A CUENTA (F10 en TPV y paso 2 en Albarán/Factura)
  openPaymentModal(grandTotal, { isDeposit = false } = {}) {
    const methods = this.odoo.getPaymentMethods();
    return new Promise((resolve) => {
      let selectedIdx = 0;
      let resolved = false;

      const done = (val) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(val);
      };

      const renderMethods = () => {
        ul.innerHTML = methods
          .map(
            (m, i) => `
            <li class="pay-method-item ${i === selectedIdx ? 'selected' : ''}" data-idx="${i}">
              <span>${escHtml(m.code)} ${escHtml(m.name)}</span>
              <span>${i === selectedIdx ? '◀' : ''}</span>
            </li>`
          )
          .join('');
      };

      const updateCalc = () => {
        const delivered = parseLocaleNumber(amtInp.value);
        const pending = Math.max(0, grandTotal - delivered);
        const change = Math.max(0, delivered - grandTotal);
        pendingEl.textContent = `${formatMoney(pending)} €`;
        deliveredEl.textContent = `${formatMoney(delivered)} €`;
        changeEl.textContent = `${formatMoney(change)} €`;
      };

      const confirm = () => {
        const delivered = parseLocaleNumber(amtInp.value);
        done({
          skipped: false,
          method: methods[selectedIdx],
          delivered,
          change: Math.max(0, delivered - grandTotal),
        });
      };

      const modal = this.createModal({
        id: 'payment-modal',
        title: isDeposit ? 'Entrega a cuenta (Opcional — Esc para omitir)' : 'Método de Cobro — Cierre de Documento',
        size: 'md',
        bodyHtml: `
          <div class="payment-grid">
            <ul class="pay-methods-list" id="pay-methods-ul"></ul>
            <div class="pay-right-panel">
              <div class="pay-amount-box">
                <label for="pay-delivered-inp">ENTREGA (€) — Total: ${formatMoney(grandTotal)} €</label>
                <input type="text" id="pay-delivered-inp" class="pay-big-input" value="${isDeposit ? '0,00' : formatMoney(grandTotal)}" autocomplete="off" />
              </div>
              <div class="pay-summary-lines">
                <span>TOTAL DOCUMENTO:</span><span class="val">${formatMoney(grandTotal)} €</span>
                <span>ENTREGADO:</span><span class="val" id="pay-lbl-delivered">0,00 €</span>
                <span>PENDIENTE:</span><span class="val pending-val" id="pay-lbl-pending">0,00 €</span>
                <span>CAMBIO:</span><span class="val change-val" id="pay-lbl-change">0,00 €</span>
              </div>
            </div>
          </div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Cambiar método</span>
            <span><kbd>Intro</kbd> / <kbd>F10</kbd> Confirmar</span>
            <span><kbd>Esc</kbd> ${isDeposit ? 'Sin entrega a cuenta' : 'Cancelar'}</span>
          </div>
          <div>
            ${isDeposit ? '<button type="button" class="btn" id="btn-pay-skip">Sin entrega (Esc)</button>' : '<button type="button" class="btn" id="btn-pay-cancel">Cancelar (Esc)</button>'}
            <button type="button" class="btn btn-success" id="btn-pay-ok">Confirmar (Intro)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            selectedIdx = (selectedIdx + 1) % methods.length;
            renderMethods();
            return true;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            selectedIdx = (selectedIdx - 1 + methods.length) % methods.length;
            renderMethods();
            return true;
          }
          if (e.key === 'Enter' || e.key === 'F10') {
            e.preventDefault();
            confirm();
            return true;
          }
          if (e.key === 'Escape' && isDeposit) {
            e.preventDefault();
            done({ skipped: true, method: null, delivered: 0, change: 0 });
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve(isDeposit ? { skipped: true, method: null, delivered: 0, change: 0 } : null);
          }
        },
      });

      const ul = modal.backdrop.querySelector('#pay-methods-ul');
      const amtInp = modal.backdrop.querySelector('#pay-delivered-inp');
      const deliveredEl = modal.backdrop.querySelector('#pay-lbl-delivered');
      const pendingEl = modal.backdrop.querySelector('#pay-lbl-pending');
      const changeEl = modal.backdrop.querySelector('#pay-lbl-change');

      ul.addEventListener('click', (e) => {
        const li = e.target.closest('.pay-method-item');
        if (!li) return;
        selectedIdx = Number(li.dataset.idx);
        renderMethods();
        amtInp.focus();
      });

      amtInp.addEventListener('input', updateCalc);
      modal.backdrop.querySelector('#btn-pay-ok').addEventListener('click', confirm);
      const skipBtn = modal.backdrop.querySelector('#btn-pay-skip');
      if (skipBtn) skipBtn.addEventListener('click', () => done({ skipped: true, method: null, delivered: 0, change: 0 }));
      const cancelBtn = modal.backdrop.querySelector('#btn-pay-cancel');
      if (cancelBtn) cancelBtn.addEventListener('click', () => done(null));

      renderMethods();
      updateCalc();
      amtInp.focus();
      amtInp.select();
    });
  }

  // 10. DIÁLOGO DE IMPRESIÓN (tras grabar el documento)
  openPrintModal(savedResult, isTpv) {
    const canUseFsPdf = this.odoo.isFacturaScripts() && !savedResult.simulated && savedResult.id != null;
    const typeId = savedResult.record?.type?.id || savedResult.record?.typeId || 'invoice';
    const isDraftFsInvoice =
      canUseFsPdf && (typeId === 'invoice' || typeId === 'simplified') && Boolean(savedResult.editable);
    const fsFormats = canUseFsPdf ? this.odoo.getFacturaScriptsDocFormats(typeId) : [];
    const defaultFormatId = (() => {
      if (typeId === 'simplified') {
        return fsFormats.find((f) => /simpl/i.test(`${f.nombre} ${f.titulo}`))?.id || '';
      }
      if (typeId === 'proforma') {
        return fsFormats.find((f) => /proforma/i.test(`${f.nombre} ${f.titulo}`))?.id || '';
      }
      return '';
    })();

    return new Promise((resolve) => {
      let resolved = false;
      const done = (val) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(val);
      };

      const modal = this.createModal({
        id: 'print-modal',
        title: `${savedResult.simulated ? 'Simulación' : 'Documento guardado'}: ${savedResult.ref} — Imprimir`,
        size: 'sm',
        bodyHtml: `
          ${
            savedResult.simulated
              ? `<div style="margin-bottom:10px;padding:8px;background:#fef3c7;border:1px solid #d97706;border-radius:4px;color:#92400e;font-weight:700">
                  🧪 Simulado en local (${escHtml(savedResult.model)}) — SIN escritura en el ERP
                </div>`
              : `<div style="margin-bottom:10px;padding:8px;background:#dcfce7;border:1px solid #16a34a;border-radius:4px;color:#14532d;font-weight:700">
                  ✔ Grabado correctamente en ${escHtml(savedResult.model)} (${escHtml(savedResult.ref)})
                </div>`
          }
          ${
            isDraftFsInvoice
              ? `<div id="prn-draft-banner" style="margin-bottom:10px;padding:8px;background:#fffbeb;border:1px solid #f59e0b;border-radius:4px;color:#92400e;font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:8px">
                  <span>Estado actual: <strong>Boceto</strong></span>
                  <button type="button" class="btn" id="btn-prn-emit" style="padding:4px 8px;font-size:11.5px">Emitir factura (F5)</button>
                </div>`
              : ''
          }
          <div class="form-grid">
            <div class="form-field full">
              <label>Formato de salida</label>
              <select id="prn-format">
                ${canUseFsPdf ? '<option value="fs-pdf" selected>PDF Oficial FacturaScripts (Recomendado)</option>' : ''}
                <option value="ticket" ${!canUseFsPdf && isTpv ? 'selected' : ''}>Ticket 80mm (${canUseFsPdf ? 'Impresión local rápida' : 'Impresora térmica / TPV'})</option>
                <option value="a4" ${!canUseFsPdf && !isTpv ? 'selected' : ''}>Documento A4 (${canUseFsPdf ? 'Plantilla local FastERP' : 'Impresora comercial'})</option>
              </select>
            </div>
            ${
              fsFormats.length > 0
                ? `<div class="form-field full" id="prn-fs-format-wrap">
                    <label>Formato FacturaScripts</label>
                    <select id="prn-fs-format">
                      <option value="">Automático (según serie)</option>
                      ${fsFormats
                        .map(
                          (f) =>
                            `<option value="${escHtml(String(f.id))}" ${String(f.id) === String(defaultFormatId) ? 'selected' : ''}>${escHtml(f.nombre || f.titulo || `Formato #${f.id}`)}</option>`
                        )
                        .join('')}
                    </select>
                  </div>`
                : ''
            }
            <div class="form-field">
              <label>Nº de copias</label>
              <input type="number" id="prn-copies" value="1" min="1" max="5" />
            </div>
            <div class="form-field" id="prn-unvalued-wrap" style="justify-content:end">
              <label style="display:flex;align-items:center;gap:6px;margin-top:16px">
                <input type="checkbox" id="prn-unvalued" /> Sin valorar
              </label>
            </div>
          </div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>Intro</kbd> Imprimir</span>
            <span><kbd>Esc</kbd> No imprimir</span>
          </div>
          <div>
            <button type="button" class="btn" id="btn-prn-skip">No imprimir (Esc)</button>
            <button type="button" class="btn btn-primary" id="btn-prn-ok">Imprimir (Intro)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'F5' && isDraftFsInvoice && savedResult.editable) {
            e.preventDefault();
            emitNow();
            return true;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve({ print: false });
          }
        },
      });

      const fmtSel = modal.backdrop.querySelector('#prn-format');
      const fsWrap = modal.backdrop.querySelector('#prn-fs-format-wrap');
      const unvaluedWrap = modal.backdrop.querySelector('#prn-unvalued-wrap');
      const togglePrintOptions = () => {
        const isFsPdf = fmtSel.value === 'fs-pdf';
        if (fsWrap) fsWrap.classList.toggle('hidden', !isFsPdf);
        if (unvaluedWrap) unvaluedWrap.classList.toggle('hidden', isFsPdf);
      };
      fmtSel.addEventListener('change', togglePrintOptions);
      togglePrintOptions();

      const submit = () => {
        const fsFmtEl = modal.backdrop.querySelector('#prn-fs-format');
        done({
          print: true,
          format: fmtSel.value,
          unvalued: modal.backdrop.querySelector('#prn-unvalued').checked,
          fsFormatId: fsFmtEl ? fsFmtEl.value || null : null,
        });
      };

      const emitBtn = modal.backdrop.querySelector('#btn-prn-emit');
      const draftBanner = modal.backdrop.querySelector('#prn-draft-banner');
      const emitNow = async () => {
        if (!emitBtn || !savedResult.editable) return;
        emitBtn.disabled = true;
        emitBtn.textContent = 'Emitiendo...';
        try {
          const res = await this.odoo.emitFacturaScriptsInvoice(savedResult.id);
          savedResult.editable = false;
          savedResult.stateName = res.stateName || 'Emitida';
          if (savedResult.record) {
            savedResult.record.editable = false;
            savedResult.record.stateName = savedResult.stateName;
          }
          if (draftBanner) {
            draftBanner.style.background = '#dcfce7';
            draftBanner.style.borderColor = '#16a34a';
            draftBanner.style.color = '#14532d';
            draftBanner.innerHTML = `<span>✔ Factura cambiada a <strong>${escHtml(savedResult.stateName)}</strong> (ya no es boceto).</span>`;
          }
        } catch (err) {
          emitBtn.disabled = false;
          emitBtn.textContent = 'Reintentar (F5)';
          if (draftBanner) {
            const errSpan = draftBanner.querySelector('span');
            if (errSpan) errSpan.textContent = `✘ Error: ${err?.message || String(err)}`;
          }
        }
      };
      if (emitBtn) emitBtn.addEventListener('click', emitNow);

      modal.backdrop.querySelector('#btn-prn-ok').addEventListener('click', submit);
      modal.backdrop.querySelector('#btn-prn-skip').addEventListener('click', () => done({ print: false }));
    });
  }

  openPdfPreviewModal({ title, blobUrl, filename }) {
    return new Promise((resolve) => {
      let resolved = false;
      const done = (val) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(val);
      };

      const modal = this.createModal({
        id: 'pdf-preview-modal',
        title: title || 'Vista previa PDF oficial',
        size: 'lg',
        bodyHtml: `
          <iframe id="pdf-preview-frame" src="${blobUrl}" style="width:100%;height:72vh;border:1px solid #cbd5e1;border-radius:4px;background:#fff"></iframe>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>Intro</kbd> Imprimir PDF</span>
            <span><kbd>Esc</kbd> Cerrar</span>
          </div>
          <div>
            <a class="btn" id="btn-pdf-download" href="${blobUrl}" download="${escHtml(filename || 'documento.pdf')}">Descargar PDF</a>
            <button type="button" class="btn" id="btn-pdf-close">Cerrar (Esc)</button>
            <button type="button" class="btn btn-primary" id="btn-pdf-print">Imprimir PDF (Intro)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            printFrame();
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          setTimeout(() => {
            try {
              URL.revokeObjectURL(blobUrl);
            } catch {}
          }, 1000);
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const printFrame = () => {
        const frame = modal.backdrop.querySelector('#pdf-preview-frame');
        try {
          frame?.contentWindow?.focus();
          frame?.contentWindow?.print();
        } catch {}
      };

      modal.backdrop.querySelector('#btn-pdf-print').addEventListener('click', printFrame);
      modal.backdrop.querySelector('#btn-pdf-close').addEventListener('click', () => done(null));
    });
  }

  // 11b. BUSCAR DOCUMENTOS DE COMPRA (F2 en modo Compras)
  async openSearchPurchaseDocsModal() {
    const docs = await this.odoo.getPurchaseDocuments();
    return new Promise((resolve) => {
      let filtered = [...docs];
      let selectedIdx = 0;
      let resolved = false;
      let vtable = null;

      const done = (val) => {
        if (resolved) return;
        resolved = true;
        if (vtable) vtable.destroy();
        modal.close();
        resolve(val);
      };

      const buildRowHtml = (d, i, selIdx) => `
        <tr class="${i === selIdx ? 'selected' : ''}" data-idx="${i}">
          <td><strong>${escHtml(d.ref)}</strong></td>
          <td>${escHtml(d.docType || 'Compra')}</td>
          <td>${escHtml(d.date || '-')}</td>
          <td title="${escHtml(d.supplier || '-')}">${escHtml(d.supplier || '-')}</td>
          <td style="font-weight:700;color:${d.paid ? '#15803d' : '#b45309'}">${escHtml(d.state || '-')}</td>
          <td class="num"><strong>${formatMoney(d.grandTotal || 0)} €</strong></td>
        </tr>`;

      const applyFilter = (q) => {
        const n = normalizeSearchText(q);
        filtered = !n
          ? [...docs]
          : docs.filter(
              (d) =>
                normalizeSearchText(d.ref).includes(n) ||
                normalizeSearchText(d.supplier).includes(n) ||
                normalizeSearchText(d.docType).includes(n)
            );
        selectedIdx = 0;
        if (vtable) vtable.setData(filtered, selectedIdx, 'Sin documentos de compra registrados.');
      };

      const moveSelection = (next) => {
        if (filtered.length === 0) return;
        const prevIdx = selectedIdx;
        selectedIdx = Math.max(0, Math.min(filtered.length - 1, next));
        if (vtable) vtable.setSelected(prevIdx, selectedIdx);
      };

      const modal = this.createModal({
        id: 'search-purchase-docs',
        title: `Documentos de Compra (${docs.length}) — F2`,
        size: 'lg',
        bodyHtml: `
          <div class="lookup-search-bar">
            <input type="text" id="spdocs-search" placeholder="Filtrar por número, tipo o proveedor…" autocomplete="off" />
          </div>
          <div class="lookup-table-wrap" style="height:310px">
            <table class="lookup-table virtual">
              <thead>
                <tr>
                  <th style="width:130px">NÚMERO</th>
                  <th style="width:130px">TIPO</th>
                  <th style="width:92px">FECHA</th>
                  <th>PROVEEDOR</th>
                  <th style="width:125px">ESTADO</th>
                  <th class="num" style="width:105px">TOTAL €</th>
                </tr>
              </thead>
              <tbody id="spdocs-tbody"></tbody>
            </table>
          </div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Mover</span>
            <span><kbd>Intro</kbd> / <kbd>Ctrl+V</kbd> Ver documento completo</span>
            <span><kbd>Esc</kbd> Cerrar</span>
          </div>
          <div>
            <button type="button" class="btn btn-primary" id="btn-spdocs-view">Ver doc. (Intro)</button>
            <button type="button" class="btn" id="btn-spdocs-close">Cerrar (Esc)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); moveSelection(selectedIdx + 1); return true; }
          if (e.key === 'ArrowUp') { e.preventDefault(); moveSelection(selectedIdx - 1); return true; }
          if ((e.key === 'Enter' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v')) && filtered[selectedIdx]) {
            e.preventDefault();
            this.openDocumentViewerModal(filtered[selectedIdx]);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            if (vtable) vtable.destroy();
            resolve(null);
          }
        },
      });

      const searchInp = modal.backdrop.querySelector('#spdocs-search');
      const tableWrap = modal.backdrop.querySelector('.lookup-table-wrap');
      const tbody = modal.backdrop.querySelector('#spdocs-tbody');
      vtable = createVirtualTable({ tableWrap, tbody, colCount: 6, rowHeight: 27, overscan: 8, buildRowHtml });
      applyFilter('');

      searchInp.addEventListener('input', () => applyFilter(searchInp.value));
      tbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        moveSelection(Number(tr.dataset.idx));
      });
      tbody.addEventListener('dblclick', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        const item = filtered[Number(tr.dataset.idx)];
        if (item) this.openDocumentViewerModal(item);
      });
      modal.backdrop.querySelector('#btn-spdocs-view').addEventListener('click', () => {
        if (filtered[selectedIdx]) this.openDocumentViewerModal(filtered[selectedIdx]);
      });
      modal.backdrop.querySelector('#btn-spdocs-close').addEventListener('click', () => done(null));
      requestAnimationFrame(() => searchInp.focus());
    });
  }

  // 11. BUSCAR DOCUMENTOS GUARDADOS (F2)
  async openSearchDocsModal() {
    const docs = await this.odoo.getRecentDocuments();
    return new Promise((resolve) => {
      let selectedIdx = 0;
      let resolved = false;
      let vtable = null;

      const done = (val) => {
        if (resolved) return;
        resolved = true;
        if (vtable) vtable.destroy();
        modal.close();
        resolve(val);
      };

      const canEmitSelected = (d) =>
        this.odoo.isFacturaScripts() &&
        !this.odoo.isSimulation() &&
        Boolean(d) &&
        !d.simulated &&
        (d.typeId === 'invoice' || d.typeId === 'simplified') &&
        Boolean(d.editable);

      const buildRowHtml = (d, i, selIdx) => {
        const stateText = d.state || (d.simulated ? 'Simulación' : '—');
        const stateColor = d.editable ? '#b45309' : '#15803d';
        return `
        <tr class="${i === selIdx ? 'selected' : ''}" data-idx="${i}">
          <td><strong>${escHtml(d.ref)}</strong></td>
          <td>${escHtml(d.typeLabel)}</td>
          <td>${escHtml(d.date)}</td>
          <td title="${escHtml(d.customer?.name || '—')}">${escHtml(d.customer?.name || '—')}</td>
          <td style="font-weight:700;color:${stateColor}">${escHtml(stateText)}</td>
          <td class="num"><strong>${formatMoney(d.totals?.grandTotal || 0)} €</strong></td>
        </tr>`;
      };

      const updateEmitControls = () => {
        const btn = modal.backdrop.querySelector('#btn-sdocs-emit');
        if (!btn) return;
        const allowed = canEmitSelected(docs[selectedIdx]);
        btn.classList.toggle('hidden', !allowed);
        btn.disabled = !allowed;
      };

      const moveSelection = (nextIdx) => {
        if (docs.length === 0) return;
        const clamped = Math.max(0, Math.min(docs.length - 1, nextIdx));
        if (clamped === selectedIdx) return;
        const prevIdx = selectedIdx;
        selectedIdx = clamped;
        vtable.setSelected(prevIdx, selectedIdx);
        updateEmitControls();
      };

      const modal = this.createModal({
        id: 'search-docs',
        title: 'Documentos Recientes (F2)',
        size: 'lg',
        bodyHtml: `
          <div class="lookup-table-wrap" style="height:310px">
            <table class="lookup-table virtual">
              <thead>
                <tr>
                  <th style="width:130px">NÚMERO</th>
                  <th style="width:100px">TIPO</th>
                  <th style="width:95px">FECHA</th>
                  <th>CLIENTE</th>
                  <th style="width:105px">ESTADO</th>
                  <th class="num" style="width:110px">TOTAL €</th>
                </tr>
              </thead>
              <tbody id="sdocs-tbody"></tbody>
            </table>
          </div>
          <div id="sdocs-status" style="margin-top:8px;font-size:12px;font-weight:700;min-height:16px"></div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Seleccionar</span>
            ${this.odoo.isFacturaScripts() && !this.odoo.isSimulation() ? '<span><kbd>F5</kbd> Emitir Boceto</span>' : ''}
            <span><kbd>Intro</kbd> Reimprimir</span>
            <span><kbd>Esc</kbd> Cerrar</span>
          </div>
          <div>
            <button type="button" class="btn hidden" id="btn-sdocs-emit">Emitir factura (F5)</button>
            ${docs.length > 0 ? '<button type="button" class="btn btn-primary" id="btn-sdocs-print">Reimprimir (Intro)</button>' : ''}
            <button type="button" class="btn" id="btn-sdocs-close">Cerrar (Esc)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'F5' && canEmitSelected(docs[selectedIdx])) {
            e.preventDefault();
            emitSelected();
            return true;
          }
          if (e.key === 'ArrowDown' && docs.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx + 1);
            return true;
          }
          if (e.key === 'ArrowUp' && docs.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx - 1);
            return true;
          }
          if (e.key === 'PageDown' && docs.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx + 12);
            return true;
          }
          if (e.key === 'PageUp' && docs.length > 0) {
            e.preventDefault();
            moveSelection(selectedIdx - 12);
            return true;
          }
          if (e.key === 'Enter' && docs[selectedIdx]) {
            e.preventDefault();
            done(docs[selectedIdx]);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (vtable) vtable.destroy();
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const statusEl = modal.backdrop.querySelector('#sdocs-status');
      const emitBtn = modal.backdrop.querySelector('#btn-sdocs-emit');
      const emitSelected = async () => {
        const d = docs[selectedIdx];
        if (!canEmitSelected(d) || !emitBtn) return;
        emitBtn.disabled = true;
        statusEl.style.color = '#0284c7';
        statusEl.textContent = `Emitiendo factura ${d.ref} en FacturaScripts...`;
        try {
          const res = await this.odoo.emitFacturaScriptsInvoice(d.id);
          d.editable = false;
          d.idestado = res.idestado;
          d.state = res.stateName || 'Emitida';
          vtable.setData(docs, selectedIdx);
          updateEmitControls();
          statusEl.style.color = '#15803d';
          statusEl.textContent = `✔ Factura ${d.ref} marcada como ${d.state}. Pulsa Intro para imprimir el PDF oficial.`;
        } catch (err) {
          emitBtn.disabled = false;
          statusEl.style.color = '#dc2626';
          statusEl.textContent = `✘ Error al emitir ${d.ref}: ${err?.message || String(err)}`;
        }
      };

      const tbody = modal.backdrop.querySelector('#sdocs-tbody');
      const tableWrap = modal.backdrop.querySelector('.lookup-table-wrap');
      vtable = createVirtualTable({
        tableWrap,
        tbody,
        colCount: 6,
        rowHeight: 27,
        overscan: 8,
        buildRowHtml,
      });
      vtable.setData(docs, selectedIdx, 'Todavía no hay documentos guardados en esta sesión.');
      updateEmitControls();
      if (emitBtn) emitBtn.addEventListener('click', emitSelected);
      tbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        moveSelection(Number(tr.dataset.idx));
      });
      tbody.addEventListener('dblclick', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (tr) done(docs[Number(tr.dataset.idx)]);
      });
      const prnBtn = modal.backdrop.querySelector('#btn-sdocs-print');
      if (prnBtn) prnBtn.addEventListener('click', () => done(docs[selectedIdx]));
      modal.backdrop.querySelector('#btn-sdocs-close').addEventListener('click', () => done(null));
    });
  }

  // 12. APARCAR / RECUPERAR DOCUMENTOS (F11)
  openParkedModal(parkedList, canParkCurrent) {
    return new Promise((resolve) => {
      const items = [];
      if (canParkCurrent) {
        items.push({ action: 'park', label: '➕ Aparcar documento actual y abrir uno nuevo' });
      }
      parkedList.forEach((p, idx) => {
        items.push({
          action: 'recall',
          idx,
          label: `Recuperar: ${p.type.label} — ${p.customer?.name || 'Sin cliente'} (${p.lines.filter((l) => l.productId || l.code).length} líneas · ${formatMoney(p.savedTotal)} €)`,
        });
      });

      let selectedIdx = 0;
      let resolved = false;
      const done = (val) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(val);
      };

      const render = () => {
        ul.innerHTML =
          items.length === 0
            ? `<li class="doc-selector-item">No hay documentos aparcados y el documento actual está vacío.</li>`
            : items
                .map(
                  (it, i) => `
              <li class="doc-selector-item ${i === selectedIdx ? 'selected' : ''}" data-idx="${i}">
                <span>${escHtml(it.label)}</span>
              </li>`
                )
                .join('');
      };

      const modal = this.createModal({
        id: 'parked-modal',
        title: 'Aparcar / Recuperar Documentos (Ctrl+A)',
        size: 'md',
        bodyHtml: `<ul class="doc-selector-list" id="parked-ul"></ul>`,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Elegir</span>
            <span><kbd>Intro</kbd> Ejecutar</span>
            <span><kbd>Esc</kbd> Cancelar</span>
          </div>
          <button type="button" class="btn" id="btn-park-close">Cerrar (Esc)</button>
        `,
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown' && items.length > 0) {
            e.preventDefault();
            selectedIdx = (selectedIdx + 1) % items.length;
            render();
            return true;
          }
          if (e.key === 'ArrowUp' && items.length > 0) {
            e.preventDefault();
            selectedIdx = (selectedIdx - 1 + items.length) % items.length;
            render();
            return true;
          }
          if (e.key === 'Enter' && items[selectedIdx]) {
            e.preventDefault();
            done(items[selectedIdx]);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const ul = modal.backdrop.querySelector('#parked-ul');
      render();
      ul.addEventListener('click', (e) => {
        const li = e.target.closest('.doc-selector-item');
        if (li && items[Number(li.dataset.idx)]) done(items[Number(li.dataset.idx)]);
      });
      modal.backdrop.querySelector('#btn-park-close').addEventListener('click', () => done(null));
    });
  }

  // 13. CONFIGURACIÓN CONEXIÓN ERP: ODOO / FACTURASCRIPTS / DEMO (F12)
  openOdooConfigModal() {
    const cfg = { ...this.odoo.config };
    return new Promise((resolve) => {
      let resolved = false;
      const done = (val) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(val);
      };

      const modal = this.createModal({
        id: 'odoo-config',
        title: 'Conexión Backend ERP (Odoo / FacturaScripts) — F12',
        size: 'md',
        bodyHtml: `
          <div class="form-grid">
            <div class="form-field">
              <label>Backend ERP</label>
              <select id="cfg-mode">
                <option value="odoo" ${cfg.mode === 'odoo' ? 'selected' : ''}>Odoo Live (Servidor Odoo)</option>
                <option value="facturascripts" ${cfg.mode === 'facturascripts' ? 'selected' : ''}>FacturaScripts Live (API REST v3)</option>
                <option value="demo" ${cfg.mode !== 'odoo' && cfg.mode !== 'facturascripts' ? 'selected' : ''}>Modo Demo Local (Sin servidor)</option>
              </select>
            </div>
            <div class="form-field cfg-odoo-only">
              <label>Protocolo Odoo 19</label>
              <select id="cfg-protocol">
                <option value="jsonrpc" ${(cfg.protocol || 'jsonrpc') === 'jsonrpc' ? 'selected' : ''}>JSON-RPC (Usuario + Contraseña o API Key)</option>
                <option value="json2" ${cfg.protocol === 'json2' ? 'selected' : ''}>Odoo 19 JSON-2 (/json/2 · Solo API Key)</option>
              </select>
            </div>
            <div class="form-field full cfg-odoo-only">
              <label>URL de tu servidor Odoo</label>
              <div style="display:flex;gap:6px">
                <input type="text" id="cfg-url" style="flex:1" value="${escHtml(cfg.odooUrl || 'http://localhost:8069')}" placeholder="http://localhost:8069" />
                <button type="button" class="btn" id="btn-cfg-dbs">Detectar BDs</button>
              </div>
            </div>
            <div class="form-field cfg-odoo-only">
              <label>Base de Datos (db)</label>
              <input type="text" id="cfg-db" value="${escHtml(cfg.db || 'odoo-db')}" placeholder="odoo-db" />
            </div>
            <div class="form-field cfg-odoo-only">
              <label>Usuario (login / email)</label>
              <input type="text" id="cfg-user" value="${escHtml(cfg.username)}" placeholder="admin" />
            </div>
            <div class="form-field full cfg-odoo-only">
              <label>Contraseña o API Key de Odoo</label>
              <input type="password" id="cfg-apikey" value="${escHtml(cfg.apiKey)}" placeholder="Contraseña de Odoo (en JSON-RPC) o API Key (en JSON-2 / JSON-RPC)" />
            </div>

            <div class="form-field full cfg-fs-only">
              <label>URL de tu servidor FacturaScripts</label>
              <input type="text" id="cfg-fs-url" value="${escHtml(cfg.fsUrl || 'http://localhost:8000')}" placeholder="http://localhost:8000 (o https://tu-dominio.com/facturascripts)" />
            </div>
            <div class="form-field full cfg-fs-only">
              <label>Clave API / Token de FacturaScripts (cabecera Token)</label>
              <input type="password" id="cfg-fs-apikey" value="${escHtml(cfg.fsApiKey || '')}" placeholder="Clave API generada en Administrador → Panel de control → Claves API" />
            </div>
            <div class="form-field cfg-fs-only">
              <label>Cód. Almacén (opcional)</label>
              <input type="text" id="cfg-fs-almacen" value="${escHtml(cfg.fsCodAlmacen || '')}" placeholder="Auto (ej. ALG)" />
            </div>
            <div class="form-field cfg-fs-only">
              <label>Cód. Serie estándar / TPV (opcional)</label>
              <div style="display:flex;gap:6px">
                <input type="text" id="cfg-fs-serie" style="flex:1" value="${escHtml(cfg.fsCodSerie || '')}" placeholder="Auto (A)" title="Serie estándar" />
                <input type="text" id="cfg-fs-serie-fs" style="flex:1" value="${escHtml(cfg.fsCodSerieSimplified || '')}" placeholder="TPV (FS/A)" title="Serie Fra. Simplificada" />
              </div>
            </div>

            <div class="form-field">
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
                <input type="checkbox" id="cfg-proxy" ${cfg.useProxy !== false ? 'checked' : ''} />
                Usar proxy local (evita CORS)
              </label>
            </div>
            <div class="form-field">
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
                <input type="checkbox" id="cfg-hud" ${cfg.showKeystrokeHud !== false ? 'checked' : ''} />
                Mostrar indicador visual de teclas
              </label>
            </div>
            <div class="form-field full cfg-fs-only">
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
                <input type="checkbox" id="cfg-fs-auto-emit" ${cfg.fsAutoEmitInvoice !== false ? 'checked' : ''} />
                Emitir facturas automáticamente al guardar (estado «Emitida» en vez de «Boceto»)
              </label>
            </div>
            <div class="form-field full cfg-live-only" style="background:#fffbeb;border:1px solid #fcd34d;padding:7px 9px;border-radius:4px">
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;color:#92400e;font-weight:700">
                <input type="checkbox" id="cfg-simulation" ${cfg.simulationMode ? 'checked' : ''} />
                Modo Simulación (Solo Lectura — lee datos reales del ERP pero NO guarda facturas ni modifica stock)
              </label>
            </div>
            <div class="form-field full cfg-odoo-only" style="background:#f0f9ff;border:1px solid #bae6fd;padding:7px 9px;border-radius:4px;font-size:11.5px;color:#0f2d4d">
              <strong>Modo Sin VeriFactu (hasta 2028):</strong> Las facturas y facturas simplificadas se publican como <code>account.move</code> estándar en Odoo sin envío automático a la AEAT. Al probar la conexión comprobamos si algún módulo VeriFactu está instalado.
            </div>
            <div class="form-field full cfg-fs-only" style="background:#f0f9ff;border:1px solid #bae6fd;padding:7px 9px;border-radius:4px;font-size:11.5px;color:#0f2d4d">
              <strong>FacturaScripts API REST v3:</strong> Activa la API en <em>Administrador → Panel de control → Avanzado</em> y crea una Clave API con permisos sobre clientes, productos, variantes, stocks, tarifas, formas de pago y documentos de venta.
            </div>
          </div>
          <div id="cfg-ini-path" style="margin-top:8px;font-size:11px;color:#64748b">
            Archivo de configuración: <code>${escHtml(this.odoo.configIniPath || 'config.ini (carpeta del programa)')}</code>
          </div>
          <div id="cfg-status" style="margin-top:8px;font-size:12px;font-weight:700;line-height:1.45"></div>
        `,
        footerHtml: `
          <div class="modal-hints"><span><kbd>F10</kbd> Guardar y conectar</span><span><kbd>Esc</kbd> Cerrar</span></div>
          <div>
            <button type="button" class="btn" id="btn-cfg-test">Probar conexión</button>
            <button type="button" class="btn btn-primary" id="btn-cfg-save">Guardar y Conectar (F10)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'F10') {
            e.preventDefault();
            save();
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const modeSel = modal.backdrop.querySelector('#cfg-mode');
      const toggleModeFields = () => {
        const mode = modeSel.value;
        const showOdoo = mode === 'odoo';
        const showFs = mode === 'facturascripts';
        const showLive = showOdoo || showFs;
        modal.backdrop.querySelectorAll('.cfg-odoo-only').forEach((el) => {
          el.classList.toggle('hidden', !showOdoo);
        });
        modal.backdrop.querySelectorAll('.cfg-fs-only').forEach((el) => {
          el.classList.toggle('hidden', !showFs);
        });
        modal.backdrop.querySelectorAll('.cfg-live-only').forEach((el) => {
          el.classList.toggle('hidden', !showLive);
        });
      };
      modeSel.addEventListener('change', toggleModeFields);
      toggleModeFields();

      const readForm = () => ({
        mode: modeSel.value,
        protocol: modal.backdrop.querySelector('#cfg-protocol').value,
        odooUrl: modal.backdrop.querySelector('#cfg-url').value.trim(),
        db: modal.backdrop.querySelector('#cfg-db').value.trim(),
        username: modal.backdrop.querySelector('#cfg-user').value.trim(),
        apiKey: modal.backdrop.querySelector('#cfg-apikey').value,
        fsUrl: modal.backdrop.querySelector('#cfg-fs-url').value.trim(),
        fsApiKey: modal.backdrop.querySelector('#cfg-fs-apikey').value.trim(),
        fsCodAlmacen: modal.backdrop.querySelector('#cfg-fs-almacen').value.trim(),
        fsCodSerie: modal.backdrop.querySelector('#cfg-fs-serie').value.trim(),
        fsCodSerieSimplified: modal.backdrop.querySelector('#cfg-fs-serie-fs').value.trim(),
        fsAutoEmitInvoice: modal.backdrop.querySelector('#cfg-fs-auto-emit').checked,
        simulationMode: modal.backdrop.querySelector('#cfg-simulation').checked,
        useProxy: modal.backdrop.querySelector('#cfg-proxy').checked,
        showKeystrokeHud: modal.backdrop.querySelector('#cfg-hud').checked,
      });

      const statusEl = modal.backdrop.querySelector('#cfg-status');

      modal.backdrop.querySelector('#btn-cfg-dbs').addEventListener('click', async () => {
        const url = modal.backdrop.querySelector('#cfg-url').value.trim();
        statusEl.style.color = '#0284c7';
        statusEl.textContent = `Consultando bases de datos en ${url}...`;
        try {
          const dbs = await this.odoo.listDatabases(url);
          if (dbs.length > 0) {
            modal.backdrop.querySelector('#cfg-db').value = dbs[0];
            statusEl.style.color = '#15803d';
            statusEl.textContent = `✔ Bases de datos detectadas: ${dbs.join(', ')}`;
          } else {
            statusEl.style.color = '#b45309';
            statusEl.textContent = 'No se listaron bases de datos (list_db podría estar desactivado).';
          }
        } catch (err) {
          statusEl.style.color = '#dc2626';
          statusEl.textContent = `✘ No se pudo consultar ${url}: ${err?.message || String(err)}`;
        }
      });

      const testConn = async () => {
        const next = readForm();
        this.odoo.saveConfig(next);
        statusEl.style.color = '#0284c7';
        if (next.mode === 'facturascripts') {
          statusEl.textContent = `Probando conexión con FacturaScripts en ${next.fsUrl}...`;
        } else if (next.mode === 'odoo') {
          statusEl.textContent = `Probando conexión con ${next.odooUrl} (${next.db})...`;
        } else {
          statusEl.textContent = 'Comprobando Modo Demo local...';
        }
        try {
          const res = await this.odoo.authenticate();
          statusEl.style.color = '#15803d';
          const simSuffix = next.simulationMode ? ' · 🧪 MODO SIMULACIÓN ACTIVO (sin escritura en ERP)' : '';
          if (next.mode === 'facturascripts') {
            statusEl.textContent = `✔ Conectado a ${res.version} · Empresa: ${this.odoo.companyInfo.name} · Almacén: ${this.odoo.fs.resolvedAlmacen || 'Auto'} · Serie: ${this.odoo.fs.resolvedSerie} · Tarifas: ${this.odoo.cachedPricelists.length} · Formas pago: ${this.odoo.getPaymentMethods().length}.${simSuffix}`;
          } else if (next.mode === 'odoo') {
            const vfMsg = res.verifactu?.installed
              ? ` ⚠️ Aviso: módulo(s) VeriFactu instalados (${res.verifactu.modules.join(', ')}) — revisa Contabilidad → Ajustes para mantenerlo desactivado hasta 2028.`
              : ' ✔ VeriFactu: no instalado (facturación estándar sin AEAT).';
            statusEl.textContent = `✔ Conectado a ${res.version} · Empresa: ${this.odoo.companyInfo.name} · Tarifas: ${this.odoo.cachedPricelists.length} · Métodos pago: ${this.odoo.getPaymentMethods().length}.${vfMsg}${simSuffix}`;
          } else {
            statusEl.textContent = '✔ Modo Demo local operativo (sin servidor externo).';
          }
        } catch (err) {
          statusEl.style.color = '#dc2626';
          statusEl.textContent = `✘ Error: ${err?.message || String(err)}`;
        }
      };

      const save = async () => {
        const next = readForm();
        this.odoo.saveConfig(next, { persistIni: false });
        try {
          await this.odoo.saveConfigToIni(next);
        } catch (err) {
          statusEl.style.color = '#b45309';
          statusEl.textContent = `Aviso: no se pudo escribir config.ini (${err?.message || String(err)}).`;
        }
        done(next);
      };

      modal.backdrop.querySelector('#btn-cfg-test').addEventListener('click', testConn);
      modal.backdrop.querySelector('#btn-cfg-save').addEventListener('click', save);
      if (modeSel.value === 'facturascripts') {
        modal.backdrop.querySelector('#cfg-fs-url').focus();
      } else {
        modal.backdrop.querySelector('#cfg-user').focus();
      }
    });
  }

  // 14. AYUDA / MAPA DE ATAJOS (F1)
  openHelpModal() {
    this.createModal({
      id: 'help-modal',
      title: 'Mapa de Atajos de Teclado (100% Sin Ratón) — F1',
      size: 'md',
      bodyHtml: `
        <table class="mini-table" style="font-size:13px">
          <tbody>
            <tr><td><kbd>Ctrl+N</kbd></td><td>Cambiar tipo de documento (Factura, Fra. S., Albarán, Pedido, Proforma, Presupuesto)</td></tr>
            <tr><td><kbd>F4</kbd> (en Cliente)</td><td>Abrir <strong>Consulta de Clientes</strong> con ficha resumen y estado del cliente</td></tr>
            <tr><td><kbd>F4</kbd> (en Código)</td><td>Abrir <strong>Consulta de Artículos</strong> (costes, stock, tarifas)</td></tr>
            <tr><td><kbd>F4</kbd> (dentro de Artículos)</td><td>Abrir <strong>Búsqueda Avanzada</strong> por código, descripción, familia, proveedor y stock</td></tr>
            <tr><td><kbd>Ctrl+H</kbd> / <kbd>F6</kbd> (en Artículos)</td><td>Ver <strong>Histórico de Ventas</strong> / <strong>Histórico de Compras</strong> del artículo</td></tr>
            <tr><td><kbd>Intro ↵</kbd></td><td>Avanza campo por campo: Cliente → Serie → Fecha → Código → (Coste) → Cantidad → Precio → Dto → Nueva línea</td></tr>
            <tr><td><kbd>Ctrl+F5</kbd></td><td>Activa <strong>Coste en Tiempo Real</strong> para un artículo (se desactiva automáticamente para el siguiente)</td></tr>
            <tr><td><kbd>Ctrl+H</kbd></td><td><strong>Histórico de ventas del artículo para el cliente actual</strong> (pulsa Intro para aplicar ese precio)</td></tr>
            <tr><td><kbd>Ctrl+V</kbd> (en Históricos)</td><td>Visualizar el <strong>documento completo</strong> seleccionado (cabecera, líneas y totales)</td></tr>
            <tr><td><kbd>Ctrl+T</kbd></td><td><strong>Cambiar tarifa activa en cualquier momento</strong> (por defecto usa la asignada al cliente)</td></tr>
            <tr><td><kbd>Ctrl+I</kbd></td><td><strong>Copiar líneas de documentos existentes</strong> (filtro por ejercicio, tipo, serie, número, fecha y cliente)</td></tr>
            <tr><td><kbd>F10</kbd></td><td><strong>Cerrar / Cobrar documento</strong> (TPV: Método de cobro · Comercial: Datos doc → Entrega a cuenta → Imprimir)</td></tr>
            <tr><td><kbd>Ctrl+A</kbd></td><td><strong>Aparcar / Recuperar</strong> documento en curso</td></tr>
            <tr><td><kbd>Ctrl+F11</kbd></td><td><strong>Cambiar tipo del documento abierto</strong> conservando líneas y cliente (ej. Albarán → Fra. Simplificada)</td></tr>
            <tr><td><kbd>F2</kbd></td><td>Buscar y reimprimir documentos recientes</td></tr>
            <tr><td><kbd>F3</kbd> / <kbd>F7</kbd> / <kbd>F8</kbd></td><td>Ir a Cliente / Descuento global rápido / Observaciones rápidas</td></tr>
            <tr><td><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd></td><td>Moverse por las líneas y columnas editables de la venta</td></tr>
            <tr><td><kbd>Supr</kbd></td><td>Eliminar la línea actual</td></tr>
            <tr><td><kbd>F12</kbd></td><td>Configurar conexión con <strong>Odoo (JSON-RPC / JSON-2)</strong>, <strong>FacturaScripts (API v3)</strong> o volver a Modo Demo</td></tr>
            <tr><td><kbd>Esc</kbd></td><td>Cerrar modal actual o cancelar paso</td></tr>
          </tbody>
        </table>
      `,
      footerHtml: `
        <div class="modal-hints"><span><kbd>Esc</kbd> o <kbd>Intro</kbd> Cerrar</span></div>
        <button type="button" class="btn btn-primary" id="btn-help-close">Entendido (Esc)</button>
      `,
      onKeyDown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          return false;
        }
        return false;
      },
    });
    const btn = document.querySelector('#btn-help-close');
    if (btn) btn.addEventListener('click', () => this.keyboard.topModal()?.onClose());
  }

  // PROMPT RÁPIDO (para F7 Descuento Global o F8 Observaciones)
  openQuickInputModal({ title, label, value = '', multiline = false }) {
    return new Promise((resolve) => {
      let resolved = false;
      const done = (val) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(val);
      };

      const modal = this.createModal({
        id: 'quick-input',
        title,
        size: 'sm',
        bodyHtml: `
          <div class="form-field">
            <label>${escHtml(label)}</label>
            ${
              multiline
                ? `<textarea id="qi-inp" rows="4">${escHtml(value)}</textarea>`
                : `<input type="text" id="qi-inp" value="${escHtml(value)}" autocomplete="off" />`
            }
          </div>
        `,
        footerHtml: `
          <div class="modal-hints"><span><kbd>${multiline ? 'F10' : 'Intro'}</kbd> Aceptar</span><span><kbd>Esc</kbd> Cancelar</span></div>
          <button type="button" class="btn btn-primary" id="btn-qi-ok">Aceptar</button>
        `,
        onKeyDown: (e) => {
          if ((e.key === 'Enter' && !multiline) || e.key === 'F10') {
            e.preventDefault();
            done(inp.value);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });
      const inp = modal.backdrop.querySelector('#qi-inp');
      modal.backdrop.querySelector('#btn-qi-ok').addEventListener('click', () => done(inp.value));
      inp.focus();
      inp.select?.();
    });
  }

  _openQuickPickModal({ title, items }) {
    return new Promise((resolve) => {
      let selectedIdx = 0;
      let resolved = false;
      const done = (val) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(val);
      };

      const render = () => {
        ul.innerHTML = items
          .map(
            (it, i) => `
            <li class="doc-selector-item ${i === selectedIdx ? 'selected' : ''}" data-idx="${i}">
              <span>${escHtml(it.label)}</span>
              ${it.sub ? `<span class="doc-sel-sub">${escHtml(it.sub)}</span>` : ''}
            </li>`
          )
          .join('');
      };

      const modal = this.createModal({
        id: 'quick-pick-modal',
        title,
        size: 'sm',
        bodyHtml: `<ul class="doc-selector-list" id="qp-ul"></ul>`,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Elegir</span>
            <span><kbd>Intro</kbd> Seleccionar</span>
            <span><kbd>Esc</kbd> Cerrar</span>
          </div>
          <button type="button" class="btn" id="btn-qp-cancel">Cancelar</button>
        `,
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown' && items.length > 0) {
            e.preventDefault();
            selectedIdx = (selectedIdx + 1) % items.length;
            render();
            return true;
          }
          if (e.key === 'ArrowUp' && items.length > 0) {
            e.preventDefault();
            selectedIdx = (selectedIdx - 1 + items.length) % items.length;
            render();
            return true;
          }
          if (e.key === 'Enter' && items[selectedIdx]) {
            e.preventDefault();
            e.stopPropagation();
            const chosen = items[selectedIdx];
            setTimeout(() => done(chosen), 0);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const ul = modal.backdrop.querySelector('#qp-ul');
      render();
      ul.addEventListener('click', (e) => {
        const li = e.target.closest('.doc-selector-item');
        if (li && items[Number(li.dataset.idx)]) done(items[Number(li.dataset.idx)]);
      });
      modal.backdrop.querySelector('#btn-qp-cancel').addEventListener('click', () => done(null));
    });
  }

  // 15. FILTRO DE BÚSQUEDA PARA COPIAR LÍNEAS DE DOCUMENTOS EXISTENTES (Ctrl+I)
  openCopyLinesFilterModal(initialFilters = {}) {
    const defaultYear = String(this.odoo.companyInfo?.fiscalYear || new Date().getFullYear());
    const init = {
      yearFrom: initialFilters.yearFrom !== undefined ? initialFilters.yearFrom : defaultYear,
      yearTo: initialFilters.yearTo !== undefined ? initialFilters.yearTo : defaultYear,
      docTypes:
        Array.isArray(initialFilters.docTypes) && initialFilters.docTypes.length > 0
          ? initialFilters.docTypes
          : ['delivery_unbilled'],
      serie: initialFilters.serie || '',
      number: initialFilters.number || '',
      date: initialFilters.date || '',
      customerCode: initialFilters.customerCode || '',
      customerName: initialFilters.customerName || '',
      customerId: initialFilters.customerId ?? null,
    };

    const docTypeOptions = [
      { id: 'delivery_unbilled', label: 'Albarán no facturado', spaced: false },
      { id: 'delivery_billed', label: 'Albarán facturado', spaced: false },
      { id: 'invoice', label: 'Factura', spaced: false },
      { id: 'order', label: 'Pedido', spaced: false },
      { id: 'proforma', label: 'Proforma', spaced: false },
      { id: 'quotation', label: 'Presupuesto', spaced: false },
      { id: 'simplified', label: 'Factura simplificada', spaced: true },
    ];

    return new Promise((resolve) => {
      let resolved = false;
      let selectedCustomerId = init.customerId;
      let selectedCustomerName = init.customerName;

      const done = (val) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(val);
      };

      const yearLabelText = (y) => {
        const clean = String(y || '').trim();
        if (!clean) return 'Todos los ejercicios';
        if (/^\d{2}$/.test(clean)) return `Ejercicio 20${clean}`;
        return `Ejercicio ${clean}`;
      };

      const modal = this.createModal({
        id: 'copy-lines-filter',
        title: 'Filtro',
        size: 'md',
        bodyHtml: `
          <div class="copy-filter-banner">Condiciones búsqueda Documento de Venta</div>

          <div class="copy-filter-years">
            <div class="copy-year-row">
              <label for="cf-year-from">Desde Ejercicio:</label>
              <span class="copy-lookup-box year">
                <input type="text" id="cf-year-from" value="${escHtml(init.yearFrom)}" autocomplete="off" />
                <button type="button" class="copy-lookup-btn" id="btn-cf-year-from" tabindex="-1" title="Elegir ejercicio (F4)">🔍</button>
              </span>
              <span class="copy-year-desc" id="lbl-cf-year-from">${escHtml(yearLabelText(init.yearFrom))}</span>
            </div>
            <div class="copy-year-row">
              <label for="cf-year-to">Hasta Ejercicio:</label>
              <span class="copy-lookup-box year">
                <input type="text" id="cf-year-to" value="${escHtml(init.yearTo)}" autocomplete="off" />
                <button type="button" class="copy-lookup-btn" id="btn-cf-year-to" tabindex="-1" title="Elegir ejercicio (F4)">🔍</button>
              </span>
              <span class="copy-year-desc" id="lbl-cf-year-to">${escHtml(yearLabelText(init.yearTo))}</span>
            </div>
          </div>

          <div class="copy-filter-columns">
            <fieldset class="copy-filter-fieldset">
              <legend>TIPO DE DOCUMENTO</legend>
              <div class="copy-filter-checks">
                ${docTypeOptions
                  .map(
                    (opt) => `
                  <label class="copy-check-item ${opt.spaced ? 'spaced-top' : ''}">
                    <input type="checkbox" class="cf-type-chk" value="${opt.id}" ${init.docTypes.includes(opt.id) ? 'checked' : ''} />
                    <span>${escHtml(opt.label)}</span>
                  </label>`
                  )
                  .join('')}
              </div>
            </fieldset>

            <fieldset class="copy-filter-fieldset">
              <legend>CONDICIONES</legend>
              <div class="copy-filter-conds">
                <div class="copy-cond-row">
                  <label for="cf-serie">Serie:</label>
                  <span class="copy-lookup-box cond">
                    <input type="text" id="cf-serie" value="${escHtml(init.serie)}" autocomplete="off" />
                    <button type="button" class="copy-lookup-btn" id="btn-cf-serie" tabindex="-1" title="Elegir serie (F4)">🔍</button>
                  </span>
                </div>
                <div class="copy-cond-row">
                  <label for="cf-number">Número:</label>
                  <input type="text" id="cf-number" class="copy-plain-input" value="${escHtml(init.number)}" autocomplete="off" />
                </div>
                <div class="copy-cond-row">
                  <label for="cf-date">Fecha:</label>
                  <input type="date" id="cf-date" class="copy-date-input" value="${escHtml(init.date)}" />
                </div>
                <div>
                  <div class="copy-cond-row">
                    <label for="cf-customer">Cliente:</label>
                    <span class="copy-lookup-box cond">
                      <input type="text" id="cf-customer" value="${escHtml(init.customerCode)}" placeholder="Todos o código" autocomplete="off" />
                      <button type="button" class="copy-lookup-btn" id="btn-cf-customer" tabindex="-1" title="Consultar clientes (F4)">🔍</button>
                    </span>
                  </div>
                  <div class="copy-cust-label" id="lbl-cf-customer">${escHtml(selectedCustomerName || '')}</div>
                </div>
              </div>
            </fieldset>
          </div>

          <div class="copy-filter-error" id="cf-error"></div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>F4</kbd> Buscar en campo</span>
            <span><kbd>F10</kbd> Aceptar</span>
            <span><kbd>Esc</kbd> Cancelar</span>
          </div>
          <div class="copy-filter-actions">
            <button type="button" class="btn-classic" id="btn-copy-filter-ok">
              <span class="ico-ok">✔</span>
              <span>ACEPTAR</span>
            </button>
            <button type="button" class="btn-classic" id="btn-copy-filter-cancel">
              <span class="ico-cancel">✖</span>
              <span>CANCELAR</span>
            </button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'F10') {
            e.preventDefault();
            submit();
            return true;
          }
          if (e.key === 'F4') {
            e.preventDefault();
            const active = document.activeElement;
            if (active === yearFromInp) {
              pickYear(yearFromInp, yearFromLbl);
            } else if (active === yearToInp) {
              pickYear(yearToInp, yearToLbl);
            } else if (active === serieInp) {
              pickSerie();
            } else {
              pickCustomer();
            }
            return true;
          }
          if (e.key === 'Enter') {
            const active = document.activeElement;
            const order = [yearFromInp, yearToInp, serieInp, numberInp, dateInp, custInp, okBtn];
            const pos = order.indexOf(active);
            if (pos >= 0 && pos < order.length - 1) {
              e.preventDefault();
              order[pos + 1].focus();
              order[pos + 1].select?.();
              return true;
            }
            if (active === okBtn) {
              e.preventDefault();
              submit();
              return true;
            }
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const yearFromInp = modal.backdrop.querySelector('#cf-year-from');
      const yearToInp = modal.backdrop.querySelector('#cf-year-to');
      const yearFromLbl = modal.backdrop.querySelector('#lbl-cf-year-from');
      const yearToLbl = modal.backdrop.querySelector('#lbl-cf-year-to');
      const serieInp = modal.backdrop.querySelector('#cf-serie');
      const numberInp = modal.backdrop.querySelector('#cf-number');
      const dateInp = modal.backdrop.querySelector('#cf-date');
      const custInp = modal.backdrop.querySelector('#cf-customer');
      const custLbl = modal.backdrop.querySelector('#lbl-cf-customer');
      const errEl = modal.backdrop.querySelector('#cf-error');
      const okBtn = modal.backdrop.querySelector('#btn-copy-filter-ok');

      yearFromInp.addEventListener('input', () => {
        yearFromLbl.textContent = yearLabelText(yearFromInp.value);
      });
      yearToInp.addEventListener('input', () => {
        yearToLbl.textContent = yearLabelText(yearToInp.value);
      });
      custInp.addEventListener('input', () => {
        selectedCustomerId = null;
        selectedCustomerName = '';
        custLbl.textContent = '';
      });

      const pickYear = async (targetInp, targetLbl) => {
        const curNum = Number(defaultYear) || new Date().getFullYear();
        const picked = await this._openQuickPickModal({
          title: 'Seleccionar Ejercicio',
          items: [
            { value: String(curNum), label: String(curNum), sub: `Ejercicio ${curNum}` },
            { value: String(curNum - 1), label: String(curNum - 1), sub: `Ejercicio ${curNum - 1}` },
            { value: String(curNum - 2), label: String(curNum - 2), sub: `Ejercicio ${curNum - 2}` },
            { value: '', label: '(Todos)', sub: 'Sin filtrar por ejercicio' },
          ],
        });
        if (picked) {
          targetInp.value = picked.value;
          targetLbl.textContent = yearLabelText(picked.value);
        }
        targetInp.focus();
        targetInp.select();
      };

      const pickSerie = async () => {
        const seriesSet = new Set(DOC_TYPES.map((d) => d.serie));
        if (this.odoo.isFacturaScripts()) {
          if (this.odoo.fs?.resolvedSerie) seriesSet.add(this.odoo.fs.resolvedSerie);
          if (this.odoo.fs?.resolvedSerieSimplified) seriesSet.add(this.odoo.fs.resolvedSerieSimplified);
        }
        const items = [
          { value: '', label: '(Todas las series)', sub: 'Sin filtro de serie' },
          ...[...seriesSet].map((s) => ({ value: s, label: s, sub: '' })),
        ];
        const picked = await this._openQuickPickModal({ title: 'Seleccionar Serie', items });
        if (picked) {
          serieInp.value = picked.value;
        }
        serieInp.focus();
        serieInp.select();
      };

      const pickCustomer = async () => {
        const chosen = await this.openCustomerLookup(custInp.value.trim());
        if (chosen) {
          selectedCustomerId = chosen.id;
          selectedCustomerName = chosen.name;
          custInp.value = chosen.code || '';
          custLbl.textContent = chosen.name || '';
        }
        custInp.focus();
        custInp.select();
      };

      modal.backdrop.querySelector('#btn-cf-year-from').addEventListener('click', () => pickYear(yearFromInp, yearFromLbl));
      modal.backdrop.querySelector('#btn-cf-year-to').addEventListener('click', () => pickYear(yearToInp, yearToLbl));
      modal.backdrop.querySelector('#btn-cf-serie').addEventListener('click', pickSerie);
      modal.backdrop.querySelector('#btn-cf-customer').addEventListener('click', pickCustomer);

      const submit = () => {
        const docTypes = [...modal.backdrop.querySelectorAll('.cf-type-chk:checked')].map((c) => c.value);
        if (docTypes.length === 0) {
          errEl.textContent = 'Marca al menos un tipo de documento para realizar la búsqueda.';
          return;
        }
        errEl.textContent = '';
        done({
          yearFrom: yearFromInp.value.trim(),
          yearTo: yearToInp.value.trim(),
          docTypes,
          serie: serieInp.value.trim(),
          number: numberInp.value.trim(),
          date: dateInp.value.trim(),
          customerCode: custInp.value.trim(),
          customerId: selectedCustomerId,
          customerName: selectedCustomerName,
        });
      };

      okBtn.addEventListener('click', submit);
      modal.backdrop.querySelector('#btn-copy-filter-cancel').addEventListener('click', () => done(null));

      yearFromInp.focus();
      yearFromInp.select();
    });
  }

  // 16. RESULTADOS DE BÚSQUEDA Y SELECCIÓN DE LÍNEAS A COPIAR (Ctrl+I)
  openCopyLinesResultsModal(docs) {
    return new Promise((resolve) => {
      let selectedDocIdx = 0;
      let currentLines = [];
      let checkedSet = new Set();
      let linesReqId = 0;
      let resolved = false;
      let vtable = null;

      const done = (val) => {
        if (resolved) return;
        resolved = true;
        if (vtable) vtable.destroy();
        modal.close();
        resolve(val);
      };

      const buildDocRowHtml = (d, i, selIdx) => `
        <tr class="${i === selIdx ? 'selected' : ''}" data-idx="${i}">
          <td><strong>${escHtml(d.ref)}</strong></td>
          <td>${escHtml(d.typeLabel)}</td>
          <td>${escHtml(d.date || '—')}</td>
          <td title="${escHtml(d.customer?.name || '—')}">${escHtml(d.customer?.name || '—')}</td>
          <td>${escHtml(d.state || '—')}</td>
          <td class="num"><strong>${formatMoney(d.totals?.grandTotal || 0)} €</strong></td>
        </tr>`;

      const modal = this.createModal({
        id: 'copy-lines-results',
        title: `Documentos de Venta (${docs.length}) — Seleccionar líneas a copiar`,
        size: 'xl',
        bodyHtml: `
          <div class="lookup-table-wrap" style="height:185px">
            <table class="lookup-table virtual">
              <thead>
                <tr>
                  <th style="width:130px">NÚMERO</th>
                  <th style="width:155px">TIPO</th>
                  <th style="width:92px">FECHA</th>
                  <th>CLIENTE</th>
                  <th style="width:130px">ESTADO</th>
                  <th class="num" style="width:100px">TOTAL €</th>
                </tr>
              </thead>
              <tbody id="cl-docs-tbody"></tbody>
            </table>
          </div>

          <div class="copy-results-lines-head">
            <div id="cl-doc-caption"><strong>Selecciona un documento para ver sus líneas</strong></div>
            <div class="copy-results-lines-actions">
              <label style="display:flex;align-items:center;gap:5px;cursor:pointer;font-weight:600">
                <input type="checkbox" id="cl-keep-prices" checked />
                Mantener precios y descuentos origen
              </label>
              <button type="button" class="btn" id="btn-cl-all" style="padding:3px 8px;font-size:11.5px">Todas</button>
              <button type="button" class="btn" id="btn-cl-none" style="padding:3px 8px;font-size:11.5px">Ninguna</button>
            </div>
          </div>

          <div class="lookup-table-wrap" style="height:185px">
            <table class="lookup-table">
              <thead>
                <tr>
                  <th style="width:36px;text-align:center">SEL</th>
                  <th style="width:110px">CÓDIGO</th>
                  <th>DESCRIPCIÓN</th>
                  <th class="num" style="width:76px">CANT.</th>
                  <th class="num" style="width:90px">PRECIO €</th>
                  <th class="num" style="width:65px">DTO.%</th>
                  <th class="num" style="width:95px">IMPORTE €</th>
                </tr>
              </thead>
              <tbody id="cl-lines-tbody"></tbody>
            </table>
          </div>
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Documento</span>
            <span><kbd>F4</kbd> Volver al filtro</span>
            <span><kbd>Intro</kbd> / <kbd>F10</kbd> Copiar líneas</span>
            <span><kbd>Esc</kbd> Cancelar</span>
          </div>
          <div>
            <button type="button" class="btn" id="btn-cl-back">◀ Volver al filtro (F4)</button>
            <button type="button" class="btn" id="btn-cl-cancel">Cancelar (Esc)</button>
            <button type="button" class="btn btn-primary" id="btn-cl-copy">Copiar líneas (Intro)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'F4') {
            e.preventDefault();
            done({ action: 'back' });
            return true;
          }
          if (e.key === 'ArrowDown' && docs.length > 0) {
            e.preventDefault();
            moveDocSelection(selectedDocIdx + 1);
            return true;
          }
          if (e.key === 'ArrowUp' && docs.length > 0) {
            e.preventDefault();
            moveDocSelection(selectedDocIdx - 1);
            return true;
          }
          if (e.key === 'PageDown' && docs.length > 0) {
            e.preventDefault();
            moveDocSelection(selectedDocIdx + 6);
            return true;
          }
          if (e.key === 'PageUp' && docs.length > 0) {
            e.preventDefault();
            moveDocSelection(selectedDocIdx - 6);
            return true;
          }
          if ((e.key === 'Enter' || e.key === 'F10') && docs.length > 0) {
            e.preventDefault();
            submitCopy();
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (vtable) vtable.destroy();
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const docsTbody = modal.backdrop.querySelector('#cl-docs-tbody');
      const docsWrap = modal.backdrop.querySelector('.lookup-table-wrap');
      const linesTbody = modal.backdrop.querySelector('#cl-lines-tbody');
      const captionEl = modal.backdrop.querySelector('#cl-doc-caption');
      const keepPricesChk = modal.backdrop.querySelector('#cl-keep-prices');
      const copyBtn = modal.backdrop.querySelector('#btn-cl-copy');

      vtable = createVirtualTable({
        tableWrap: docsWrap,
        tbody: docsTbody,
        colCount: 6,
        rowHeight: 27,
        overscan: 6,
        buildRowHtml: buildDocRowHtml,
      });
      vtable.setData(
        docs,
        selectedDocIdx,
        'No se encontraron documentos con esas condiciones. Pulsa F4 para modificar el filtro.'
      );

      const renderLinesTable = () => {
        if (currentLines.length === 0) {
          linesTbody.innerHTML =
            '<tr><td colspan="7" style="text-align:center;padding:18px;color:#64748b">Este documento no tiene líneas de artículos.</td></tr>';
          return;
        }
        linesTbody.innerHTML = currentLines
          .map(
            (l, i) => `
            <tr data-line-idx="${i}">
              <td style="text-align:center">
                <input type="checkbox" class="cl-line-chk" data-line-idx="${i}" ${checkedSet.has(i) ? 'checked' : ''} />
              </td>
              <td><strong>${escHtml(l.code)}</strong></td>
              <td title="${escHtml(l.description)}">${escHtml(l.description)}</td>
              <td class="num">${formatMoney(l.qty)}</td>
              <td class="num">${formatMoney(l.price)}</td>
              <td class="num">${formatMoney(l.discount)}%</td>
              <td class="num"><strong>${formatMoney(l.subtotal)}</strong></td>
            </tr>`
          )
          .join('');
      };

      const loadSelectedDocLines = async () => {
        const docItem = docs[selectedDocIdx];
        if (!docItem) {
          currentLines = [];
          checkedSet.clear();
          captionEl.innerHTML = '<strong>Sin documentos seleccionados</strong>';
          linesTbody.innerHTML =
            '<tr><td colspan="7" style="text-align:center;padding:18px;color:#64748b">Sin líneas para mostrar.</td></tr>';
          copyBtn.disabled = true;
          return;
        }

        const reqId = ++linesReqId;
        captionEl.innerHTML = `Líneas de <strong>${escHtml(docItem.ref)}</strong> (${escHtml(docItem.typeLabel)}) — ${escHtml(docItem.customer?.name || '')}`;
        linesTbody.innerHTML =
          '<tr><td colspan="7" style="text-align:center;padding:18px;color:#64748b">Cargando líneas...</td></tr>';

        try {
          const loaded = await this.odoo.getDocumentLinesForCopy(docItem);
          if (resolved || reqId !== linesReqId) return;
          currentLines = Array.isArray(loaded) ? loaded : [];
          checkedSet = new Set(currentLines.map((_, idx) => idx));
          copyBtn.disabled = currentLines.length === 0;
          renderLinesTable();
        } catch (err) {
          if (resolved || reqId !== linesReqId) return;
          currentLines = [];
          checkedSet.clear();
          copyBtn.disabled = true;
          linesTbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:18px;color:#dc2626">Error cargando líneas: ${escHtml(err?.message || String(err))}</td></tr>`;
        }
      };

      const moveDocSelection = (nextIdx) => {
        if (docs.length === 0) return;
        const clamped = Math.max(0, Math.min(docs.length - 1, nextIdx));
        if (clamped === selectedDocIdx) return;
        const prevIdx = selectedDocIdx;
        selectedDocIdx = clamped;
        vtable.setSelected(prevIdx, selectedDocIdx);
        loadSelectedDocLines();
      };

      const submitCopy = () => {
        const docItem = docs[selectedDocIdx];
        const pickedLines = currentLines.filter((_, idx) => checkedSet.has(idx));
        if (!docItem || pickedLines.length === 0) return;
        done({
          action: 'copy',
          doc: docItem,
          lines: pickedLines,
          keepOriginPrices: keepPricesChk.checked,
        });
      };

      docsTbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        moveDocSelection(Number(tr.dataset.idx));
      });

      docsTbody.addEventListener('dblclick', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        const idx = Number(tr.dataset.idx);
        if (idx !== selectedDocIdx) {
          moveDocSelection(idx);
        } else {
          submitCopy();
        }
      });

      linesTbody.addEventListener('click', (e) => {
        const chk = e.target.closest('.cl-line-chk');
        if (chk) {
          const idx = Number(chk.dataset.lineIdx);
          if (chk.checked) checkedSet.add(idx);
          else checkedSet.delete(idx);
          return;
        }
        const tr = e.target.closest('tr[data-line-idx]');
        if (!tr) return;
        const idx = Number(tr.dataset.lineIdx);
        const box = tr.querySelector('.cl-line-chk');
        if (checkedSet.has(idx)) {
          checkedSet.delete(idx);
          if (box) box.checked = false;
        } else {
          checkedSet.add(idx);
          if (box) box.checked = true;
        }
      });

      modal.backdrop.querySelector('#btn-cl-all').addEventListener('click', () => {
        checkedSet = new Set(currentLines.map((_, i) => i));
        renderLinesTable();
      });
      modal.backdrop.querySelector('#btn-cl-none').addEventListener('click', () => {
        checkedSet.clear();
        renderLinesTable();
      });
      modal.backdrop.querySelector('#btn-cl-back').addEventListener('click', () => done({ action: 'back' }));
      modal.backdrop.querySelector('#btn-cl-cancel').addEventListener('click', () => done(null));
      copyBtn.addEventListener('click', submitCopy);

      loadSelectedDocLines();
    });
  }

  // 17. SELECTOR DE TARIFA ACTIVA DEL DOCUMENTO (Ctrl+T)
  openTariffSelector(tariffs, { currentId = null, customerDefaultId = null, hasLines = false } = {}) {
    return new Promise((resolve) => {
      let selectedIdx = Math.max(
        0,
        tariffs.findIndex((t) => String(t.id) === String(currentId))
      );
      let resolved = false;

      const done = (val) => {
        if (resolved) return;
        resolved = true;
        modal.close();
        resolve(val);
      };

      const renderList = () => {
        ul.innerHTML = tariffs
          .map((t, i) => {
            const tags = [];
            if (currentId != null && String(t.id) === String(currentId)) tags.push('Activa');
            if (customerDefaultId != null && String(t.id) === String(customerDefaultId)) tags.push('Cliente');
            return `
            <li class="doc-selector-item ${i === selectedIdx ? 'selected' : ''}" data-idx="${i}">
              <span>${i < 9 ? `${i + 1}. ` : ''}${escHtml(t.name)}</span>
              <span class="doc-sel-sub">${escHtml(tags.join(' · '))}</span>
            </li>`;
          })
          .join('');
      };

      const confirmIdx = (idx) => {
        const chosen = tariffs[idx];
        if (!chosen) return;
        const recalcChk = modal.backdrop.querySelector('#tariff-recalc-chk');
        done({
          tariff: chosen,
          recalcLines: recalcChk ? recalcChk.checked : false,
        });
      };

      const modal = this.createModal({
        id: 'tariff-selector',
        title: 'Cambiar Tarifa Activa — Ctrl+T',
        size: 'md',
        bodyHtml: `
          <ul class="doc-selector-list" id="tariff-sel-ul"></ul>
          ${
            hasLines
              ? `<label style="display:flex;align-items:center;gap:7px;margin-top:10px;font-size:12.5px;font-weight:600;cursor:pointer">
                  <input type="checkbox" id="tariff-recalc-chk" checked />
                  Recalcular precios de las líneas ya añadidas en este documento
                </label>`
              : ''
          }
        `,
        footerHtml: `
          <div class="modal-hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> Elegir</span>
            ${tariffs.length > 0 ? `<span><kbd>1</kbd>-<kbd>${Math.min(9, tariffs.length)}</kbd> Acceso directo</span>` : ''}
            <span><kbd>Intro</kbd> Aplicar</span>
            <span><kbd>Esc</kbd> Cancelar</span>
          </div>
          <div>
            <button type="button" class="btn" id="btn-tariff-cancel">Cancelar (Esc)</button>
            <button type="button" class="btn btn-primary" id="btn-tariff-ok">Aplicar (Intro)</button>
          </div>
        `,
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown' && tariffs.length > 0) {
            e.preventDefault();
            selectedIdx = (selectedIdx + 1) % tariffs.length;
            renderList();
            return true;
          }
          if (e.key === 'ArrowUp' && tariffs.length > 0) {
            e.preventDefault();
            selectedIdx = (selectedIdx - 1 + tariffs.length) % tariffs.length;
            renderList();
            return true;
          }
          if (/^[1-9]$/.test(e.key)) {
            const idx = Number(e.key) - 1;
            if (idx < tariffs.length) {
              e.preventDefault();
              e.stopPropagation();
              setTimeout(() => confirmIdx(idx), 50);
              return true;
            }
          }
          if (e.key === 'Enter' && tariffs[selectedIdx]) {
            e.preventDefault();
            e.stopPropagation();
            setTimeout(() => confirmIdx(selectedIdx), 0);
            return true;
          }
          return false;
        },
        onAfterClose: () => {
          if (!resolved) {
            resolved = true;
            resolve(null);
          }
        },
      });

      const ul = modal.backdrop.querySelector('#tariff-sel-ul');
      renderList();
      ul.addEventListener('click', (e) => {
        const li = e.target.closest('.doc-selector-item');
        if (li) confirmIdx(Number(li.dataset.idx));
      });
      modal.backdrop.querySelector('#btn-tariff-ok').addEventListener('click', () => confirmIdx(selectedIdx));
      modal.backdrop.querySelector('#btn-tariff-cancel').addEventListener('click', () => done(null));
    });
  }
}
