// Módulos ampliados FastERP: Login de operador, Menú Principal con iconos,
// Clientes, Proveedores, Compras, Cobros y Pagos (100% compatible con Demo, FacturaScripts y Odoo)
import { formatMoney, parseLocaleNumber } from './state.js';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function norm(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function isCreditMethod(methodOrCode, name = '') {
  if (methodOrCode && typeof methodOrCode === 'object') {
    if (methodOrCode.type === 'credit') return true;
    const label = norm(`${methodOrCode.codpago || methodOrCode.code || ''} ${methodOrCode.name || ''}`);
    return /cred|pend/i.test(label) || String(methodOrCode.codpago || '').toUpperCase() === 'FP2';
  }
  const label = norm(`${methodOrCode || ''} ${name || ''}`);
  return /cred|pend/i.test(label) || String(methodOrCode || '').toUpperCase() === 'FP2';
}

function applyColumnSort(items, sortState, columns) {
  if (!sortState?.key || !columns[sortState.key]) return items;
  const col = columns[sortState.key];
  const dir = sortState.dir === 'desc' ? -1 : 1;
  return [...items].sort((a, b) => {
    const va = col.get(a);
    const vb = col.get(b);
    if (col.type === 'number') {
      const na = Number(va) || 0;
      const nb = Number(vb) || 0;
      return (na - nb) * dir;
    }
    if (col.type === 'date') {
      const sa = String(va || '').trim();
      const sb = String(vb || '').trim();
      if (!sa && !sb) return 0;
      if (!sa) return 1;
      if (!sb) return -1;
      return sa.localeCompare(sb) * dir;
    }
    const sa = String(va ?? '').trim();
    const sb = String(vb ?? '').trim();
    return sa.localeCompare(sb, 'es', { numeric: true, sensitivity: 'base' }) * dir;
  });
}

function renderSortTh(label, key, sortState, opts = {}) {
  const isActive = sortState.key === key;
  const ind = isActive ? (sortState.dir === 'asc' ? '▲' : '▼') : '⇅';
  const cls = ['sortable-th', isActive ? 'sort-active' : '', opts.className || ''].filter(Boolean).join(' ');
  const styleAttr = opts.style ? ` style="${opts.style}"` : '';
  return `<th class="${cls}" data-sort-key="${key}"${styleAttr} title="Ordenar por ${esc(label)}">${esc(label)}<span class="sort-ind">${ind}</span></th>`;
}

function bindSortHeaders(container, sortState, onToggle) {
  container.querySelectorAll('th[data-sort-key]').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.sortKey;
      if (sortState.key === key) {
        sortState.dir = sortState.dir === 'asc' ? 'desc' : 'asc';
      } else {
        sortState.key = key;
        sortState.dir = 'asc';
      }
      onToggle();
    });
  });
}

const MENU_ITEMS = [
  {
    id: 'customers',
    key: '1',
    icon: '👥',
    colorClass: 'c-customers',
    title: 'Clientes',
    desc: 'Cartera de clientes, fichas, tarifas asignadas, saldos y alta/edición.',
  },
  {
    id: 'suppliers',
    key: '2',
    icon: '🏭',
    colorClass: 'c-suppliers',
    title: 'Proveedores',
    desc: 'Directorio de proveedores, subcuenta 400, formas de pago y saldos.',
  },
  {
    id: 'sales',
    key: '3',
    icon: '🧾',
    colorClass: 'c-sales',
    title: 'Ventas',
    desc: 'Facturación comercial rápida 100% teclado (Facturas, TPV, Albaranes, Pedidos).',
  },
  {
    id: 'purchases',
    key: '4',
    icon: '📦',
    colorClass: 'c-purchases',
    title: 'Compras',
    desc: 'Facturas, albaranes, pedidos, presupuestos y devoluciones de compra 100% teclado.',
  },
  {
    id: 'collections',
    key: '5',
    icon: '💶',
    colorClass: 'c-collections',
    title: 'Cobros',
    desc: 'Recibos pendientes de clientes, vencimientos y registro de cobros.',
  },
  {
    id: 'payments',
    key: '6',
    icon: '🏦',
    colorClass: 'c-payments',
    title: 'Pagos',
    desc: 'Recibos y vencimientos de proveedores con registro rápido de pagos.',
  },
];

export class ModuleManager {
  constructor({ odoo, modals, showToast, navigateTo, openSalesWithCustomer, openConfigFlow }) {
    this.odoo = odoo;
    this.modals = modals;
    this.showToast = showToast;
    this.navigateTo = navigateTo;
    this.openSalesWithCustomer = openSalesWithCustomer;
    this.openConfigFlow = openConfigFlow;

    this.loginEl = document.getElementById('view-login');
    this.menuEl = document.getElementById('view-menu');
    this.moduleEl = document.getElementById('view-module');

    this.menuSelectedIdx = 2; // Ventas por defecto
    this.loginUsers = [];
    this.loginSelectedIdx = 0;
    this.activeModuleKeyHandler = null;
  }

  handleKeyDown(currentView, e) {
    if (currentView === 'menu') {
      if (e.key >= '1' && e.key <= '6' && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const item = MENU_ITEMS[Number(e.key) - 1];
        if (item) this.navigateTo(item.id);
        return true;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.menuSelectedIdx = (this.menuSelectedIdx + 1) % MENU_ITEMS.length;
        this._highlightMenuTile();
        return true;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.menuSelectedIdx = (this.menuSelectedIdx - 1 + MENU_ITEMS.length) % MENU_ITEMS.length;
        this._highlightMenuTile();
        return true;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.menuSelectedIdx = (this.menuSelectedIdx + 3) % MENU_ITEMS.length;
        this._highlightMenuTile();
        return true;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.menuSelectedIdx = (this.menuSelectedIdx - 3 + MENU_ITEMS.length) % MENU_ITEMS.length;
        this._highlightMenuTile();
        return true;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const item = MENU_ITEMS[this.menuSelectedIdx];
        if (item) this.navigateTo(item.id);
        return true;
      }
      return false;
    }

    if (this.activeModuleKeyHandler) {
      return this.activeModuleKeyHandler(e);
    }
    return false;
  }

  // ===========================================================================
  // 1. LOGIN DE USUARIO FASTERP
  // ===========================================================================
  async renderLogin(onLoggedIn) {
    this.activeModuleKeyHandler = null;
    this.loginUsers = await this.odoo.getFastErpUsers();
    const lastUser = String(this.odoo.config.lastFastErpUser || '').toLowerCase();
    const foundIdx = this.loginUsers.findIndex((u) => u.username.toLowerCase() === lastUser);
    this.loginSelectedIdx = foundIdx >= 0 ? foundIdx : 0;

    const selected = this.loginUsers[this.loginSelectedIdx] || { username: 'admin', name: 'Administrador', pin: '' };
    const modeLabel = this.odoo.isDemo()
      ? 'MODO DEMO'
      : this.odoo.isFacturaScripts()
        ? 'FacturaScripts'
        : 'Odoo';

    this.loginEl.innerHTML = `
      <div class="login-card" id="login-card">
        <div class="login-card-header">
          <div>
            <h1>Acceso a FastERP</h1>
            <p>${esc(this.odoo.companyInfo.name)} · Entorno ${esc(modeLabel)}</p>
          </div>
          <button type="button" class="btn" id="btn-login-config" style="background:rgba(255,255,255,0.12);color:#fff;border-color:rgba(255,255,255,0.25)">
            Conexión <kbd>F12</kbd>
          </button>
        </div>
        <div class="login-card-body">
          <div>
            <div style="font-size:11.5px;font-weight:700;color:var(--slate-500);text-transform:uppercase;margin-bottom:8px">
              Seleccione su usuario FastERP
            </div>
            <div class="login-users-grid" id="login-users-grid">
              ${this.loginUsers
                .map((u, idx) => {
                  const initials = (u.name || u.username || 'U').slice(0, 2).toUpperCase();
                  return `
                    <button type="button" class="login-user-tile ${idx === this.loginSelectedIdx ? 'selected' : ''}" data-uidx="${idx}">
                      <div class="login-user-avatar">${esc(initials)}</div>
                      <div class="login-user-name">${esc(u.name || u.username)}</div>
                      <div class="login-user-role">
                        <span>${esc(u.role || 'Operador')}</span>
                        ${u.pin ? '<span title="Requiere PIN">🔒</span>' : '<span>✓</span>'}
                      </div>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>

          <form id="login-form">
            <div class="login-form-row">
              <div class="login-field">
                <label for="inp-login-user">Usuario</label>
                <input type="text" id="inp-login-user" autocomplete="username" value="${esc(selected.username)}" required />
              </div>
              <div class="login-field">
                <label for="inp-login-pin">PIN / Clave (si tiene)</label>
                <input type="password" id="inp-login-pin" autocomplete="current-password" placeholder="${selected.pin ? 'Introduce PIN' : 'Sin PIN (pulsa Intro)'}" />
              </div>
            </div>
            <div id="login-error" class="login-error hidden" style="margin-top:10px"></div>
            <div class="login-actions" style="margin-top:14px">
              <button type="button" class="btn" id="btn-manage-users">⚙ Gestionar usuarios</button>
              <button type="submit" class="btn btn-primary" id="btn-login-submit" style="padding:8px 22px;font-size:14px">
                Entrar a FastERP ↵
              </button>
            </div>
          </form>
        </div>
      </div>
    `;

    const inpUser = this.loginEl.querySelector('#inp-login-user');
    const inpPin = this.loginEl.querySelector('#inp-login-pin');
    const errEl = this.loginEl.querySelector('#login-error');

    const selectTile = (idx) => {
      if (idx < 0 || idx >= this.loginUsers.length) return;
      this.loginSelectedIdx = idx;
      const u = this.loginUsers[idx];
      this.loginEl.querySelectorAll('.login-user-tile').forEach((el, i) => {
        el.classList.toggle('selected', i === idx);
      });
      inpUser.value = u.username;
      inpPin.value = '';
      inpPin.placeholder = u.pin ? 'Introduce PIN' : 'Sin PIN (pulsa Intro)';
      errEl.classList.add('hidden');
      if (u.pin) inpPin.focus();
      else inpUser.focus();
    };

    this.loginEl.querySelector('#login-users-grid').addEventListener('click', (e) => {
      const tile = e.target.closest('.login-user-tile');
      if (!tile) return;
      selectTile(Number(tile.dataset.uidx));
    });

    this.loginEl.querySelector('#login-users-grid').addEventListener('dblclick', (e) => {
      const tile = e.target.closest('.login-user-tile');
      if (!tile) return;
      const u = this.loginUsers[Number(tile.dataset.uidx)];
      if (u && !u.pin) {
        this.loginEl.querySelector('#login-form').requestSubmit();
      }
    });

    this.loginEl.querySelector('#btn-login-config').addEventListener('click', async () => {
      if (this.openConfigFlow) await this.openConfigFlow();
      this.renderLogin(onLoggedIn);
    });

    this.loginEl.querySelector('#btn-manage-users').addEventListener('click', () => {
      this._openManageUsersModal(() => this.renderLogin(onLoggedIn));
    });

    this.loginEl.querySelector('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const typedUser = inpUser.value.trim();
      const typedPin = inpPin.value.trim();
      if (!typedUser) {
        errEl.textContent = 'Introduce un nombre de usuario.';
        errEl.classList.remove('hidden');
        inpUser.focus();
        return;
      }

      const matched = this.loginUsers.find((u) => u.username.toLowerCase() === typedUser.toLowerCase());
      if (matched) {
        if (matched.pin && matched.pin !== typedPin) {
          errEl.textContent = `PIN incorrecto para el usuario "${matched.username}".`;
          errEl.classList.remove('hidden');
          inpPin.focus();
          inpPin.select();
          return;
        }
        await this.odoo.setActiveFastErpUser(matched);
        onLoggedIn(matched);
        return;
      }

      // Usuario nuevo escrito a mano -> permitir acceso rápido como operador
      const customUser = { username: typedUser, name: typedUser, role: 'Operador', pin: '' };
      await this.odoo.setActiveFastErpUser(customUser);
      onLoggedIn(customUser);
    });

    requestAnimationFrame(() => {
      if (selected.pin) inpPin.focus();
      else {
        inpUser.focus();
        inpUser.select();
      }
    });
  }

  _openManageUsersModal(onDone) {
    let localUsers = this.odoo.getLocalFastErpUsers();

    const renderListHtml = () =>
      localUsers
        .map(
          (u, idx) => `
          <tr>
            <td><strong>${esc(u.username)}</strong></td>
            <td>${esc(u.name)}</td>
            <td>${esc(u.role)}</td>
            <td>${u.pin ? '••••' : '<span style="color:var(--slate-500)">Sin PIN</span>'}</td>
            <td style="text-align:right">
              <button type="button" class="btn" data-del-u="${idx}" style="padding:2px 8px;font-size:11px;color:#b91c1c">Quitar</button>
            </td>
          </tr>
        `
        )
        .join('');

    const modal = this.modals.createModal({
      id: 'manage-users',
      title: 'Gestionar Usuarios FastERP (guardados en config.ini)',
      size: 'md',
      bodyHtml: `
        <div style="margin-bottom:12px">
          <table class="mini-table" style="font-size:13px">
            <thead>
              <tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>PIN</th><th></th></tr>
            </thead>
            <tbody id="mu-tbody">${renderListHtml()}</tbody>
          </table>
        </div>
        <div style="border-top:1px solid var(--slate-200);padding-top:10px">
          <div style="font-size:12px;font-weight:700;margin-bottom:8px">Añadir nuevo usuario</div>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr 110px auto;gap:8px;align-items:end">
            <div class="login-field"><label>Usuario</label><input type="text" id="mu-user" placeholder="ej. juan" /></div>
            <div class="login-field"><label>Nombre</label><input type="text" id="mu-name" placeholder="Juan Pérez" /></div>
            <div class="login-field"><label>Rol</label><input type="text" id="mu-role" value="Vendedor" /></div>
            <div class="login-field"><label>PIN (opc.)</label><input type="password" id="mu-pin" placeholder="vacío" /></div>
            <button type="button" class="btn btn-primary" id="mu-add" style="height:36px">Añadir</button>
          </div>
        </div>
      `,
      footerHtml: `
        <div class="modal-hints"><span>Se guarda en <code>config.ini</code></span></div>
        <button type="button" class="btn btn-primary" id="mu-save-close">Guardar y Cerrar</button>
      `,
    });

    const tbody = modal.backdrop.querySelector('#mu-tbody');
    tbody.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-del-u]');
      if (!btn) return;
      if (localUsers.length <= 1) {
        this.showToast('Debe existir al menos un usuario local.', 'warn');
        return;
      }
      localUsers.splice(Number(btn.dataset.delU), 1);
      tbody.innerHTML = renderListHtml();
    });

    modal.backdrop.querySelector('#mu-add').addEventListener('click', () => {
      const u = modal.backdrop.querySelector('#mu-user').value.trim();
      const n = modal.backdrop.querySelector('#mu-name').value.trim() || u;
      const r = modal.backdrop.querySelector('#mu-role').value.trim() || 'Operador';
      const p = modal.backdrop.querySelector('#mu-pin').value.trim();
      if (!u) {
        this.showToast('Indica un código de usuario.', 'warn');
        return;
      }
      const existsIdx = localUsers.findIndex((x) => x.username.toLowerCase() === u.toLowerCase());
      if (existsIdx >= 0) localUsers[existsIdx] = { username: u, name: n, role: r, pin: p };
      else localUsers.push({ username: u, name: n, role: r, pin: p });
      tbody.innerHTML = renderListHtml();
      modal.backdrop.querySelector('#mu-user').value = '';
      modal.backdrop.querySelector('#mu-name').value = '';
      modal.backdrop.querySelector('#mu-pin').value = '';
    });

    modal.backdrop.querySelector('#mu-save-close').addEventListener('click', async () => {
      await this.odoo.saveFastErpUsers(localUsers);
      this.showToast('Usuarios FastERP guardados en config.ini', 'success');
      modal.close();
      if (onDone) onDone();
    });
  }

  // ===========================================================================
  // 2. MENÚ PRINCIPAL CON 6 ICONOS
  // ===========================================================================
  renderMenu() {
    this.activeModuleKeyHandler = null;
    const u = this.odoo.activeFastErpUser || { name: this.odoo.companyInfo.user || 'admin', role: 'Operador' };

    this.menuEl.innerHTML = `
      <div class="menu-container">
        <div class="menu-welcome-bar">
          <div>
            <h2>Menú Principal — FastERP</h2>
            <p>Sesión iniciada como <strong>${esc(u.name)}</strong> (${esc(u.role || 'Operador')}) · Pulse <kbd>1</kbd>–<kbd>6</kbd> o haga clic en un módulo</p>
          </div>
          <div style="display:flex;gap:8px;align-items:center">
            <button type="button" class="btn" id="btn-menu-switch-user">👤 Cambiar usuario</button>
          </div>
        </div>

        <div class="menu-grid" id="menu-grid">
          ${MENU_ITEMS.map(
            (item, idx) => `
            <button type="button" class="menu-tile ${idx === this.menuSelectedIdx ? 'selected' : ''}" data-module="${item.id}" data-midx="${idx}">
              <div class="menu-tile-top">
                <div class="menu-tile-icon ${item.colorClass}">${item.icon}</div>
                <span class="menu-tile-key">${item.key}</span>
              </div>
              <div class="menu-tile-title">${esc(item.title)}</div>
              <div class="menu-tile-desc">${esc(item.desc)}</div>
              <div class="menu-tile-kpi">
                <span id="kpi-menu-${item.id}">Abrir módulo →</span>
              </div>
            </button>
          `
          ).join('')}
        </div>
      </div>
    `;

    this.menuEl.querySelector('#menu-grid').addEventListener('click', (e) => {
      const tile = e.target.closest('.menu-tile');
      if (!tile) return;
      this.menuSelectedIdx = Number(tile.dataset.midx);
      this.navigateTo(tile.dataset.module);
    });

    this.menuEl.querySelector('#btn-menu-switch-user').addEventListener('click', () => {
      this.navigateTo('login');
    });

    // Cargar indicadores KPI en segundo plano sin bloquear el menú
    this._hydrateMenuKpis();
  }

  _highlightMenuTile() {
    this.menuEl.querySelectorAll('.menu-tile').forEach((el, idx) => {
      el.classList.toggle('selected', idx === this.menuSelectedIdx);
    });
  }

  async _hydrateMenuKpis() {
    const setKpi = (id, text) => {
      const el = this.menuEl.querySelector(`#kpi-menu-${id}`);
      if (el) el.textContent = text;
    };
    try {
      const [custs, sups, purchs, colls, pays] = await Promise.allSettled([
        this.odoo.getCustomers(),
        this.odoo.getSuppliers(),
        this.odoo.getPurchaseDocuments(),
        this.odoo.getCustomerReceipts(),
        this.odoo.getSupplierReceipts(),
      ]);
      if (custs.status === 'fulfilled') setKpi('customers', `${custs.value.length} clientes registrados →`);
      if (sups.status === 'fulfilled') setKpi('suppliers', `${sups.value.length} proveedores registrados →`);
      setKpi('sales', 'Facturación TPV / Comercial →');
      if (purchs.status === 'fulfilled') setKpi('purchases', `${purchs.value.length} documentos de compra →`);
      if (colls.status === 'fulfilled') {
        const pend = colls.value.filter((r) => !r.paid);
        const tot = pend.reduce((s, r) => s + Number(r.amount || 0), 0);
        setKpi('collections', `${pend.length} pendientes (${formatMoney(tot)} €) →`);
      }
      if (pays.status === 'fulfilled') {
        const pend = pays.value.filter((r) => !r.paid);
        const tot = pend.reduce((s, r) => s + Number(r.amount || 0), 0);
        setKpi('payments', `${pend.length} pendientes (${formatMoney(tot)} €) →`);
      }
    } catch {}
  }

  // ===========================================================================
  // 3. MÓDULO CLIENTES
  // ===========================================================================
  async renderCustomers(opts = {}) {
    this.activeModuleKeyHandler = null;
    this.moduleEl.innerHTML = `<div style="padding:30px;text-align:center;color:var(--slate-500)">Cargando clientes…</div>`;
    let customers = await this.odoo.getCustomers().catch(() => []);
    let query = opts.query || '';
    let selectedIdx = 0;
    const sortState = { key: null, dir: 'asc' };
    const sortCols = {
      code: { type: 'code', get: (c) => c.code },
      name: { type: 'text', get: (c) => c.name },
      vat: { type: 'text', get: (c) => c.vat },
      pricelist: { type: 'text', get: (c) => c.pricelistName },
      balance: { type: 'number', get: (c) => c.balance },
    };

    const getFiltered = () => {
      const q = norm(query);
      const base = !q
        ? customers
        : customers.filter(
            (c) =>
              norm(c.code).includes(q) ||
              norm(c.name).includes(q) ||
              norm(c.vat).includes(q) ||
              norm(c.phone).includes(q)
          );
      return applyColumnSort(base, sortState, sortCols);
    };

    const draw = () => {
      const list = getFiltered();
      if (selectedIdx >= list.length) selectedIdx = Math.max(0, list.length - 1);
      const sel = list[selectedIdx] || null;
      const totalBalance = customers.reduce((s, c) => s + Math.max(0, Number(c.balance || 0)), 0);

      this.moduleEl.innerHTML = `
        <div class="mod-header">
          <div class="mod-header-title">
            <span style="font-size:22px">👥</span>
            <h2>Clientes (${list.length})</h2>
          </div>
          <div class="mod-toolbar">
            <input type="text" class="mod-search" id="mod-cust-search" placeholder="Buscar por código, nombre, CIF o teléfono…" value="${esc(query)}" />
            <button type="button" class="btn btn-primary" id="btn-cust-new">+ Nuevo Cliente</button>
            <button type="button" class="btn" id="btn-cust-refresh">↻ Actualizar</button>
          </div>
        </div>
        <div class="mod-kpi-strip">
          <div class="mod-kpi-card"><small>Total Clientes</small><strong>${customers.length}</strong></div>
          <div class="mod-kpi-card"><small>Con Saldo Pendiente</small><strong>${customers.filter((c) => Number(c.balance || 0) > 0).length}</strong></div>
          <div class="mod-kpi-card"><small>Saldo Total Clientes</small><strong class="kpi-warn">${formatMoney(totalBalance)} €</strong></div>
        </div>
        <div class="mod-split">
          <div class="mod-card">
            <div class="mod-table-wrap">
              <table class="lookup-table">
                <thead>
                  <tr>
                    ${renderSortTh('CÓDIGO', 'code', sortState, { style: 'width:90px' })}
                    ${renderSortTh('NOMBRE / RAZÓN SOCIAL', 'name', sortState)}
                    ${renderSortTh('CIF/NIF', 'vat', sortState, { style: 'width:105px' })}
                    ${renderSortTh('TARIFA', 'pricelist', sortState, { style: 'width:125px' })}
                    ${renderSortTh('SALDO €', 'balance', sortState, { className: 'num', style: 'width:100px' })}
                  </tr>
                </thead>
                <tbody id="mod-cust-tbody">
                  ${list.length > 0
                    ? list
                        .slice(0, 300)
                        .map(
                          (c, idx) => `
                          <tr class="${idx === selectedIdx ? 'selected' : ''}" data-idx="${idx}">
                            <td><strong>${esc(c.code)}</strong></td>
                            <td>${esc(c.name)}</td>
                            <td>${esc(c.vat || '-')}</td>
                            <td>${esc(c.pricelistName || '-')}</td>
                            <td class="num"><strong>${formatMoney(c.balance || 0)} €</strong></td>
                          </tr>
                        `
                        )
                        .join('')
                    : `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--slate-500)">No se encontraron clientes.</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>
          <div class="mod-card">
            <div class="mod-detail-body" id="mod-cust-detail">
              ${sel
                ? `
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                    <div>
                      <div style="font-size:11px;color:var(--slate-500);font-weight:700">CLIENTE ${esc(sel.code)}</div>
                      <h3 style="margin:2px 0;font-size:17px;color:var(--navy-900)">${esc(sel.name)}</h3>
                    </div>
                    <span class="mod-badge ${Number(sel.balance || 0) > 0 ? 'pending' : 'paid'}">Saldo: ${formatMoney(sel.balance || 0)} €</span>
                  </div>
                  <div class="kv-grid">
                    <span class="k">CIF / NIF</span><span class="v">${esc(sel.vat || '-')}</span>
                    <span class="k">Teléfono</span><span class="v">${esc(sel.phone || '-')}</span>
                    <span class="k">Email</span><span class="v">${esc(sel.email || '-')}</span>
                    <span class="k">Dirección</span><span class="v">${esc([sel.address, sel.zip, sel.city].filter(Boolean).join(', ') || '-')}</span>
                    <span class="k">Tarifa</span><span class="v">${esc(sel.pricelistName || '-')}</span>
                    <span class="k">Forma de pago</span><span class="v">${esc(sel.paymentTerm || '-')}</span>
                  </div>
                  ${sel.notes ? `<div class="detail-card"><h4>Observaciones</h4><div style="font-size:12px;white-space:pre-wrap">${esc(sel.notes)}</div></div>` : ''}
                  <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px">
                    <button type="button" class="btn btn-primary" id="btn-cust-new-sale">🧾 Nueva Venta</button>
                    <button type="button" class="btn" id="btn-cust-edit">✎ Editar ficha</button>
                    <button type="button" class="btn" id="btn-cust-colls">💶 Ver Cobros</button>
                  </div>
                `
                : `<div style="color:var(--slate-500);padding:20px;text-align:center">Selecciona un cliente de la lista.</div>`}
            </div>
          </div>
        </div>
      `;

      const searchInp = this.moduleEl.querySelector('#mod-cust-search');
      searchInp.addEventListener('input', () => {
        query = searchInp.value;
        selectedIdx = 0;
        draw();
        const fresh = this.moduleEl.querySelector('#mod-cust-search');
        fresh.focus();
        fresh.setSelectionRange(fresh.value.length, fresh.value.length);
      });

      this.moduleEl.querySelector('#mod-cust-tbody').addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        selectedIdx = Number(tr.dataset.idx);
        draw();
      });

      bindSortHeaders(this.moduleEl, sortState, () => {
        selectedIdx = 0;
        draw();
      });

      this.moduleEl.querySelector('#btn-cust-new').addEventListener('click', () => {
        this._openPartyFormModal('customer', null, async () => {
          customers = await this.odoo.getCustomers(true).catch(() => customers);
          draw();
        });
      });

      this.moduleEl.querySelector('#btn-cust-refresh').addEventListener('click', async () => {
        customers = await this.odoo.getCustomers(true).catch(() => customers);
        this.showToast('Lista de clientes actualizada', 'info');
        draw();
      });

      if (sel) {
        this.moduleEl.querySelector('#btn-cust-edit')?.addEventListener('click', () => {
          this._openPartyFormModal('customer', sel, async () => {
            customers = await this.odoo.getCustomers(true).catch(() => customers);
            draw();
          });
        });
        this.moduleEl.querySelector('#btn-cust-new-sale')?.addEventListener('click', () => {
          if (this.openSalesWithCustomer) this.openSalesWithCustomer(sel);
        });
        this.moduleEl.querySelector('#btn-cust-colls')?.addEventListener('click', () => {
          this.navigateTo('collections', { query: sel.name });
        });
      }
    };

    draw();
  }

  // ===========================================================================
  // 4. MÓDULO PROVEEDORES
  // ===========================================================================
  async renderSuppliers(opts = {}) {
    this.activeModuleKeyHandler = null;
    this.moduleEl.innerHTML = `<div style="padding:30px;text-align:center;color:var(--slate-500)">Cargando proveedores…</div>`;
    let suppliers = await this.odoo.getSuppliers().catch(() => []);
    let query = opts.query || '';
    let selectedIdx = 0;
    const sortState = { key: null, dir: 'asc' };
    const sortCols = {
      code: { type: 'code', get: (s) => s.code },
      name: { type: 'text', get: (s) => s.name },
      vat: { type: 'text', get: (s) => s.vat },
      paymentTerm: { type: 'text', get: (s) => s.paymentTerm },
      balance: { type: 'number', get: (s) => s.balance },
    };

    const getFiltered = () => {
      const q = norm(query);
      const base = !q
        ? suppliers
        : suppliers.filter(
            (s) =>
              norm(s.code).includes(q) ||
              norm(s.name).includes(q) ||
              norm(s.vat).includes(q) ||
              norm(s.phone).includes(q)
          );
      return applyColumnSort(base, sortState, sortCols);
    };

    const draw = () => {
      const list = getFiltered();
      if (selectedIdx >= list.length) selectedIdx = Math.max(0, list.length - 1);
      const sel = list[selectedIdx] || null;
      const totalBalance = suppliers.reduce((sum, s) => sum + Math.max(0, Number(s.balance || 0)), 0);

      this.moduleEl.innerHTML = `
        <div class="mod-header">
          <div class="mod-header-title">
            <span style="font-size:22px">🏭</span>
            <h2>Proveedores (${list.length})</h2>
          </div>
          <div class="mod-toolbar">
            <input type="text" class="mod-search" id="mod-sup-search" placeholder="Buscar por código, nombre, CIF o teléfono…" value="${esc(query)}" />
            <button type="button" class="btn btn-primary" id="btn-sup-new">+ Nuevo Proveedor</button>
            <button type="button" class="btn" id="btn-sup-refresh">↻ Actualizar</button>
          </div>
        </div>
        <div class="mod-kpi-strip">
          <div class="mod-kpi-card"><small>Total Proveedores</small><strong>${suppliers.length}</strong></div>
          <div class="mod-kpi-card"><small>Con Saldo Acreedor</small><strong>${suppliers.filter((s) => Number(s.balance || 0) > 0).length}</strong></div>
          <div class="mod-kpi-card"><small>Saldo Total Proveedores</small><strong class="kpi-danger">${formatMoney(totalBalance)} €</strong></div>
        </div>
        <div class="mod-split">
          <div class="mod-card">
            <div class="mod-table-wrap">
              <table class="lookup-table">
                <thead>
                  <tr>
                    ${renderSortTh('CÓDIGO', 'code', sortState, { style: 'width:90px' })}
                    ${renderSortTh('RAZÓN SOCIAL / NOMBRE', 'name', sortState)}
                    ${renderSortTh('CIF/NIF', 'vat', sortState, { style: 'width:105px' })}
                    ${renderSortTh('FORMA PAGO', 'paymentTerm', sortState, { style: 'width:125px' })}
                    ${renderSortTh('SALDO €', 'balance', sortState, { className: 'num', style: 'width:105px' })}
                  </tr>
                </thead>
                <tbody id="mod-sup-tbody">
                  ${list.length > 0
                    ? list
                        .map(
                          (s, idx) => `
                          <tr class="${idx === selectedIdx ? 'selected' : ''}" data-idx="${idx}">
                            <td><strong>${esc(s.code)}</strong></td>
                            <td>${esc(s.name)}</td>
                            <td>${esc(s.vat || '-')}</td>
                            <td>${esc(s.paymentTerm || '-')}</td>
                            <td class="num"><strong>${formatMoney(s.balance || 0)} €</strong></td>
                          </tr>
                        `
                        )
                        .join('')
                    : `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--slate-500)">No se encontraron proveedores.</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>
          <div class="mod-card">
            <div class="mod-detail-body">
              ${sel
                ? `
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                    <div>
                      <div style="font-size:11px;color:var(--slate-500);font-weight:700">PROVEEDOR ${esc(sel.code)}</div>
                      <h3 style="margin:2px 0;font-size:17px;color:var(--navy-900)">${esc(sel.name)}</h3>
                    </div>
                    <span class="mod-badge ${Number(sel.balance || 0) > 0 ? 'pending' : 'paid'}">Saldo: ${formatMoney(sel.balance || 0)} €</span>
                  </div>
                  <div class="kv-grid">
                    <span class="k">CIF / NIF</span><span class="v">${esc(sel.vat || '-')}</span>
                    <span class="k">Teléfono</span><span class="v">${esc(sel.phone || '-')}</span>
                    <span class="k">Email</span><span class="v">${esc(sel.email || '-')}</span>
                    <span class="k">Dirección</span><span class="v">${esc([sel.address, sel.zip, sel.city].filter(Boolean).join(', ') || '-')}</span>
                    <span class="k">Forma de pago</span><span class="v">${esc(sel.paymentTerm || '-')}</span>
                    <span class="k">Subcuenta</span><span class="v">${esc(sel.codsubcuenta || '-')}</span>
                  </div>
                  ${sel.notes ? `<div class="detail-card"><h4>Observaciones</h4><div style="font-size:12px;white-space:pre-wrap">${esc(sel.notes)}</div></div>` : ''}
                  <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:6px">
                    <button type="button" class="btn btn-primary" id="btn-sup-new-purch">📦 Nueva Compra</button>
                    <button type="button" class="btn" id="btn-sup-edit">✎ Editar ficha</button>
                    <button type="button" class="btn" id="btn-sup-pays">🏦 Ver Pagos</button>
                  </div>
                `
                : `<div style="color:var(--slate-500);padding:20px;text-align:center">Selecciona un proveedor de la lista.</div>`}
            </div>
          </div>
        </div>
      `;

      const searchInp = this.moduleEl.querySelector('#mod-sup-search');
      searchInp.addEventListener('input', () => {
        query = searchInp.value;
        selectedIdx = 0;
        draw();
        const fresh = this.moduleEl.querySelector('#mod-sup-search');
        fresh.focus();
        fresh.setSelectionRange(fresh.value.length, fresh.value.length);
      });

      this.moduleEl.querySelector('#mod-sup-tbody').addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        selectedIdx = Number(tr.dataset.idx);
        draw();
      });

      bindSortHeaders(this.moduleEl, sortState, () => {
        selectedIdx = 0;
        draw();
      });

      this.moduleEl.querySelector('#btn-sup-new').addEventListener('click', () => {
        this._openPartyFormModal('supplier', null, async () => {
          suppliers = await this.odoo.getSuppliers(true).catch(() => suppliers);
          draw();
        });
      });

      this.moduleEl.querySelector('#btn-sup-refresh').addEventListener('click', async () => {
        suppliers = await this.odoo.getSuppliers(true).catch(() => suppliers);
        this.showToast('Lista de proveedores actualizada', 'info');
        draw();
      });

      if (sel) {
        this.moduleEl.querySelector('#btn-sup-edit')?.addEventListener('click', () => {
          this._openPartyFormModal('supplier', sel, async () => {
            suppliers = await this.odoo.getSuppliers(true).catch(() => suppliers);
            draw();
          });
        });
        this.moduleEl.querySelector('#btn-sup-new-purch')?.addEventListener('click', () => {
          this.navigateTo('purchases', { newWithSupplier: sel });
        });
        this.moduleEl.querySelector('#btn-sup-pays')?.addEventListener('click', () => {
          this.navigateTo('payments', { query: sel.name });
        });
      }
    };

    draw();
  }

  _openPartyFormModal(kind, existing, onSaved) {
    const isSup = kind === 'supplier';
    const isEdit = Boolean(existing);
    const title = isEdit
      ? `Editar ${isSup ? 'Proveedor' : 'Cliente'} — ${existing.code}`
      : `Nuevo ${isSup ? 'Proveedor' : 'Cliente'}`;

    const modal = this.modals.createModal({
      id: `party-form-${kind}`,
      title,
      size: 'md',
      bodyHtml: `
        <form id="pf-form" style="display:flex;flex-direction:column;gap:10px">
          <div class="login-form-row">
            <div class="login-field"><label>Código (opcional)</label><input type="text" id="pf-code" value="${esc(existing?.code || '')}" ${isEdit ? 'readonly' : ''} /></div>
            <div class="login-field"><label>CIF / NIF</label><input type="text" id="pf-vat" value="${esc(existing?.vat || '')}" /></div>
          </div>
          <div class="login-field"><label>Nombre / Razón Social *</label><input type="text" id="pf-name" value="${esc(existing?.name || '')}" required /></div>
          <div class="login-form-row">
            <div class="login-field"><label>Teléfono</label><input type="text" id="pf-phone" value="${esc(existing?.phone || '')}" /></div>
            <div class="login-field"><label>Email</label><input type="email" id="pf-email" value="${esc(existing?.email || '')}" /></div>
          </div>
          <div class="login-form-row">
            <div class="login-field"><label>Dirección</label><input type="text" id="pf-addr" value="${esc(existing?.address || '')}" /></div>
            <div class="login-field"><label>Ciudad</label><input type="text" id="pf-city" value="${esc(existing?.city || '')}" /></div>
          </div>
          <div class="login-field">
            <label>Observaciones</label>
            <textarea id="pf-notes" rows="3" style="border:1px solid var(--slate-300);border-radius:6px;padding:6px 8px;font:inherit">${esc(existing?.notes || '')}</textarea>
          </div>
        </form>
      `,
      footerHtml: `
        <div class="modal-hints"><span><kbd>Esc</kbd> Cancelar</span></div>
        <div>
          <button type="button" class="btn" id="pf-cancel">Cancelar</button>
          <button type="button" class="btn btn-primary" id="pf-save">Guardar</button>
        </div>
      `,
    });

    modal.backdrop.querySelector('#pf-cancel').addEventListener('click', () => modal.close());
    modal.backdrop.querySelector('#pf-save').addEventListener('click', async () => {
      const name = modal.backdrop.querySelector('#pf-name').value.trim();
      if (!name) {
        this.showToast('El nombre es obligatorio.', 'warn');
        return;
      }
      const payload = {
        isEdit,
        id: existing?.id,
        code: modal.backdrop.querySelector('#pf-code').value.trim(),
        codcliente: existing?.codcliente || modal.backdrop.querySelector('#pf-code').value.trim(),
        codproveedor: existing?.codproveedor || modal.backdrop.querySelector('#pf-code').value.trim(),
        name,
        vat: modal.backdrop.querySelector('#pf-vat').value.trim(),
        phone: modal.backdrop.querySelector('#pf-phone').value.trim(),
        email: modal.backdrop.querySelector('#pf-email').value.trim(),
        address: modal.backdrop.querySelector('#pf-addr').value.trim(),
        city: modal.backdrop.querySelector('#pf-city').value.trim(),
        notes: modal.backdrop.querySelector('#pf-notes').value.trim(),
      };
      try {
        if (isSup) await this.odoo.saveSupplier(payload);
        else await this.odoo.saveCustomer(payload);
        this.showToast(`${isSup ? 'Proveedor' : 'Cliente'} guardado correctamente`, 'success');
        modal.close();
        if (onSaved) await onSaved();
      } catch (err) {
        this.showToast(`Error guardando: ${err?.message || err}`, 'error');
      }
    });
  }

  // ===========================================================================
  // 5. MÓDULO COMPRAS
  // ===========================================================================
  async renderPurchases(opts = {}) {
    this.activeModuleKeyHandler = null;
    this.moduleEl.innerHTML = `<div style="padding:30px;text-align:center;color:var(--slate-500)">Cargando documentos de compra…</div>`;
    let docs = await this.odoo.getPurchaseDocuments().catch(() => []);
    let filterType = 'all';
    let query = opts.query || '';
    let selectedIdx = 0;

    const getFiltered = () => {
      const q = norm(query);
      return docs.filter((d) => {
        if (filterType === 'invoice' && !norm(d.docType).includes('factura')) return false;
        if (filterType === 'delivery' && !norm(d.docType).includes('albaran')) return false;
        if (q && !norm(d.ref).includes(q) && !norm(d.supplier).includes(q)) return false;
        return true;
      });
    };

    const draw = () => {
      const list = getFiltered();
      if (selectedIdx >= list.length) selectedIdx = Math.max(0, list.length - 1);
      const totalAmount = list.reduce((s, d) => s + Number(d.grandTotal || 0), 0);

      this.moduleEl.innerHTML = `
        <div class="mod-header">
          <div class="mod-header-title">
            <span style="font-size:22px">📦</span>
            <h2>Compras (${list.length})</h2>
          </div>
          <div class="mod-toolbar">
            <div class="mod-filter-group">
              <button type="button" class="mod-filter-btn ${filterType === 'all' ? 'active' : ''}" data-ft="all">Todos</button>
              <button type="button" class="mod-filter-btn ${filterType === 'invoice' ? 'active' : ''}" data-ft="invoice">Facturas</button>
              <button type="button" class="mod-filter-btn ${filterType === 'delivery' ? 'active' : ''}" data-ft="delivery">Albaranes</button>
            </div>
            <input type="text" class="mod-search" id="mod-purch-search" placeholder="Buscar documento o proveedor…" value="${esc(query)}" />
            <button type="button" class="btn" id="btn-purch-view">👁 Ver doc. (Ctrl+V)</button>
            <button type="button" class="btn btn-primary" id="btn-purch-new">+ Nueva Compra</button>
          </div>
        </div>
        <div class="mod-kpi-strip">
          <div class="mod-kpi-card"><small>Documentos visibles</small><strong>${list.length}</strong></div>
          <div class="mod-kpi-card"><small>Total Compras</small><strong>${formatMoney(totalAmount)} €</strong></div>
          <div class="mod-kpi-card"><small>Pendientes</small><strong class="kpi-warn">${list.filter((d) => !d.paid).length}</strong></div>
        </div>
        <div class="mod-split single">
          <div class="mod-card">
            <div class="mod-table-wrap">
              <table class="lookup-table">
                <thead>
                  <tr>
                    <th style="width:140px">NÚMERO</th>
                    <th style="width:130px">TIPO</th>
                    <th style="width:95px">FECHA</th>
                    <th>PROVEEDOR</th>
                    <th style="width:130px">ESTADO</th>
                    <th class="num" style="width:110px">TOTAL €</th>
                  </tr>
                </thead>
                <tbody id="mod-purch-tbody">
                  ${list.length > 0
                    ? list
                        .map(
                          (d, idx) => `
                          <tr class="${idx === selectedIdx ? 'selected' : ''}" data-idx="${idx}">
                            <td><strong>${esc(d.ref)}</strong></td>
                            <td>${esc(d.docType)}</td>
                            <td>${esc(d.date || '-')}</td>
                            <td>${esc(d.supplier)}</td>
                            <td><span class="mod-badge ${d.paid ? 'paid' : 'pending'}">${esc(d.state)}</span></td>
                            <td class="num"><strong>${formatMoney(d.grandTotal || 0)} €</strong></td>
                          </tr>
                        `
                        )
                        .join('')
                    : `<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--slate-500)">No hay documentos de compra registrados.</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;

      this.moduleEl.querySelectorAll('[data-ft]').forEach((btn) => {
        btn.addEventListener('click', () => {
          filterType = btn.dataset.ft;
          selectedIdx = 0;
          draw();
        });
      });

      const searchInp = this.moduleEl.querySelector('#mod-purch-search');
      searchInp.addEventListener('input', () => {
        query = searchInp.value;
        selectedIdx = 0;
        draw();
        const fresh = this.moduleEl.querySelector('#mod-purch-search');
        fresh.focus();
        fresh.setSelectionRange(fresh.value.length, fresh.value.length);
      });

      const tbody = this.moduleEl.querySelector('#mod-purch-tbody');
      tbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        selectedIdx = Number(tr.dataset.idx);
        draw();
      });
      tbody.addEventListener('dblclick', (e) => {
        const tr = e.target.closest('tr[data-idx]');
        if (!tr) return;
        const item = list[Number(tr.dataset.idx)];
        if (item) this.modals.openDocumentViewerModal(item);
      });

      this.moduleEl.querySelector('#btn-purch-view').addEventListener('click', () => {
        const item = list[selectedIdx];
        if (item) this.modals.openDocumentViewerModal(item);
      });

      this.moduleEl.querySelector('#btn-purch-new').addEventListener('click', () => {
        this._openNewPurchaseModal(null, async () => {
          docs = await this.odoo.getPurchaseDocuments().catch(() => docs);
          draw();
        });
      });

      this.activeModuleKeyHandler = (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && list[selectedIdx]) {
          e.preventDefault();
          this.modals.openDocumentViewerModal(list[selectedIdx]);
          return true;
        }
        return false;
      };
    };

    draw();

    if (opts.newWithSupplier) {
      this._openNewPurchaseModal(opts.newWithSupplier, async () => {
        docs = await this.odoo.getPurchaseDocuments().catch(() => docs);
        draw();
      });
    }
  }

  async _openNewPurchaseModal(preselectedSupplier, onCreated) {
    const [suppliers, products] = await Promise.all([
      this.odoo.getSuppliers().catch(() => []),
      this.odoo.getProducts().catch(() => []),
    ]);

    const today = new Date().toISOString().slice(0, 10);
    const lines = [{ code: '', description: '', qty: 1, price: 0, discount: 0, taxRate: 21 }];

    const modal = this.modals.createModal({
      id: 'new-purchase',
      title: 'Nuevo Documento de Compra',
      size: 'xl',
      bodyHtml: `
        <div style="display:grid;grid-template-columns:1.5fr 1fr 140px;gap:10px;margin-bottom:12px">
          <div class="login-field">
            <label>Proveedor</label>
            <select id="np-supplier" style="height:36px;border:1px solid var(--slate-300);border-radius:6px;padding:0 8px;font-weight:600">
              ${suppliers
                .map(
                  (s) =>
                    `<option value="${esc(s.code)}" ${preselectedSupplier && String(preselectedSupplier.code) === String(s.code) ? 'selected' : ''}>[${esc(s.code)}] ${esc(s.name)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="login-field">
            <label>Tipo de Documento</label>
            <select id="np-doctype" style="height:36px;border:1px solid var(--slate-300);border-radius:6px;padding:0 8px;font-weight:600">
              <option value="Factura Compra">Factura de Compra</option>
              <option value="Albarán Compra">Albarán de Compra</option>
            </select>
          </div>
          <div class="login-field">
            <label>Fecha</label>
            <input type="date" id="np-date" value="${today}" />
          </div>
        </div>
        <div class="lookup-table-wrap" style="height:220px">
          <table class="lookup-table">
            <thead>
              <tr>
                <th style="width:125px">CÓDIGO</th>
                <th>DESCRIPCIÓN</th>
                <th class="num" style="width:76px">CANT.</th>
                <th class="num" style="width:95px">COSTE €</th>
                <th class="num" style="width:65px">DTO.%</th>
                <th class="num" style="width:65px">IVA%</th>
                <th class="num" style="width:95px">SUBTOTAL</th>
              </tr>
            </thead>
            <tbody id="np-lines-tbody"></tbody>
          </table>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px">
          <button type="button" class="btn" id="np-add-line">+ Añadir línea</button>
          <div id="np-totals" style="font-size:14px;font-weight:800;color:var(--navy-900)">Base: 0,00 € · IVA: 0,00 € · TOTAL: 0,00 €</div>
        </div>
      `,
      footerHtml: `
        <div class="modal-hints"><span>Escribe un código de artículo para autocompletar descripción y coste</span></div>
        <div>
          <button type="button" class="btn" id="np-cancel">Cancelar</button>
          <button type="button" class="btn btn-primary" id="np-save">Guardar Compra</button>
        </div>
      `,
    });

    const prodByCode = new Map(products.map((p) => [String(p.code || '').toUpperCase(), p]));
    const tbody = modal.backdrop.querySelector('#np-lines-tbody');
    const totalsEl = modal.backdrop.querySelector('#np-totals');

    const updateTotals = () => {
      let base = 0;
      let vat = 0;
      for (const l of lines) {
        const sub = +(Number(l.qty || 0) * Number(l.price || 0) * (1 - Number(l.discount || 0) / 100)).toFixed(2);
        base += sub;
        vat += sub * (Number(l.taxRate ?? 21) / 100);
      }
      base = +base.toFixed(2);
      vat = +vat.toFixed(2);
      totalsEl.textContent = `Base: ${formatMoney(base)} € · IVA: ${formatMoney(vat)} € · TOTAL: ${formatMoney(base + vat)} €`;
    };

    const drawLines = () => {
      tbody.innerHTML = lines
        .map((l, i) => {
          const sub = +(Number(l.qty || 0) * Number(l.price || 0) * (1 - Number(l.discount || 0) / 100)).toFixed(2);
          return `
            <tr data-lidx="${i}">
              <td><input type="text" class="cell-input np-code" value="${esc(l.code)}" placeholder="Código" /></td>
              <td><input type="text" class="cell-input np-desc" value="${esc(l.description)}" placeholder="Descripción del artículo" /></td>
              <td><input type="text" class="cell-input num np-qty" value="${l.qty}" /></td>
              <td><input type="text" class="cell-input num np-price" value="${l.price}" /></td>
              <td><input type="text" class="cell-input num np-dto" value="${l.discount}" /></td>
              <td><input type="text" class="cell-input num np-tax" value="${l.taxRate}" /></td>
              <td class="num"><strong class="np-sub">${formatMoney(sub)} €</strong></td>
            </tr>
          `;
        })
        .join('');
      updateTotals();
    };

    tbody.addEventListener('input', (e) => {
      const tr = e.target.closest('tr[data-lidx]');
      if (!tr) return;
      const idx = Number(tr.dataset.lidx);
      const l = lines[idx];
      if (e.target.classList.contains('np-code')) {
        l.code = e.target.value.trim();
        const found = prodByCode.get(l.code.toUpperCase());
        if (found) {
          l.productId = found.id;
          l.description = found.name;
          l.price = Number(found.cost || found.price || 0);
          l.taxRate = Number(found.taxRate ?? 21);
          tr.querySelector('.np-desc').value = l.description;
          tr.querySelector('.np-price').value = l.price;
          tr.querySelector('.np-tax').value = l.taxRate;
        }
      } else if (e.target.classList.contains('np-desc')) l.description = e.target.value;
      else if (e.target.classList.contains('np-qty')) l.qty = parseLocaleNumber(e.target.value);
      else if (e.target.classList.contains('np-price')) l.price = parseLocaleNumber(e.target.value);
      else if (e.target.classList.contains('np-dto')) l.discount = parseLocaleNumber(e.target.value);
      else if (e.target.classList.contains('np-tax')) l.taxRate = parseLocaleNumber(e.target.value);

      const sub = +(Number(l.qty || 0) * Number(l.price || 0) * (1 - Number(l.discount || 0) / 100)).toFixed(2);
      tr.querySelector('.np-sub').textContent = `${formatMoney(sub)} €`;
      updateTotals();
    });

    modal.backdrop.querySelector('#np-add-line').addEventListener('click', () => {
      lines.push({ code: '', description: '', qty: 1, price: 0, discount: 0, taxRate: 21 });
      drawLines();
    });

    modal.backdrop.querySelector('#np-cancel').addEventListener('click', () => modal.close());
    modal.backdrop.querySelector('#np-save').addEventListener('click', async () => {
      const supCode = modal.backdrop.querySelector('#np-supplier').value;
      const supObj = suppliers.find((s) => String(s.code) === String(supCode));
      const validLines = lines.filter((l) => (l.code || l.description) && Number(l.qty) > 0);
      if (!supObj || validLines.length === 0) {
        this.showToast('Selecciona un proveedor y añade al menos una línea válida.', 'warn');
        return;
      }
      try {
        await this.odoo.savePurchaseDocument({
          supplierCode: supObj.code,
          supplierId: supObj.id,
          supplierName: supObj.name,
          codpago: supObj.codpago || '',
          docType: modal.backdrop.querySelector('#np-doctype').value,
          date: modal.backdrop.querySelector('#np-date').value,
          lines: validLines,
        });
        this.showToast('Documento de compra registrado correctamente', 'success');
        modal.close();
        if (onCreated) await onCreated();
      } catch (err) {
        this.showToast(`Error guardando compra: ${err?.message || err}`, 'error');
      }
    });

    drawLines();
  }

  // ===========================================================================
  // 6 & 7. MÓDULOS COBROS (CLIENTES) Y PAGOS (PROVEEDORES)
  // ===========================================================================
  async renderCollections(opts = {}) {
    return this._renderReceiptsModule('collections', opts);
  }

  async renderPayments(opts = {}) {
    return this._renderReceiptsModule('payments', opts);
  }

  async _renderReceiptsModule(kind, opts = {}) {
    this.activeModuleKeyHandler = null;
    const isPay = kind === 'payments';
    const title = isPay ? 'Pagos a Proveedores' : 'Cobros de Clientes';
    const icon = isPay ? '🏦' : '💶';
    const partyHeader = isPay ? 'PROVEEDOR' : 'CLIENTE';
    const actionLabel = isPay ? 'Registrar Pago' : 'Registrar Cobro';
    const paidLabel = isPay ? 'Pagado' : 'Cobrado';

    this.moduleEl.innerHTML = `<div style="padding:30px;text-align:center;color:var(--slate-500)">Cargando ${isPay ? 'pagos' : 'cobros'}…</div>`;
    let receipts = isPay
      ? await this.odoo.getSupplierReceipts().catch(() => [])
      : await this.odoo.getCustomerReceipts().catch(() => []);
    let statusFilter = 'pending'; // 'pending' | 'paid' | 'all'
    let query = opts.query || '';
    const sortState = { key: null, dir: 'asc' };
    const sortCols = {
      code: { type: 'code', get: (r) => r.code },
      docRef: { type: 'code', get: (r) => r.docRef },
      party: { type: 'text', get: (r) => (isPay ? r.supplierName : r.customerName) },
      date: { type: 'date', get: (r) => r.date },
      dueDate: { type: 'date', get: (r) => r.dueDate },
      paymentMethod: { type: 'text', get: (r) => r.paymentMethod },
      amount: { type: 'number', get: (r) => r.amount },
      status: { type: 'text', get: (r) => (r.paid ? `1-${r.paidDate || ''}` : '0') },
    };

    const getFiltered = () => {
      const q = norm(query);
      const base = receipts.filter((r) => {
        if (statusFilter === 'pending' && r.paid) return false;
        if (statusFilter === 'paid' && !r.paid) return false;
        const pName = isPay ? r.supplierName : r.customerName;
        if (q && !norm(pName).includes(q) && !norm(r.docRef).includes(q) && !norm(r.code).includes(q)) return false;
        return true;
      });
      return applyColumnSort(base, sortState, sortCols);
    };

    const draw = () => {
      const list = getFiltered();
      const pendItems = receipts.filter((r) => !r.paid);
      const paidItems = receipts.filter((r) => r.paid);
      const pendTotal = pendItems.reduce((s, r) => s + Number(r.amount || 0), 0);
      const paidTotal = paidItems.reduce((s, r) => s + Number(r.amount || 0), 0);

      this.moduleEl.innerHTML = `
        <div class="mod-header">
          <div class="mod-header-title">
            <span style="font-size:22px">${icon}</span>
            <h2>${title} (${list.length})</h2>
          </div>
          <div class="mod-toolbar">
            <div class="mod-filter-group">
              <button type="button" class="mod-filter-btn ${statusFilter === 'pending' ? 'active' : ''}" data-sf="pending">Pendientes (${pendItems.length})</button>
              <button type="button" class="mod-filter-btn ${statusFilter === 'paid' ? 'active' : ''}" data-sf="paid">${paidLabel}s (${paidItems.length})</button>
              <button type="button" class="mod-filter-btn ${statusFilter === 'all' ? 'active' : ''}" data-sf="all">Todos (${receipts.length})</button>
            </div>
            <input type="text" class="mod-search" id="mod-rec-search" placeholder="Buscar por ${partyHeader.toLowerCase()} o documento…" value="${esc(query)}" />
            <button type="button" class="btn" id="btn-rec-refresh">↻ Actualizar</button>
          </div>
        </div>
        <div class="mod-kpi-strip">
          <div class="mod-kpi-card"><small>Total Pendiente</small><strong class="${isPay ? 'kpi-danger' : 'kpi-warn'}">${formatMoney(pendTotal)} €</strong></div>
          <div class="mod-kpi-card"><small>Total ${paidLabel}</small><strong class="kpi-ok">${formatMoney(paidTotal)} €</strong></div>
          <div class="mod-kpi-card"><small>Recibos Pendientes</small><strong>${pendItems.length}</strong></div>
        </div>
        <div class="mod-split single">
          <div class="mod-card">
            <div class="mod-table-wrap">
              <table class="lookup-table">
                <thead>
                  <tr>
                    ${renderSortTh('RECIBO', 'code', sortState, { style: 'width:130px' })}
                    ${renderSortTh('DOCUMENTO', 'docRef', sortState, { style: 'width:130px' })}
                    ${renderSortTh(partyHeader, 'party', sortState)}
                    ${renderSortTh('FECHA', 'date', sortState, { style: 'width:95px' })}
                    ${renderSortTh('VENCIMIENTO', 'dueDate', sortState, { style: 'width:110px' })}
                    ${renderSortTh('FORMA PAGO', 'paymentMethod', sortState, { style: 'width:130px' })}
                    ${renderSortTh('IMPORTE €', 'amount', sortState, { className: 'num', style: 'width:105px' })}
                    ${renderSortTh('ACCIÓN', 'status', sortState, { style: 'width:215px;text-align:right' })}
                  </tr>
                </thead>
                <tbody id="mod-rec-tbody">
                  ${list.length > 0
                    ? list
                        .map((r, idx) => {
                          const pName = isPay ? r.supplierName : r.customerName;
                          return `
                            <tr data-ridx="${idx}">
                              <td>
                                <strong>${esc(r.code)}</strong>
                                ${r.notes ? `<div style="font-size:10.5px;color:var(--slate-500);max-width:190px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(r.notes)}">${esc(r.notes)}</div>` : ''}
                              </td>
                              <td>${esc(r.docRef)}</td>
                              <td>${esc(pName)}</td>
                              <td>${esc(r.date || '-')}</td>
                              <td>${esc(r.dueDate || '-')}</td>
                              <td>${esc(r.paymentMethod || '-')}</td>
                              <td class="num"><strong>${formatMoney(r.amount || 0)} €</strong></td>
                              <td style="text-align:right;white-space:nowrap">
                                <button type="button" class="btn" data-view-idx="${idx}" title="Ver documento completo" style="padding:3px 7px;font-size:11px;margin-right:4px">👁 Doc.</button>
                                ${r.paid
                                  ? `<span class="mod-badge paid" style="margin-right:4px">${paidLabel} ${esc(r.paidDate || '')}</span><button type="button" class="btn" data-edit-idx="${idx}" title="Modificar ${isPay ? 'pago' : 'cobro'}" style="padding:3px 7px;font-size:11px;margin-right:3px">✎</button><button type="button" class="btn" data-del-idx="${idx}" title="Anular o eliminar ${isPay ? 'pago' : 'cobro'}" style="padding:3px 7px;font-size:11px;color:#b91c1c">🗑</button>`
                                  : `<button type="button" class="btn btn-primary" data-pay-idx="${idx}" style="padding:3px 10px;font-size:11.5px;margin-right:3px">${actionLabel}</button><button type="button" class="btn" data-edit-idx="${idx}" title="Modificar recibo" style="padding:3px 7px;font-size:11px">✎</button>`}
                              </td>
                            </tr>
                          `;
                        })
                        .join('')
                    : `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--slate-500)">No hay recibos en este filtro.</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;

      this.moduleEl.querySelectorAll('[data-sf]').forEach((btn) => {
        btn.addEventListener('click', () => {
          statusFilter = btn.dataset.sf;
          draw();
        });
      });

      const searchInp = this.moduleEl.querySelector('#mod-rec-search');
      searchInp.addEventListener('input', () => {
        query = searchInp.value;
        draw();
        const fresh = this.moduleEl.querySelector('#mod-rec-search');
        fresh.focus();
        fresh.setSelectionRange(fresh.value.length, fresh.value.length);
      });

      this.moduleEl.querySelector('#btn-rec-refresh').addEventListener('click', async () => {
        receipts = isPay
          ? await this.odoo.getSupplierReceipts().catch(() => receipts)
          : await this.odoo.getCustomerReceipts().catch(() => receipts);
        this.showToast('Cartera actualizada', 'info');
        draw();
      });

      bindSortHeaders(this.moduleEl, sortState, draw);

      this.moduleEl.querySelector('#mod-rec-tbody').addEventListener('click', async (e) => {
        const viewBtn = e.target.closest('[data-view-idx]');
        if (viewBtn) {
          const item = list[Number(viewBtn.dataset.viewIdx)];
          if (item) {
            this.modals.openDocumentViewerModal({
              ...item,
              docNum: item.docNum || item.docRef,
              docType: isPay ? 'Factura Compra' : 'Factura',
              supplier: isPay ? item.supplierName : undefined,
              customerName: !isPay ? item.customerName : undefined,
            });
          }
          return;
        }
        const editBtn = e.target.closest('[data-edit-idx]');
        if (editBtn) {
          const item = list[Number(editBtn.dataset.editIdx)];
          if (item) {
            this._openEditReceiptModal(kind, item, async () => {
              receipts = isPay
                ? await this.odoo.getSupplierReceipts().catch(() => receipts)
                : await this.odoo.getCustomerReceipts().catch(() => receipts);
              draw();
            });
          }
          return;
        }
        const delBtn = e.target.closest('[data-del-idx]');
        if (delBtn) {
          const item = list[Number(delBtn.dataset.delIdx)];
          if (item) {
            this._openDeleteReceiptModal(kind, item, async () => {
              receipts = isPay
                ? await this.odoo.getSupplierReceipts().catch(() => receipts)
                : await this.odoo.getCustomerReceipts().catch(() => receipts);
              draw();
            });
          }
          return;
        }
        const btn = e.target.closest('[data-pay-idx]');
        if (!btn) return;
        const item = list[Number(btn.dataset.payIdx)];
        if (!item) return;
        this._openRegisterReceiptPaymentModal(kind, item, async () => {
          receipts = isPay
            ? await this.odoo.getSupplierReceipts().catch(() => receipts)
            : await this.odoo.getCustomerReceipts().catch(() => receipts);
          draw();
        });
      });
    };

    draw();
  }

  _openRegisterReceiptPaymentModal(kind, receipt, onCompleted) {
    const isPay = kind === 'payments';
    const verb = isPay ? 'Pago' : 'Cobro';
    const partyLabel = isPay ? 'Proveedor' : 'Cliente';
    const partyName = isPay ? receipt.supplierName : receipt.customerName;
    const pendingAmt = +Number(receipt.amount || 0).toFixed(2);
    const today = new Date().toISOString().slice(0, 10);

    const methods = this.odoo.getPaymentMethods() || [];
    const curCode = String(receipt.codpago || '').toUpperCase();
    const curName = norm(receipt.paymentMethod || '');
    const defaultNonCreditIdx = methods.findIndex((m) => !isCreditMethod(m));
    const preferredIdx = methods.findIndex((m) => {
      if (isCreditMethod(m)) return false;
      const mCode = String(m.codpago || m.code || m.id || '').toUpperCase();
      return (curCode && mCode === curCode) || (curName && norm(m.name || '') === curName);
    });
    const selIdx = preferredIdx >= 0 ? preferredIdx : (defaultNonCreditIdx >= 0 ? defaultNonCreditIdx : 0);

    const methodOptionsHtml = methods
      .map((m, idx) => {
        const mCode = m.codpago || m.code || m.id;
        return `<option value="${esc(mCode)}" data-name="${esc(m.name)}" data-credit="${isCreditMethod(m) ? '1' : '0'}" ${idx === selIdx ? 'selected' : ''}>${esc(m.name)}${m.codpago ? ` (${esc(m.codpago)})` : ''}</option>`;
      })
      .join('');

    const modal = this.modals.createModal({
      id: `register-receipt-${kind}`,
      title: `Registrar ${verb} — ${esc(receipt.code)}`,
      size: 'md',
      bodyHtml: `
        <div class="product-meta-strip" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-bottom:14px">
          <div><small>${partyLabel}</small><div><strong>${esc(partyName || '-')}</strong></div></div>
          <div><small>Documento / Recibo</small><div><strong>${esc(receipt.docRef || '-')} · ${esc(receipt.code)}</strong></div></div>
          <div><small>Vencimiento</small><div><strong>${esc(receipt.dueDate || '-')}</strong></div></div>
          <div><small>Importe Pendiente</small><div><strong style="font-size:16px;color:var(--blue-600)">${formatMoney(pendingAmt)} €</strong></div></div>
        </div>

        <form id="rp-form" style="display:flex;flex-direction:column;gap:12px">
          <div class="login-form-row">
            <div class="login-field">
              <label for="rp-method">Método de ${verb.toLowerCase()} *</label>
              <select id="rp-method" style="height:36px;border:1px solid var(--slate-300);border-radius:6px;padding:0 8px;font-weight:600;font-size:13.5px">
                ${methodOptionsHtml || '<option value="CONT" data-name="Contado">Contado</option>'}
              </select>
            </div>
            <div class="login-field">
              <label for="rp-amount">Importe a ${isPay ? 'pagar' : 'cobrar'} (€) *</label>
              <input type="text" id="rp-amount" value="${formatMoney(pendingAmt)}" autocomplete="off" style="text-align:right;font-size:16px;font-weight:800" />
            </div>
          </div>

          <div id="rp-status-box" style="padding:10px 12px;border-radius:6px;font-size:12.5px;font-weight:700;background:#dcfce7;color:#166534;border:1px solid #86efac"></div>

          <div class="login-form-row">
            <div class="login-field">
              <label for="rp-date">Fecha de ${verb.toLowerCase()}</label>
              <input type="date" id="rp-date" value="${today}" />
            </div>
            <div class="login-field">
              <label for="rp-notes">Referencia / Observaciones (opcional)</label>
              <input type="text" id="rp-notes" placeholder="Ej. Transferencia, entrega a cuenta…" autocomplete="off" />
            </div>
          </div>
        </form>
      `,
      footerHtml: `
        <div class="modal-hints">
          <span><kbd>Intro</kbd> Confirmar ${verb.toLowerCase()}</span>
          <span><kbd>Esc</kbd> Cancelar</span>
        </div>
        <div>
          <button type="button" class="btn" id="rp-cancel">Cancelar (Esc)</button>
          <button type="button" class="btn btn-primary" id="rp-confirm">Confirmar ${verb} (Intro)</button>
        </div>
      `,
      onKeyDown: (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          confirmPayment();
          return true;
        }
        return false;
      },
    });

    const selMethod = modal.backdrop.querySelector('#rp-method');
    const inpAmount = modal.backdrop.querySelector('#rp-amount');
    const inpDate = modal.backdrop.querySelector('#rp-date');
    const inpNotes = modal.backdrop.querySelector('#rp-notes');
    const statusBox = modal.backdrop.querySelector('#rp-status-box');
    const btnConfirm = modal.backdrop.querySelector('#rp-confirm');

    const updateStatus = () => {
      const opt = selMethod.options[selMethod.selectedIndex];
      const chosenIsCredit = opt?.dataset?.credit === '1' || isCreditMethod(selMethod.value, opt?.dataset?.name || '');
      const val = +parseLocaleNumber(inpAmount.value).toFixed(2);
      if (!Number.isFinite(val) || val <= 0) {
        statusBox.style.background = '#fee2e2';
        statusBox.style.color = '#991b1b';
        statusBox.style.borderColor = '#fca5a5';
        statusBox.textContent = 'Introduce un importe válido mayor que 0,00 €.';
        btnConfirm.disabled = true;
        return;
      }
      btnConfirm.disabled = false;
      if (chosenIsCredit) {
        statusBox.style.background = '#fef3c7';
        statusBox.style.color = '#92400e';
        statusBox.style.borderColor = '#fcd34d';
        statusBox.textContent = 'Forma de pago Crédito: el recibo se mantendrá como PENDIENTE (no liquidado).';
        return;
      }
      if (val < pendingAmt - 0.005) {
        const rem = +(pendingAmt - val).toFixed(2);
        statusBox.style.background = '#fef3c7';
        statusBox.style.color = '#92400e';
        statusBox.style.borderColor = '#fcd34d';
        statusBox.textContent = `Entrega parcial: se ${isPay ? 'pagarán' : 'cobrarán'} ${formatMoney(val)} € y quedará un recibo pendiente de ${formatMoney(rem)} €.`;
      } else if (val > pendingAmt + 0.005) {
        const change = +(val - pendingAmt).toFixed(2);
        statusBox.style.background = '#dbeafe';
        statusBox.style.color = '#1e40af';
        statusBox.style.borderColor = '#93c5fd';
        statusBox.textContent = `${verb} completo de ${formatMoney(pendingAmt)} € · Cambio / exceso: ${formatMoney(change)} €.`;
      } else {
        statusBox.style.background = '#dcfce7';
        statusBox.style.color = '#166534';
        statusBox.style.borderColor = '#86efac';
        statusBox.textContent = `${verb} completo (${formatMoney(pendingAmt)} €) — el recibo quedará liquidado.`;
      }
    };

    let submitting = false;
    const confirmPayment = async () => {
      if (submitting) return;
      const val = +parseLocaleNumber(inpAmount.value).toFixed(2);
      if (!Number.isFinite(val) || val <= 0) {
        updateStatus();
        inpAmount.focus();
        return;
      }
      submitting = true;
      btnConfirm.disabled = true;
      const opt = selMethod.options[selMethod.selectedIndex];
      const chosenIsCredit = opt?.dataset?.credit === '1' || isCreditMethod(selMethod.value, opt?.dataset?.name || '');
      const paymentInfo = {
        codpago: selMethod.value || '',
        paymentMethod: opt?.dataset?.name || opt?.textContent || selMethod.value || '',
        amount: val,
        paidDate: inpDate.value || today,
        notes: inpNotes.value.trim(),
      };
      try {
        if (chosenIsCredit) {
          const upd = { ...paymentInfo, paid: false, paidDate: '' };
          if (isPay) await this.odoo.updateSupplierReceipt(receipt, upd);
          else await this.odoo.updateCustomerReceipt(receipt, upd);
          this.showToast(`Recibo mantenido como PENDIENTE (${paymentInfo.paymentMethod})`, 'warn');
          modal.close();
          if (onCompleted) await onCompleted();
          return;
        }
        const res = isPay
          ? await this.odoo.markSupplierReceiptPaid(receipt, paymentInfo)
          : await this.odoo.markCustomerReceiptPaid(receipt, paymentInfo);
        const msg = res?.isPartial
          ? `Entrega parcial registrada: ${formatMoney(res.paidAmount)} € (${paymentInfo.paymentMethod}) · Resto pendiente: ${formatMoney(res.remaining)} €`
          : `${verb} completo registrado: ${formatMoney(Math.min(val, pendingAmt))} € (${paymentInfo.paymentMethod})`;
        this.showToast(msg, 'success');
        modal.close();
        if (onCompleted) await onCompleted();
      } catch (err) {
        submitting = false;
        btnConfirm.disabled = false;
        this.showToast(`Error registrando ${verb.toLowerCase()}: ${err?.message || err}`, 'error');
      }
    };

    selMethod.addEventListener('change', updateStatus);
    inpAmount.addEventListener('input', updateStatus);
    modal.backdrop.querySelector('#rp-cancel').addEventListener('click', () => modal.close());
    btnConfirm.addEventListener('click', confirmPayment);

    updateStatus();
    requestAnimationFrame(() => {
      inpAmount.focus();
      inpAmount.select();
    });
  }

  _openEditReceiptModal(kind, receipt, onCompleted) {
    const isPay = kind === 'payments';
    const verb = isPay ? 'Pago' : 'Cobro';
    const paidLabel = isPay ? 'Pagado' : 'Cobrado';
    const partyName = isPay ? receipt.supplierName : receipt.customerName;
    const methods = this.odoo.getPaymentMethods() || [];
    const curCode = String(receipt.codpago || '').toUpperCase();
    const curName = norm(receipt.paymentMethod || '');

    const methodOptionsHtml = methods
      .map((m, idx) => {
        const mCode = m.codpago || m.code || m.id;
        const isSel =
          (curCode && String(mCode).toUpperCase() === curCode) ||
          (curName && norm(m.name || '') === curName) ||
          (!curCode && !curName && idx === 0);
        return `<option value="${esc(mCode)}" data-name="${esc(m.name)}" data-credit="${isCreditMethod(m) ? '1' : '0'}" ${isSel ? 'selected' : ''}>${esc(m.name)}${m.codpago ? ` (${esc(m.codpago)})` : ''}</option>`;
      })
      .join('');

    const modal = this.modals.createModal({
      id: `edit-receipt-${kind}`,
      title: `Modificar ${verb} — ${esc(receipt.code)}`,
      size: 'md',
      bodyHtml: `
        <div class="product-meta-strip" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px">
          <div><small>${isPay ? 'Proveedor' : 'Cliente'}</small><div><strong>${esc(partyName || '-')}</strong></div></div>
          <div><small>Documento</small><div><strong>${esc(receipt.docRef || '-')}</strong></div></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:12px">
          <div class="login-form-row">
            <div class="login-field">
              <label for="er-status">Estado</label>
              <select id="er-status" style="height:36px;border:1px solid var(--slate-300);border-radius:6px;padding:0 8px;font-weight:700">
                <option value="1" ${receipt.paid ? 'selected' : ''}>${paidLabel}</option>
                <option value="0" ${!receipt.paid ? 'selected' : ''}>Pendiente</option>
              </select>
            </div>
            <div class="login-field">
              <label for="er-amount">Importe (€)</label>
              <input type="text" id="er-amount" value="${formatMoney(receipt.amount || 0)}" style="text-align:right;font-weight:800" />
            </div>
          </div>
          <div class="login-form-row">
            <div class="login-field">
              <label for="er-method">Método de ${verb.toLowerCase()}</label>
              <select id="er-method" style="height:36px;border:1px solid var(--slate-300);border-radius:6px;padding:0 8px;font-weight:600">
                ${methodOptionsHtml || '<option value="CONT" data-name="Contado">Contado</option>'}
              </select>
            </div>
            <div class="login-field">
              <label for="er-date">Fecha de ${verb.toLowerCase()}</label>
              <input type="date" id="er-date" value="${esc(receipt.paidDate || new Date().toISOString().slice(0, 10))}" />
            </div>
          </div>
          <div class="login-field">
            <label for="er-notes">Observaciones</label>
            <input type="text" id="er-notes" value="${esc(receipt.notes || '')}" placeholder="Observaciones del recibo…" />
          </div>
        </div>
      `,
      footerHtml: `
        <div class="modal-hints"><span>Si eliges Crédito pasará automáticamente a Pendiente</span></div>
        <div>
          <button type="button" class="btn" id="er-cancel">Cancelar</button>
          <button type="button" class="btn btn-primary" id="er-save">Guardar cambios</button>
        </div>
      `,
    });

    const selStatus = modal.backdrop.querySelector('#er-status');
    const selMethod = modal.backdrop.querySelector('#er-method');
    const inpAmount = modal.backdrop.querySelector('#er-amount');
    const inpDate = modal.backdrop.querySelector('#er-date');
    const inpNotes = modal.backdrop.querySelector('#er-notes');

    selMethod.addEventListener('change', () => {
      const opt = selMethod.options[selMethod.selectedIndex];
      if (opt?.dataset?.credit === '1' || isCreditMethod(selMethod.value, opt?.dataset?.name || '')) {
        selStatus.value = '0';
      }
    });

    modal.backdrop.querySelector('#er-cancel').addEventListener('click', () => modal.close());
    modal.backdrop.querySelector('#er-save').addEventListener('click', async () => {
      const amt = +parseLocaleNumber(inpAmount.value).toFixed(2);
      if (!Number.isFinite(amt) || amt <= 0) {
        this.showToast('El importe debe ser mayor que 0.', 'warn');
        inpAmount.focus();
        return;
      }
      const opt = selMethod.options[selMethod.selectedIndex];
      const chosenIsCredit = opt?.dataset?.credit === '1' || isCreditMethod(selMethod.value, opt?.dataset?.name || '');
      const nextPaid = chosenIsCredit ? false : selStatus.value === '1';
      const updates = {
        paid: nextPaid,
        amount: amt,
        codpago: selMethod.value || '',
        paymentMethod: opt?.dataset?.name || opt?.textContent || selMethod.value || '',
        paidDate: nextPaid ? (inpDate.value || new Date().toISOString().slice(0, 10)) : '',
        notes: inpNotes.value.trim(),
      };
      try {
        if (isPay) await this.odoo.updateSupplierReceipt(receipt, updates);
        else await this.odoo.updateCustomerReceipt(receipt, updates);
        this.showToast(`${verb} modificado correctamente`, 'success');
        modal.close();
        if (onCompleted) await onCompleted();
      } catch (err) {
        this.showToast(`Error modificando: ${err?.message || err}`, 'error');
      }
    });
  }

  _openDeleteReceiptModal(kind, receipt, onCompleted) {
    const isPay = kind === 'payments';
    const verb = isPay ? 'pago' : 'cobro';
    const partyName = isPay ? receipt.supplierName : receipt.customerName;

    const modal = this.modals.createModal({
      id: `delete-receipt-${kind}`,
      title: `Anular o Eliminar ${isPay ? 'Pago' : 'Cobro'} — ${esc(receipt.code)}`,
      size: 'md',
      bodyHtml: `
        <div style="font-size:13.5px;line-height:1.5">
          <p style="margin:0 0 10px 0">
            Recibo <strong>${esc(receipt.code)}</strong> de <strong>${esc(partyName || '-')}</strong> por <strong>${formatMoney(receipt.amount || 0)} €</strong>.
          </p>
          <p style="margin:0;color:var(--slate-600,#475569)">
            Elige si quieres <strong>anular el ${verb}</strong> (el recibo volverá a quedar como <em>Pendiente</em>) o <strong>eliminar el recibo definitivamente</strong>.
          </p>
        </div>
      `,
      footerHtml: `
        <div class="modal-hints"><span><kbd>Esc</kbd> Cancelar</span></div>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn" id="dr-cancel">Cancelar</button>
          <button type="button" class="btn" id="dr-revert" style="border-color:#f59e0b;color:#92400e;font-weight:700">↩ Volver a Pendiente</button>
          <button type="button" class="btn" id="dr-delete" style="background:#dc2626;border-color:#dc2626;color:#fff;font-weight:700">🗑 Eliminar recibo</button>
        </div>
      `,
    });

    modal.backdrop.querySelector('#dr-cancel').addEventListener('click', () => modal.close());
    modal.backdrop.querySelector('#dr-revert').addEventListener('click', async () => {
      try {
        if (isPay) await this.odoo.deleteSupplierReceipt(receipt, 'revert');
        else await this.odoo.deleteCustomerReceipt(receipt, 'revert');
        this.showToast(`${isPay ? 'Pago' : 'Cobro'} anulado: el recibo vuelve a Pendiente`, 'warn');
        modal.close();
        if (onCompleted) await onCompleted();
      } catch (err) {
        this.showToast(`Error anulando: ${err?.message || err}`, 'error');
      }
    });
    modal.backdrop.querySelector('#dr-delete').addEventListener('click', async () => {
      try {
        if (isPay) await this.odoo.deleteSupplierReceipt(receipt, 'delete');
        else await this.odoo.deleteCustomerReceipt(receipt, 'delete');
        this.showToast(`Recibo ${receipt.code} eliminado correctamente`, 'success');
        modal.close();
        if (onCompleted) await onCompleted();
      } catch (err) {
        this.showToast(`Error eliminando: ${err?.message || err}`, 'error');
      }
    });
  }
}
