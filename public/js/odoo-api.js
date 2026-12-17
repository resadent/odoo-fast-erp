// Capa de conexión transparente: Odoo 19 (JSON-RPC + API JSON-2) + FacturaScripts (API v3) + Modo Demo local
import {
  DEMO_CUSTOMERS,
  DEMO_PRODUCTS,
  DEMO_SALES_HISTORY,
  DEMO_PURCHASE_HISTORY,
  DEMO_PAYMENT_METHODS,
  DEMO_COMPANY,
  DEMO_DOCUMENTS,
  DEMO_USERS,
  DEMO_SUPPLIERS,
  DEMO_PURCHASE_DOCUMENTS,
  DEMO_CUSTOMER_RECEIPTS,
  DEMO_SUPPLIER_RECEIPTS,
  DOC_TYPES,
} from './demo-data.js';
import { FacturaScriptsAdapter } from './facturascripts-api.js';

const STORAGE_CONFIG_KEY = 'odoo_fasterp_config_v2';
const STORAGE_DOCS_KEY = 'odoo_fasterp_demo_docs_v1';
const STORAGE_SEQ_KEY = 'odoo_fasterp_demo_seq_v1';
const STORAGE_SIM_DOCS_KEY = 'odoo_fasterp_sim_docs_v1';
const STORAGE_SIM_SEQ_KEY = 'odoo_fasterp_sim_seq_v1';

export class OdooClient {
  constructor() {
    this.configIniPath = null;
    this.config = this.loadConfig();
    this.uid = null;
    this.serverVersion = null;
    this.verifactuStatus = { checked: false, installed: false, modules: [] };
    this.modelFieldsCache = new Map();
    this.cachedCustomers = null;
    this.cachedSuppliers = null;
    this.cachedProducts = null;
    this.cachedPricelists = [];
    this.cachedPaymentMethods = null;
    this.cachedSaleJournals = [];
    this.cachedTaxes = new Map();
    this.customerStatusCache = new Map();
    this._stockHydrating = false;
    this._preloadPromise = null;
    this._customersPromise = null;
    this._productsPromise = null;
    this.activeFastErpUser = null;
    this.companyInfo = { ...DEMO_COMPANY };
    this.demoCustomers = DEMO_CUSTOMERS.map((c) => ({ ...c }));
    this.demoSuppliers = DEMO_SUPPLIERS.map((s) => ({ ...s }));
    this.demoPurchaseDocs = DEMO_PURCHASE_DOCUMENTS.map((d) => ({ ...d, lines: (d.lines || []).map((l) => ({ ...l })) }));
    this.demoCustomerReceipts = DEMO_CUSTOMER_RECEIPTS.map((r) => ({ ...r }));
    this.demoSupplierReceipts = DEMO_SUPPLIER_RECEIPTS.map((r) => ({ ...r }));
    this.demoSalesHistory = [...DEMO_SALES_HISTORY];
    this.fs = new FacturaScriptsAdapter(this);
  }

  getDefaultConfig() {
    return {
      mode: 'demo', // 'demo' | 'odoo' | 'facturascripts'
      protocol: 'jsonrpc', // 'jsonrpc' (Usuario + Contraseña o API Key) | 'json2' (Odoo 19 Bearer API Key)
      odooUrl: 'http://localhost:8069',
      db: 'odoo-db',
      username: 'admin',
      apiKey: '',
      fsUrl: 'http://localhost:8000',
      fsApiKey: '',
      fsCodAlmacen: '',
      fsCodSerie: '',
      fsCodSerieSimplified: '',
      fsAutoEmitInvoice: true,
      simulationMode: false,
      useProxy: true,
      disableVerifactu: true, // Sin VeriFactu hasta 2028
      defaultCustomerCode: '000001',
      showKeystrokeHud: true,
      lastFastErpUser: 'admin',
      fastErpUsers: JSON.stringify(DEMO_USERS),
    };
  }

  parseConfigIni(text) {
    const defaults = this.getDefaultConfig();
    const boolKeys = new Set([
      'fsAutoEmitInvoice',
      'simulationMode',
      'useProxy',
      'disableVerifactu',
      'showKeystrokeHud',
    ]);
    const parsed = {};
    for (const rawLine of String(text || '').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith(';') || line.startsWith('#')) continue;
      if (line.startsWith('[') && line.endsWith(']')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      if (!(key in defaults)) continue;
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
        (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
      ) {
        val = val.slice(1, -1);
      }
      if (boolKeys.has(key)) {
        parsed[key] = ['true', '1', 'yes', 'si', 'on'].includes(val.toLowerCase());
      } else {
        parsed[key] = val;
      }
    }
    return parsed;
  }

  serializeConfigIni(cfg = this.config) {
    const clean = (v) => String(v ?? '').replace(/[\r\n]+/g, '');
    const b = (v) => (v ? 'true' : 'false');
    return [
      '# Configuracion FastERP (menu F12)',
      '',
      '[general]',
      `mode=${clean(cfg.mode)}`,
      `simulationMode=${b(cfg.simulationMode)}`,
      `useProxy=${b(cfg.useProxy)}`,
      `disableVerifactu=${b(cfg.disableVerifactu)}`,
      `defaultCustomerCode=${clean(cfg.defaultCustomerCode)}`,
      `showKeystrokeHud=${b(cfg.showKeystrokeHud)}`,
      '',
      '[odoo]',
      `protocol=${clean(cfg.protocol)}`,
      `odooUrl=${clean(cfg.odooUrl)}`,
      `db=${clean(cfg.db)}`,
      `username=${clean(cfg.username)}`,
      `apiKey=${clean(cfg.apiKey)}`,
      '',
      '[facturascripts]',
      `fsUrl=${clean(cfg.fsUrl)}`,
      `fsApiKey=${clean(cfg.fsApiKey)}`,
      `fsCodAlmacen=${clean(cfg.fsCodAlmacen)}`,
      `fsCodSerie=${clean(cfg.fsCodSerie)}`,
      `fsCodSerieSimplified=${clean(cfg.fsCodSerieSimplified)}`,
      `fsAutoEmitInvoice=${b(cfg.fsAutoEmitInvoice)}`,
      '',
      '[users]',
      `lastFastErpUser=${clean(cfg.lastFastErpUser)}`,
      `fastErpUsers=${clean(cfg.fastErpUsers)}`,
      '',
    ].join('\n');
  }

  async loadConfigFromIni() {
    if (this.isTauri()) {
      return this.invokeTauri('load_config_ini', {});
    }
    const res = await fetch('/api/config/ini', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async saveConfigToIni(cfg = this.config) {
    const content = this.serializeConfigIni(cfg);
    if (this.isTauri()) {
      const res = await this.invokeTauri('save_config_ini', { content });
      if (res?.path) this.configIniPath = res.path;
      return res;
    }
    const res = await fetch('/api/config/ini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data?.path) this.configIniPath = data.path;
    return data;
  }

  async initConfig() {
    try {
      const res = await this.loadConfigFromIni();
      if (res?.path) this.configIniPath = res.path;
      if (res?.exists) {
        const parsed = this.parseConfigIni(res.content);
        this.saveConfig({ ...this.getDefaultConfig(), ...parsed }, { persistIni: false });
      } else {
        await this.saveConfigToIni(this.config);
      }
    } catch (err) {
      console.warn('No se pudo cargar/inicializar config.ini, usando configuracion local:', err);
    }
    return this.config;
  }

  loadConfig() {
    const defaults = this.getDefaultConfig();
    try {
      const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
      if (raw) return { ...defaults, ...JSON.parse(raw) };
    } catch {}
    // Configuración por defecto para conectar con un servidor Odoo, FacturaScripts o Demo
    return defaults;
  }

  saveConfig(newConfig, { persistIni = true } = {}) {
    this.config = { ...this.config, ...newConfig };
    this.uid = null;
    this.serverVersion = null;
    this.verifactuStatus = { checked: false, installed: false, modules: [] };
    this.modelFieldsCache.clear();
    this.cachedCustomers = null;
    this.cachedProducts = null;
    this.cachedPricelists = [];
    this.cachedPaymentMethods = null;
    this.cachedSaleJournals = [];
    this.customerStatusCache.clear();
    this._preloadPromise = null;
    this._customersPromise = null;
    this._productsPromise = null;
    if (this.fs) this.fs.resetCaches();
    try {
      localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(this.config));
    } catch {}
    if (persistIni) {
      this.saveConfigToIni(this.config).catch((err) => {
        console.warn('No se pudo guardar config.ini:', err);
      });
    }
  }

  isOdoo() {
    return this.config.mode === 'odoo';
  }

  isFacturaScripts() {
    return this.config.mode === 'facturascripts';
  }

  isDemo() {
    return !this.isOdoo() && !this.isFacturaScripts();
  }

  isSimulation() {
    return !this.isDemo() && Boolean(this.config.simulationMode);
  }

  getFacturaScriptsDocFormats(typeId) {
    if (!this.isFacturaScripts()) return [];
    return this.fs.getDocFormatsForType(typeId);
  }

  async exportFacturaScriptsPdf(typeId, docId, formatId = null) {
    if (!this.isFacturaScripts()) {
      throw new Error('La exportación de PDF oficial solo está disponible en modo FacturaScripts.');
    }
    return this.fs.exportDocumentPdf(typeId, docId, formatId);
  }

  async emitFacturaScriptsInvoice(idfactura) {
    if (!this.isFacturaScripts() || this.isSimulation()) {
      throw new Error('Solo se pueden emitir facturas reales en modo FacturaScripts Live.');
    }
    return this.fs.emitFacturaCliente(idfactura);
  }

  isTauri() {
    return typeof window !== 'undefined' && Boolean(window.__TAURI__?.core?.invoke);
  }

  async invokeTauri(cmd, args) {
    try {
      return await window.__TAURI__.core.invoke(cmd, args);
    } catch (err) {
      if (err instanceof Error) throw err;
      throw new Error(typeof err === 'string' ? err : err?.message || String(err));
    }
  }

  async rawRpc(service, method, args) {
    // Dentro de Tauri: llamada nativa directa en Rust (sin proxy local ni CORS)
    if (this.isTauri()) {
      return this.invokeTauri('odoo_jsonrpc', {
        odooUrl: this.config.odooUrl,
        service,
        method,
        args,
      });
    }

    const endpoint = this.config.useProxy
      ? '/api/odoo/jsonrpc'
      : `${this.config.odooUrl.replace(/\/+$/, '')}/jsonrpc`;

    const payload = this.config.useProxy
      ? {
          odooUrl: this.config.odooUrl,
          id: Math.floor(Math.random() * 1000000),
          params: { service, method, args },
        }
      : {
          jsonrpc: '2.0',
          method: 'call',
          id: Math.floor(Math.random() * 1000000),
          params: { service, method, args },
        };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok || data.error) {
      const errMsg =
        data?.error?.data?.message ||
        data?.error?.message ||
        `HTTP ${res.status} al conectar con Odoo`;
      throw new Error(errMsg);
    }
    return data.result;
  }

  // Llamada nativa API JSON-2 de Odoo 19 (/json/2/<model>/<method>)
  async rawJson2(model, method, body = {}) {
    if (this.isTauri()) {
      return this.invokeTauri('odoo_json2', {
        odooUrl: this.config.odooUrl,
        db: this.config.db,
        apiKey: this.config.apiKey,
        model,
        method,
        body,
      });
    }

    const endpoint = this.config.useProxy
      ? '/api/odoo/json2'
      : `${this.config.odooUrl.replace(/\/+$/, '')}/json/2/${model}/${method}`;

    const fetchOpts = this.config.useProxy
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            odooUrl: this.config.odooUrl,
            db: this.config.db,
            apiKey: this.config.apiKey,
            model,
            method,
            body,
          }),
        }
      : {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `bearer ${this.config.apiKey}`,
            'X-Odoo-Database': this.config.db,
          },
          body: JSON.stringify(body),
        };

    const res = await fetch(endpoint, fetchOpts);
    const data = await res.json();
    if (!res.ok) {
      const errMsg = data?.message || data?.error?.message || `Odoo 19 JSON-2 HTTP ${res.status}`;
      throw new Error(errMsg);
    }
    return data;
  }

  async listDatabases(odooUrlOverride = null) {
    const prevUrl = this.config.odooUrl;
    if (odooUrlOverride) this.config.odooUrl = odooUrlOverride;
    try {
      const dbs = await this.rawRpc('db', 'list', []);
      return Array.isArray(dbs) ? dbs : [];
    } finally {
      this.config.odooUrl = prevUrl;
    }
  }

  async authenticate() {
    if (this.isDemo()) {
      this.uid = 1;
      this.serverVersion = 'Demo Local';
      this.verifactuStatus = { checked: true, installed: false, modules: [] };
      return { uid: 1, version: this.serverVersion, verifactu: this.verifactuStatus };
    }
    if (this.isFacturaScripts()) {
      return this.fs.authenticate();
    }

    // Obtener versión de Odoo
    let versionStr = 'Odoo 19';
    try {
      const versionInfo = await this.rawRpc('common', 'version', []);
      versionStr = versionInfo?.server_version || 'Odoo 19';
    } catch {}
    this.serverVersion = versionStr;

    if (this.config.protocol === 'json2') {
      if (!this.config.apiKey) {
        throw new Error('La API JSON-2 de Odoo 19 requiere una API Key (Preferencias → Seguridad de la cuenta → Claves API).');
      }
      // Verificar acceso leyendo el usuario actual o res.company
      const companies = await this.rawJson2('res.company', 'search_read', {
        domain: [],
        fields: ['id', 'name', 'vat', 'street', 'city', 'phone'],
        limit: 1,
      });
      this.uid = 1; // Autenticado por Bearer API Key
      this.applyCompanyInfo(companies?.[0]);
    } else {
      const uid = await this.rawRpc('common', 'authenticate', [
        this.config.db,
        this.config.username,
        this.config.apiKey,
        {},
      ]);
      if (!uid) {
        throw new Error('Credenciales inválidas en Odoo 19 (revisa BD "odoo-db", usuario y contraseña o API Key).');
      }
      this.uid = uid;
      try {
        const companies = await this.executeKw('res.company', 'search_read', [[]], {
          fields: ['id', 'name', 'vat', 'street', 'city', 'phone'],
          limit: 1,
        });
        this.applyCompanyInfo(companies?.[0]);
      } catch {}
    }

    // Comprobar estado de VeriFactu y cargar diarios de pago/venta en segundo plano
    await Promise.allSettled([
      this.checkVerifactuStatus(),
      this.loadOdooJournals(),
      this.loadOdooPricelists(),
    ]);

    // Precarga en segundo plano (clientes + catálogo rápido) para que F4 abra en 0 ms
    this.preloadCatalogs();

    return { uid: this.uid, version: this.serverVersion, verifactu: this.verifactuStatus };
  }

  preloadCatalogs() {
    if (this.isDemo() || this._preloadPromise) return this._preloadPromise;
    this._preloadPromise = Promise.allSettled([
      this.getCustomers(),
      this.getProducts(),
    ]).finally(() => {
      this._preloadPromise = null;
    });
    return this._preloadPromise;
  }

  applyCompanyInfo(c) {
    if (!c) return;
    this.companyInfo = {
      name: c.name || 'Odoo 19',
      vat: c.vat || '',
      address: c.street || '',
      city: c.city || '',
      phone: c.phone || '',
      warehouse: 'ALMACÉN PRINCIPAL',
      station: 'ODOO-19',
      user: (this.config.username || 'USUARIO').toUpperCase(),
      fiscalYear: String(new Date().getFullYear()),
    };
  }

  async ensureAuth() {
    if (!this.uid) await this.authenticate();
  }

  // Capa unificada que ejecuta contra JSON-RPC o JSON-2 de Odoo 19 de forma transparente
  async executeKw(model, method, args = [], kwargs = {}) {
    await this.ensureAuth();
    if (this.config.protocol === 'json2') {
      const body = { ...kwargs };
      if (method === 'search_read' && Array.isArray(args) && args.length > 0) {
        body.domain = args[0];
      } else if (method === 'create' && Array.isArray(args) && args.length > 0) {
        body.vals_list = Array.isArray(args[0]) ? args[0] : [args[0]];
      } else if (method === 'read' && Array.isArray(args) && args.length > 0) {
        body.ids = args[0];
      } else if (method === 'write' && Array.isArray(args) && args.length >= 2) {
        body.ids = args[0];
        body.vals = args[1];
      } else if (
        (method === 'action_post' ||
          method === 'action_confirm' ||
          method === 'button_validate' ||
          method === 'action_create_payments' ||
          method === 'create_invoices' ||
          method === 'action_quotation_sent') &&
        Array.isArray(args) &&
        args.length > 0
      ) {
        body.ids = args[0];
      } else if (method === 'fields_get' && Array.isArray(args) && args.length > 0) {
        body.allfields = args[0];
      }
      const res = await this.rawJson2(model, method, body);
      // En Odoo 19 JSON-2, create con vals_list devuelve [id]; normalizamos al primer id si se pasó un único dict
      if (method === 'create' && Array.isArray(res) && !Array.isArray(args[0])) {
        return res[0];
      }
      return res;
    }

    return this.rawRpc('object', 'execute_kw', [
      this.config.db,
      this.uid,
      this.config.apiKey,
      model,
      method,
      args,
      kwargs,
    ]);
  }

  // Consulta segura de campos existentes en Odoo 19 (evita errores si falta algún módulo opcional)
  async getAvailableFields(model, desiredFields) {
    if (this.modelFieldsCache.has(model)) {
      const existing = this.modelFieldsCache.get(model);
      return desiredFields.filter((f) => existing.has(f));
    }
    try {
      const meta = await this.executeKw(model, 'fields_get', [], { attributes: ['type'] });
      const fieldSet = new Set(Object.keys(meta || {}));
      this.modelFieldsCache.set(model, fieldSet);
      return desiredFields.filter((f) => fieldSet.has(f));
    } catch {
      return desiredFields;
    }
  }

  async checkVerifactuStatus() {
    try {
      const mods = await this.executeKw(
        'ir.module.module',
        'search_read',
        [[['name', 'ilike', 'verifactu'], ['state', '=', 'installed']]],
        { fields: ['name', 'shortdesc', 'state'] }
      );
      this.verifactuStatus = {
        checked: true,
        installed: Array.isArray(mods) && mods.length > 0,
        modules: (mods || []).map((m) => m.name),
      };
    } catch {
      this.verifactuStatus = { checked: false, installed: false, modules: [] };
    }
    return this.verifactuStatus;
  }

  async loadOdooJournals() {
    try {
      const journals = await this.executeKw(
        'account.journal',
        'search_read',
        [[['type', 'in', ['cash', 'bank', 'sale']]]],
        { fields: ['id', 'code', 'name', 'type'], order: 'sequence asc, id asc' }
      );
      this.cachedSaleJournals = journals.filter((j) => j.type === 'sale');
      const payJournals = journals.filter((j) => j.type === 'cash' || j.type === 'bank');
      if (payJournals.length > 0) {
        this.cachedPaymentMethods = [
          ...payJournals.map((j, idx) => ({
            id: `journal_${j.id}`,
            journalId: j.id,
            code: j.code || String(idx).padStart(3, '0'),
            name: j.name,
            type: j.type,
          })),
          { id: 'credit', journalId: null, code: 'CRD', name: 'CRÉDITO / PENDIENTE DE COBRO', type: 'credit' },
        ];
      }
    } catch {}
  }

  async loadOdooPricelists() {
    try {
      const pls = await this.executeKw(
        'product.pricelist',
        'search_read',
        [[['active', '=', true]]],
        { fields: ['id', 'name'], limit: 10 }
      );
      this.cachedPricelists = pls || [];
    } catch {
      this.cachedPricelists = [];
    }
  }

  _getSeqNumber(storageKey, docTypeId) {
    let seqs = { invoice: 1425, simplified: 5792, delivery: 860, order: 312, proforma: 89, quotation: 415 };
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) seqs = { ...seqs, ...JSON.parse(saved) };
    } catch {}
    return seqs[docTypeId] || 1;
  }

  _incrementSeqNumber(storageKey, docTypeId) {
    let seqs = { invoice: 1425, simplified: 5792, delivery: 860, order: 312, proforma: 89, quotation: 415 };
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) seqs = { ...seqs, ...JSON.parse(saved) };
    } catch {}
    seqs[docTypeId] = (seqs[docTypeId] || 1) + 1;
    try {
      localStorage.setItem(storageKey, JSON.stringify(seqs));
    } catch {}
    return seqs[docTypeId];
  }

  getNextDemoNumber(docTypeId) {
    return this._getSeqNumber(STORAGE_SEQ_KEY, docTypeId);
  }

  incrementDemoNumber(docTypeId) {
    return this._incrementSeqNumber(STORAGE_SEQ_KEY, docTypeId);
  }

  getNextSimNumber(docTypeId) {
    return this._getSeqNumber(STORAGE_SIM_SEQ_KEY, docTypeId);
  }

  incrementSimNumber(docTypeId) {
    return this._incrementSeqNumber(STORAGE_SIM_SEQ_KEY, docTypeId);
  }

  getSimulatedSavedDocuments() {
    try {
      const raw = localStorage.getItem(STORAGE_SIM_DOCS_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return [];
  }

  getPaymentMethods() {
    if (!this.isDemo() && this.cachedPaymentMethods && this.cachedPaymentMethods.length > 0) {
      return this.cachedPaymentMethods;
    }
    return DEMO_PAYMENT_METHODS;
  }

  async ensurePricelistsLoaded() {
    if (this.isDemo()) return this.getPricelists();
    if (this.isFacturaScripts()) {
      await this.fs.ensureTarifasLoaded();
      return this.getPricelists();
    }
    if (!this.cachedPricelists || this.cachedPricelists.length === 0) {
      await this.loadOdooPricelists();
    }
    return this.getPricelists();
  }

  getPricelists() {
    if (this.isDemo()) {
      const sample = DEMO_PRODUCTS[0]?.tariffs || [];
      return sample.map((t) => ({ id: t.id, name: t.name }));
    }
    if (this.cachedPricelists && this.cachedPricelists.length > 0) {
      return this.cachedPricelists.map((pl) => ({ id: pl.id, name: pl.name }));
    }
    const prodTariffs = this.cachedProducts?.[0]?.tariffs || [];
    if (prodTariffs.length > 0) {
      return prodTariffs.map((t) => ({ id: t.id, name: t.name }));
    }
    return [{ id: 'STD', name: 'Tarifa General' }];
  }

  async getCustomers(forceRefresh = false) {
    if (this.isDemo()) {
      return this.demoCustomers;
    }
    if (this.isFacturaScripts()) {
      return this.fs.getCustomers(forceRefresh);
    }
    if (this.cachedCustomers && !forceRefresh) return this.cachedCustomers;
    if (this._customersPromise && !forceRefresh) return this._customersPromise;

    this._customersPromise = (async () => {
      // Sin 'mobile' (eliminado en Odoo 19)
      const desired = [
        'id',
        'ref',
        'name',
        'commercial_company_name',
        'vat',
        'street',
        'city',
        'zip',
        'state_id',
        'phone',
        'email',
        'credit',
        'property_product_pricelist',
        'property_payment_term_id',
        'comment',
      ];
      const fields = await this.getAvailableFields('res.partner', desired);

      const BATCH_SIZE = 1000;
      const domain = [['active', '=', true], '|', ['parent_id', '=', false], ['type', 'in', ['contact', false]]];
      const allPartners = [];
      const seenIds = new Set();
      let offset = 0;

      while (true) {
        const batch = await this.executeKw(
          'res.partner',
          'search_read',
          [domain],
          { fields, order: 'name asc, id asc', limit: BATCH_SIZE, offset }
        );
        if (!Array.isArray(batch) || batch.length === 0) break;

        let addedInBatch = 0;
        for (const p of batch) {
          if (!seenIds.has(p.id)) {
            seenIds.add(p.id);
            allPartners.push(p);
            addedInBatch++;
          }
        }
        if (addedInBatch === 0 || batch.length < BATCH_SIZE) break;
        offset += BATCH_SIZE;
      }

      this.cachedCustomers = allPartners.map((p) => ({
        id: p.id,
        code: p.ref || String(p.id).padStart(6, '0'),
        name: p.name || '',
        commercialName: p.commercial_company_name || p.name || '',
        vat: p.vat || '',
        address: p.street || '',
        city: p.city || '',
        zip: p.zip || '',
        province: Array.isArray(p.state_id) ? p.state_id[1] : '',
        phone: p.phone || '',
        email: p.email || '',
        pricelistId: Array.isArray(p.property_product_pricelist) ? p.property_product_pricelist[0] : 1,
        pricelistName: Array.isArray(p.property_product_pricelist) ? p.property_product_pricelist[1] : 'Tarifa General',
        discount: 0,
        earlyPayDiscount: 0,
        paymentTerm: Array.isArray(p.property_payment_term_id) ? p.property_payment_term_id[1] : 'Contado',
        balance: Number(p.credit || 0),
        pendingDeliveryTotal: 0,
        pendingDeliveryCount: 0,
        lastDeliveryDate: '-',
        notes: (p.comment || '').replace(/<[^>]+>/g, '').trim(),
        active: true,
      }));
      return this.cachedCustomers;
    })().finally(() => {
      this._customersPromise = null;
    });

    return this._customersPromise;
  }

  async getCustomerStatus(customer) {
    if (this.isDemo()) {
      return {
        balance: customer.balance || 0,
        pendingDeliveryTotal: customer.pendingDeliveryTotal || 0,
        pendingDeliveryCount: customer.pendingDeliveryCount || 0,
        lastDeliveryDate: customer.lastDeliveryDate || '-',
      };
    }
    if (this.isFacturaScripts()) {
      return this.fs.getCustomerStatus(customer);
    }
    const cached = this.customerStatusCache.get(customer.id);
    if (cached && Date.now() - cached.ts < 60000) {
      return cached.data;
    }
    try {
      const openOrders = await this.executeKw(
        'sale.order',
        'search_read',
        [[['partner_id', '=', customer.id], ['invoice_status', '=', 'to invoice']]],
        { fields: ['amount_total', 'date_order'], order: 'date_order desc', limit: 50 }
      );
      const total = openOrders.reduce((s, o) => s + Number(o.amount_total || 0), 0);
      const data = {
        balance: customer.balance || 0,
        pendingDeliveryTotal: total,
        pendingDeliveryCount: openOrders.length,
        lastDeliveryDate: openOrders[0]?.date_order?.slice(0, 10) || '-',
      };
      this.customerStatusCache.set(customer.id, { ts: Date.now(), data });
      return data;
    } catch {
      return {
        balance: customer.balance || 0,
        pendingDeliveryTotal: 0,
        pendingDeliveryCount: 0,
        lastDeliveryDate: '-',
      };
    }
  }

  async getProducts(forceRefresh = false) {
    if (this.isDemo()) {
      return DEMO_PRODUCTS;
    }
    if (this.isFacturaScripts()) {
      return this.fs.getProducts(forceRefresh);
    }
    if (this.cachedProducts && !forceRefresh) return this.cachedProducts;
    if (this._productsPromise && !forceRefresh) return this._productsPromise;

    this._productsPromise = (async () => {
      // Cargar impuestos de venta
      try {
        const taxes = await this.executeKw(
          'account.tax',
          'search_read',
          [[['type_tax_use', '=', 'sale']]],
          { fields: ['id', 'amount', 'name'] }
        );
        this.cachedTaxes.clear();
        for (const t of taxes) {
          this.cachedTaxes.set(t.id, Number(t.amount || 21));
        }
      } catch {}

      // Cargar reglas de tarifas reales (product.pricelist.item) si existen (paginado)
      const rulesByTmpl = new Map();
      const globalRules = [];
      try {
        if (this.cachedPricelists.length > 0) {
          const plIds = this.cachedPricelists.map((pl) => pl.id);
          const itemBatchSize = 1000;
          let itemOffset = 0;
          while (true) {
            const items = await this.executeKw(
              'product.pricelist.item',
              'search_read',
              [[['pricelist_id', 'in', plIds]]],
              {
                fields: ['pricelist_id', 'applied_on', 'product_tmpl_id', 'compute_price', 'fixed_price', 'percent_price'],
                order: 'id asc',
                limit: itemBatchSize,
                offset: itemOffset,
              }
            );
            if (!Array.isArray(items) || items.length === 0) break;
            for (const it of items) {
              const plId = Array.isArray(it.pricelist_id) ? it.pricelist_id[0] : null;
              if (!plId) continue;
              if (it.applied_on === '3_global') {
                globalRules.push({ plId, ...it });
              } else if (Array.isArray(it.product_tmpl_id)) {
                const tid = it.product_tmpl_id[0];
                if (!rulesByTmpl.has(tid)) rulesByTmpl.set(tid, []);
                rulesByTmpl.get(tid).push({ plId, ...it });
              }
            }
            if (items.length < itemBatchSize) break;
            itemOffset += itemBatchSize;
          }
        }
      } catch {}

      // Fase 1 ultrarrápida: NO pedimos qty_available/virtual_available aquí (evita cálculo lento de stock en 1000+ productos)
      const desired = [
        'id',
        'product_tmpl_id',
        'default_code',
        'name',
        'barcode',
        'list_price',
        'standard_price',
        'categ_id',
        'uom_id',
        'taxes_id',
      ];
      const fields = await this.getAvailableFields('product.product', desired);

      const BATCH_SIZE = 1000;
      const domain = [['sale_ok', '=', true], ['active', '=', true]];
      const allProducts = [];
      const seenIds = new Set();
      let offset = 0;

      while (true) {
        const batch = await this.executeKw(
          'product.product',
          'search_read',
          [domain],
          { fields, order: 'default_code asc, name asc, id asc', limit: BATCH_SIZE, offset }
        );
        if (!Array.isArray(batch) || batch.length === 0) break;

        let addedInBatch = 0;
        for (const p of batch) {
          if (!seenIds.has(p.id)) {
            seenIds.add(p.id);
            allProducts.push(p);
            addedInBatch++;
          }
        }
        if (addedInBatch === 0 || batch.length < BATCH_SIZE) break;
        offset += BATCH_SIZE;
      }

      this.cachedProducts = allProducts.map((p) => {
        const firstTaxId = Array.isArray(p.taxes_id) && p.taxes_id.length > 0 ? p.taxes_id[0] : null;
        const taxRate = firstTaxId && this.cachedTaxes.has(firstTaxId) ? this.cachedTaxes.get(firstTaxId) : 21;
        const basePrice = Number(p.list_price || 0);
        const cost = Number(p.standard_price || 0);
        const tmplId = Array.isArray(p.product_tmpl_id) ? p.product_tmpl_id[0] : null;
        const prodRules = tmplId ? rulesByTmpl.get(tmplId) || [] : [];

        const tariffs =
          this.cachedPricelists.length > 0
            ? this.cachedPricelists.map((pl) => {
                const rule =
                  prodRules.find((r) => r.plId === pl.id) ||
                  globalRules.find((r) => r.plId === pl.id);
                let price = basePrice;
                let dto = 0;
                if (rule) {
                  if (rule.compute_price === 'fixed') {
                    price = Number(rule.fixed_price || basePrice);
                    dto = basePrice > 0 ? Math.max(0, ((basePrice - price) / basePrice) * 100) : 0;
                  } else if (rule.compute_price === 'percentage') {
                    dto = Number(rule.percent_price || 0);
                    price = Number((basePrice * (1 - dto / 100)).toFixed(2));
                  }
                }
                return { id: pl.id, name: pl.name, dto: Number(dto.toFixed(2)), price };
              })
            : [{ id: 1, name: 'Tarifa General', dto: 0, price: basePrice }];

        return {
          id: p.id,
          code: p.default_code || String(p.id),
          name: p.name || '',
          barcode: p.barcode || '',
          category: Array.isArray(p.categ_id) ? p.categ_id[1] : 'General',
          supplier: '-',
          uom: Array.isArray(p.uom_id) ? p.uom_id[1] : 'Ud',
          taxRate,
          taxIds: Array.isArray(p.taxes_id) ? p.taxes_id : [],
          cost,
          lastPurchasePrice: cost,
          avgPurchasePrice: cost,
          price: basePrice,
          stock: null,
          virtualStock: null,
          tariffs,
        };
      });

      // Fase 2 en segundo plano: hidratar stock real sin bloquear F4
      this.hydrateProductStockInBackground();
      return this.cachedProducts;
    })().finally(() => {
      this._productsPromise = null;
    });

    return this._productsPromise;
  }

  async hydrateProductStockInBackground() {
    if (this.isFacturaScripts()) {
      return this.fs.hydrateProductStockInBackground();
    }
    if (this.isDemo() || this._stockHydrating || !this.cachedProducts || this.cachedProducts.length === 0) return;
    this._stockHydrating = true;
    try {
      const stockFields = await this.getAvailableFields('product.product', ['id', 'qty_available', 'virtual_available']);
      if (!stockFields.includes('qty_available')) return;
      const byId = new Map(this.cachedProducts.map((p) => [p.id, p]));
      const ids = this.cachedProducts.map((p) => p.id);
      const batchSize = 250;
      for (let i = 0; i < ids.length; i += batchSize) {
        const chunk = ids.slice(i, i + batchSize);
        const rows = await this.executeKw('product.product', 'read', [chunk], { fields: stockFields });
        for (const r of rows || []) {
          const target = byId.get(r.id);
          if (target) {
            target.stock = Number(r.qty_available ?? 0);
            target.virtualStock = Number(r.virtual_available ?? 0);
          }
        }
      }
    } catch {
      // Si no tiene módulo de stock o falla en background, se mantiene sin bloquear
    } finally {
      this._stockHydrating = false;
    }
  }

  async getProductSalesHistory(productId, customerId = null) {
    if (this.isDemo()) {
      const targetProd = String(productId ?? '').trim();
      const targetCust = customerId != null ? String(customerId).trim() : null;
      return this.demoSalesHistory
        .filter((h) => {
          const prodMatch =
            String(h.productId ?? '').trim() === targetProd ||
            String(h.productCode ?? '').trim().toLowerCase() === targetProd.toLowerCase();
          if (!prodMatch) return false;
          if (!targetCust) return true;
          return (
            String(h.customerId ?? '').trim() === targetCust ||
            String(h.customerCode ?? '').trim() === targetCust
          );
        })
        .sort((a, b) => b.date.localeCompare(a.date));
    }
    if (this.isFacturaScripts()) {
      return this.fs.getProductSalesHistory(productId, customerId);
    }

    const domain = [
      ['product_id', '=', productId],
      ['move_id.move_type', 'in', ['out_invoice', 'out_refund']],
      ['move_id.state', '=', 'posted'],
    ];
    if (customerId) domain.push(['partner_id', '=', customerId]);

    try {
      const lines = await this.executeKw('account.move.line', 'search_read', [domain], {
        fields: ['date', 'move_id', 'partner_id', 'product_id', 'quantity', 'price_unit', 'discount'],
        order: 'date desc',
        limit: 40,
      });
      if (lines.length > 0) {
        return lines.map((l) => ({
          id: l.id,
          sourceModel: 'account.move',
          sourceId: Array.isArray(l.move_id) ? l.move_id[0] : null,
          date: l.date || '',
          docType: 'Factura',
          docNum: Array.isArray(l.move_id) ? l.move_id[1] : '',
          customerId: Array.isArray(l.partner_id) ? l.partner_id[0] : null,
          customerName: Array.isArray(l.partner_id) ? l.partner_id[1] : '',
          productId,
          productName: Array.isArray(l.product_id) ? l.product_id[1] : '',
          qty: Number(l.quantity || 0),
          price: Number(l.price_unit || 0),
          discount: Number(l.discount || 0),
        }));
      }
    } catch {}

    const soDomain = [['product_id', '=', productId], ['state', 'in', ['sale', 'done']]];
    if (customerId) soDomain.push(['order_partner_id', '=', customerId]);
    try {
      const sol = await this.executeKw('sale.order.line', 'search_read', [soDomain], {
        fields: ['create_date', 'order_id', 'order_partner_id', 'product_uom_qty', 'price_unit', 'discount'],
        order: 'id desc',
        limit: 40,
      });
      return sol.map((l) => ({
        id: l.id,
        sourceModel: 'sale.order',
        sourceId: Array.isArray(l.order_id) ? l.order_id[0] : null,
        date: (l.create_date || '').slice(0, 10),
        docType: 'Pedido',
        docNum: Array.isArray(l.order_id) ? l.order_id[1] : '',
        customerId: Array.isArray(l.order_partner_id) ? l.order_partner_id[0] : null,
        customerName: Array.isArray(l.order_partner_id) ? l.order_partner_id[1] : '',
        productId,
        qty: Number(l.product_uom_qty || 0),
        price: Number(l.price_unit || 0),
        discount: Number(l.discount || 0),
      }));
    } catch {
      return [];
    }
  }

  async getProductPurchaseHistory(productId) {
    if (this.isDemo()) {
      return DEMO_PURCHASE_HISTORY.filter((h) => h.productId === productId).sort((a, b) =>
        b.date.localeCompare(a.date)
      );
    }
    if (this.isFacturaScripts()) {
      return this.fs.getProductPurchaseHistory(productId);
    }

    try {
      const pol = await this.executeKw(
        'purchase.order.line',
        'search_read',
        [[['product_id', '=', productId], ['state', 'in', ['purchase', 'done']]]],
        {
          fields: ['date_planned', 'order_id', 'partner_id', 'product_qty', 'price_unit', 'discount'],
          order: 'id desc',
          limit: 30,
        }
      );
      return pol.map((l) => ({
        id: l.id,
        sourceModel: 'purchase.order',
        sourceId: Array.isArray(l.order_id) ? l.order_id[0] : null,
        docType: 'Pedido Compra',
        date: (l.date_planned || '').slice(0, 10),
        docNum: Array.isArray(l.order_id) ? l.order_id[1] : '',
        supplier: Array.isArray(l.partner_id) ? l.partner_id[1] : '',
        productId,
        qty: Number(l.product_qty || 0),
        price: Number(l.price_unit || 0),
        discount: Number(l.discount || 0),
      }));
    } catch {
      try {
        const aml = await this.executeKw(
          'account.move.line',
          'search_read',
          [[['product_id', '=', productId], ['move_id.move_type', '=', 'in_invoice'], ['move_id.state', '=', 'posted']]],
          {
            fields: ['date', 'move_id', 'partner_id', 'quantity', 'price_unit', 'discount'],
            order: 'date desc',
            limit: 30,
          }
        );
        return aml.map((l) => ({
          id: l.id,
          sourceModel: 'account.move',
          sourceId: Array.isArray(l.move_id) ? l.move_id[0] : null,
          docType: 'Factura Compra',
          date: l.date || '',
          docNum: Array.isArray(l.move_id) ? l.move_id[1] : '',
          supplier: Array.isArray(l.partner_id) ? l.partner_id[1] : '',
          productId,
          qty: Number(l.quantity || 0),
          price: Number(l.price_unit || 0),
          discount: Number(l.discount || 0),
        }));
      } catch {
        return [];
      }
    }
  }

  computeEffectiveDiscount(lineDto, globalDto, earlyPayDto) {
    const l = 1 - (Number(lineDto) || 0) / 100;
    const g = 1 - (Number(globalDto) || 0) / 100;
    const e = 1 - (Number(earlyPayDto) || 0) / 100;
    return Math.round(100 * (1 - l * g * e) * 10000) / 10000;
  }

  buildShippingLine(shippingCost, isOrderLine) {
    const amount = Number(shippingCost) || 0;
    if (amount <= 0) return null;
    const vals = {
      product_id: false,
      name: 'Gastos de envío / Portes',
      price_unit: amount,
      discount: 0,
    };
    if (isOrderLine) vals.product_uom_qty = 1;
    else vals.quantity = 1;
    return [0, 0, vals];
  }

  async validatePickingsForOrder(orderId) {
    try {
      const pickings = await this.executeKw(
        'stock.picking',
        'search_read',
        [[['sale_id', '=', orderId], ['state', 'not in', ['done', 'cancel']]]],
        { fields: ['id', 'move_ids'] }
      );
      for (const p of pickings || []) {
        if (Array.isArray(p.move_ids) && p.move_ids.length > 0) {
          try {
            const moves = await this.executeKw('stock.move', 'read', [p.move_ids], {
              fields: ['id', 'product_uom_qty'],
            });
            for (const m of moves || []) {
              try {
                await this.executeKw('stock.move', 'write', [[m.id], { quantity: m.product_uom_qty }]);
              } catch {}
            }
          } catch {}
        }
        await this.executeKw(
          'stock.picking',
          'button_validate',
          [[p.id]],
          { context: { skip_backorder: true, skip_sms: true } }
        );
      }
    } catch (pickErr) {
      console.warn('Validación automática de albarán omitida:', pickErr);
    }
  }

  async registerAdvancePayment(doc, orderRef, paymentInfo) {
    const amt = Number(paymentInfo?.delivered || 0);
    if (amt <= 0 || paymentInfo?.method?.type === 'credit') return null;

    const avail = await this.getAvailableFields('account.payment', [
      'payment_type',
      'partner_type',
      'partner_id',
      'amount',
      'date',
      'memo',
      'ref',
      'journal_id',
    ]);
    const payVals = {};
    if (avail.includes('payment_type')) payVals.payment_type = 'inbound';
    if (avail.includes('partner_type')) payVals.partner_type = 'customer';
    if (avail.includes('partner_id')) payVals.partner_id = doc.customer.id;
    if (avail.includes('amount')) payVals.amount = amt;
    if (avail.includes('date')) payVals.date = doc.date;
    const label = `Entrega a cuenta ${orderRef} (${paymentInfo.method?.name || ''})`.trim();
    if (avail.includes('memo')) payVals.memo = label;
    else if (avail.includes('ref')) payVals.ref = label;
    if (avail.includes('journal_id') && paymentInfo.method?.journalId) {
      payVals.journal_id = paymentInfo.method.journalId;
    }

    const payId = await this.executeKw('account.payment', 'create', [payVals]);
    await this.executeKw('account.payment', 'action_post', [[payId]]);
    return payId;
  }

  async saveDocument(doc, totals, paymentInfo = null) {
    if (this.isDemo()) {
      const num = this.getNextDemoNumber(doc.type.id);
      this.incrementDemoNumber(doc.type.id);
      const docRef = `${doc.serie}/${String(num).padStart(4, '0')}`;
      const record = {
        id: Date.now(),
        ref: docRef,
        typeId: doc.type.id,
        typeLabel: doc.type.label,
        date: doc.date,
        deliveryDate: doc.deliveryDate,
        customer: doc.customer,
        lines: doc.lines.filter((l) => l.productId || l.code),
        totals,
        paymentInfo,
        notes: doc.notes,
        contact: doc.contact,
        clientOrderRef: doc.clientOrderRef,
        shippingAddress: doc.shippingAddress,
        globalDiscount: doc.globalDiscount,
        earlyPayDiscount: doc.earlyPayDiscount,
        shippingCost: doc.shippingCost,
        savedAt: new Date().toISOString(),
        odooSynced: false,
      };

      const docs = this.getDemoSavedDocuments();
      docs.unshift(record);
      try {
        localStorage.setItem(STORAGE_DOCS_KEY, JSON.stringify(docs.slice(0, 100)));
      } catch {}

      for (const l of record.lines) {
        if (l.productId) {
          this.demoSalesHistory.unshift({
            id: Date.now() + Math.random(),
            date: doc.date,
            docType: doc.type.label,
            docNum: docRef,
            customerId: doc.customer.id,
            customerCode: doc.customer.code,
            customerName: doc.customer.name,
            productId: l.productId,
            productCode: l.code,
            productName: l.description,
            qty: l.qty,
            price: l.price,
            discount: l.discount,
            cost: l.cost,
          });
        }
      }
      return { id: record.id, ref: docRef, model: `DEMO (${doc.type.odooModel})`, record };
    }

    if (this.isSimulation()) {
      const validLines = doc.lines.filter((l) => l.productId || l.code || l.description);
      const num = this.getNextSimNumber(doc.type.id);
      this.incrementSimNumber(doc.type.id);
      const docRef = `SIM/${doc.type.label.toUpperCase()}/${String(num).padStart(4, '0')}`;
      const record = {
        id: Date.now(),
        ref: docRef,
        typeId: doc.type.id,
        typeLabel: `[SIM] ${doc.type.label}`,
        date: doc.date,
        deliveryDate: doc.deliveryDate,
        customer: doc.customer,
        lines: validLines,
        totals,
        paymentInfo,
        notes: doc.notes,
        contact: doc.contact,
        clientOrderRef: doc.clientOrderRef,
        shippingAddress: doc.shippingAddress,
        globalDiscount: doc.globalDiscount,
        earlyPayDiscount: doc.earlyPayDiscount,
        shippingCost: doc.shippingCost,
        savedAt: new Date().toISOString(),
        simulated: true,
        odooSynced: false,
      };

      const docs = this.getSimulatedSavedDocuments();
      docs.unshift(record);
      try {
        localStorage.setItem(STORAGE_SIM_DOCS_KEY, JSON.stringify(docs.slice(0, 100)));
      } catch {}

      const targetModel = this.isFacturaScripts() ? doc.type.fsModel || doc.type.odooModel : doc.type.odooModel;
      return {
        id: record.id,
        ref: docRef,
        model: `SIMULACIÓN (${targetModel})`,
        simulated: true,
        record,
      };
    }

    if (this.isFacturaScripts()) {
      return this.fs.saveDocument(doc, totals, paymentInfo);
    }

    // MODO ODOO 19 LIVE (sin VeriFactu: facturación estándar + baja real de stock)
    const validLines = doc.lines.filter((l) => l.productId || l.description);
    const isInvoiceDoc = doc.type.id === 'invoice' || doc.type.id === 'simplified';

    const buildOrderLine = (l, includeCost) => {
      const vals = {
        product_id: l.productId || false,
        name: l.description,
        product_uom_qty: l.qty,
        price_unit: l.price,
        discount: this.computeEffectiveDiscount(l.discount, doc.globalDiscount, doc.earlyPayDiscount),
      };
      if (includeCost && typeof l.cost === 'number') {
        vals.purchase_price = l.cost;
      }
      return [0, 0, vals];
    };

    const discountNotes = [];
    if (Number(doc.globalDiscount) > 0) discountNotes.push(`Dto. comercial ${doc.globalDiscount}%`);
    if (Number(doc.earlyPayDiscount) > 0) discountNotes.push(`Dto. p. pago ${doc.earlyPayDiscount}%`);
    const baseNote = [doc.notes, discountNotes.length > 0 ? `[${discountNotes.join(' · ')}]` : '']
      .filter(Boolean)
      .join('\n');

    const createSaleOrder = async (includeCost, extraRef = null) => {
      const orderLines = validLines.map((l) => buildOrderLine(l, includeCost));
      const shipLine = this.buildShippingLine(doc.shippingCost, true);
      if (shipLine) orderLines.push(shipLine);

      const orderVals = {
        partner_id: doc.customer.id,
        date_order: `${doc.date} 12:00:00`,
        client_order_ref: extraRef !== null ? extraRef : doc.clientOrderRef || false,
        note: baseNote || false,
        order_line: orderLines,
      };
      return this.executeKw('sale.order', 'create', [orderVals]);
    };

    if (isInvoiceDoc) {
      const costNotes = validLines
        .filter((l) => l.costModified)
        .map((l) => `${l.code}: coste=${l.cost.toFixed(2)}€, margen=${(l.subtotal - l.cost * l.qty).toFixed(2)}€`)
        .join(' | ');
      const narration = [baseNote, costNotes ? `[Costes modificados: ${costNotes}]` : '']
        .filter(Boolean)
        .join('\n');

      const fsJournal =
        doc.type.id === 'simplified' && this.cachedSaleJournals.length > 1
          ? this.cachedSaleJournals.find((j) => /fs|simpl|tpv|tick/i.test(`${j.code} ${j.name}`))
          : null;
      const moveAvail = await this.getAvailableFields('account.move', ['l10n_es_is_simplified']);

      let moveId = null;

      // Flujo completo: sale.order -> confirmar -> validar albarán (baja stock) -> crear factura
      try {
        let orderId;
        try {
          orderId = await createSaleOrder(true);
        } catch {
          orderId = await createSaleOrder(false);
        }
        await this.executeKw('sale.order', 'action_confirm', [[orderId]]);
        await this.validatePickingsForOrder(orderId);

        const invWizId = await this.executeKw(
          'sale.advance.payment.inv',
          'create',
          [{ advance_payment_method: 'delivered' }],
          { context: { active_model: 'sale.order', active_ids: [orderId] } }
        );
        await this.executeKw('sale.advance.payment.inv', 'create_invoices', [[invWizId]]);
        const [soData] = await this.executeKw('sale.order', 'read', [[orderId]], { fields: ['invoice_ids'] });
        if (Array.isArray(soData?.invoice_ids) && soData.invoice_ids.length > 0) {
          moveId = soData.invoice_ids[0];
        }
      } catch (soErr) {
        console.warn('Flujo pedido->albarán->factura no disponible, creando factura directa:', soErr);
      }

      if (moveId) {
        const patchVals = {
          invoice_date: doc.date,
          ref: doc.clientOrderRef || (doc.type.id === 'simplified' ? 'Factura Simplificada (Mostrador)' : false),
          narration: narration || false,
        };
        if (fsJournal) patchVals.journal_id = fsJournal.id;
        if (doc.type.id === 'simplified' && moveAvail.includes('l10n_es_is_simplified')) {
          patchVals.l10n_es_is_simplified = true;
        }
        try {
          await this.executeKw('account.move', 'write', [[moveId], patchVals]);
        } catch {}
      } else {
        // Fallback: factura directa si el módulo sale no está instalado o no generó invoice_ids
        const invLines = validLines.map((l) => [
          0,
          0,
          {
            product_id: l.productId || false,
            name: l.description,
            quantity: l.qty,
            price_unit: l.price,
            discount: this.computeEffectiveDiscount(l.discount, doc.globalDiscount, doc.earlyPayDiscount),
          },
        ]);
        const shipInv = this.buildShippingLine(doc.shippingCost, false);
        if (shipInv) invLines.push(shipInv);

        const moveVals = {
          move_type: 'out_invoice',
          partner_id: doc.customer.id,
          invoice_date: doc.date,
          ref: doc.clientOrderRef || (doc.type.id === 'simplified' ? 'Factura Simplificada (Mostrador)' : false),
          narration: narration || false,
          invoice_line_ids: invLines,
        };
        if (fsJournal) moveVals.journal_id = fsJournal.id;
        if (doc.type.id === 'simplified' && moveAvail.includes('l10n_es_is_simplified')) {
          moveVals.l10n_es_is_simplified = true;
        }
        moveId = await this.executeKw('account.move', 'create', [moveVals]);
      }

      await this.executeKw('account.move', 'action_post', [[moveId]]);

      // Registrar cobro en el diario real de Odoo 19
      if (paymentInfo && paymentInfo.delivered > 0 && paymentInfo.method?.type !== 'credit') {
        try {
          const payAmt = Math.min(paymentInfo.delivered, totals.grandTotal);
          const wizVals = {
            amount: payAmt,
            payment_date: doc.date,
            communication: `Cobro ${paymentInfo.method?.name || ''}`,
          };
          if (paymentInfo.method?.journalId) {
            wizVals.journal_id = paymentInfo.method.journalId;
          }
          const wizardId = await this.executeKw(
            'account.payment.register',
            'create',
            [wizVals],
            { context: { active_model: 'account.move', active_ids: [moveId] } }
          );
          await this.executeKw('account.payment.register', 'action_create_payments', [[wizardId]]);
        } catch (payErr) {
          console.warn('Factura publicada en Odoo 19; aviso al registrar pago:', payErr);
        }
      }

      const [created] = await this.executeKw('account.move', 'read', [[moveId]], { fields: ['name'] });
      return {
        id: moveId,
        ref: created?.name || `INV/${moveId}`,
        model: 'Odoo 19 account.move',
        record: { ...doc, id: moveId, ref: created?.name || `INV/${moveId}`, totals, paymentInfo, lines: validLines },
      };
    }

    // Presupuesto / Proforma / Pedido / Albarán -> sale.order
    const refOverride = doc.type.id === 'proforma' ? doc.clientOrderRef || 'PROFORMA' : null;
    let orderId;
    try {
      orderId = await createSaleOrder(true, refOverride);
    } catch {
      orderId = await createSaleOrder(false, refOverride);
    }

    if (doc.type.id === 'proforma') {
      try {
        await this.executeKw('sale.order', 'action_quotation_sent', [[orderId]]);
      } catch {}
    }

    if (doc.type.id === 'order' || doc.type.id === 'delivery') {
      await this.executeKw('sale.order', 'action_confirm', [[orderId]]);
    }

    if (doc.type.id === 'delivery') {
      await this.validatePickingsForOrder(orderId);
    }

    const [created] = await this.executeKw('sale.order', 'read', [[orderId]], { fields: ['name'] });
    const orderRef = created?.name || `SO/${orderId}`;

    // Entrega a cuenta en Pedido o Albarán
    if (
      (doc.type.id === 'order' || doc.type.id === 'delivery') &&
      paymentInfo &&
      paymentInfo.delivered > 0 &&
      paymentInfo.method?.type !== 'credit'
    ) {
      try {
        await this.registerAdvancePayment(doc, orderRef, paymentInfo);
      } catch (advErr) {
        console.warn('Documento guardado en Odoo 19; aviso al registrar entrega a cuenta:', advErr);
      }
    }

    return {
      id: orderId,
      ref: orderRef,
      model: 'Odoo 19 sale.order',
      record: { ...doc, id: orderId, ref: orderRef, totals, paymentInfo, lines: validLines },
    };
  }

  getDemoSavedDocuments() {
    try {
      const raw = localStorage.getItem(STORAGE_DOCS_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return [];
  }

  async getRecentDocuments() {
    if (this.isDemo()) {
      return this.getDemoSavedDocuments();
    }
    const simDocs = this.isSimulation() ? this.getSimulatedSavedDocuments() : [];
    if (this.isFacturaScripts()) {
      let liveDocs = [];
      try {
        liveDocs = await this.fs.getRecentDocuments();
      } catch {}
      return simDocs.length > 0 ? [...simDocs, ...liveDocs] : liveDocs;
    }
    const results = [];
    try {
      const moves = await this.executeKw(
        'account.move',
        'search_read',
        [[['move_type', '=', 'out_invoice']]],
        { fields: ['id', 'name', 'invoice_date', 'partner_id', 'amount_total', 'state'], order: 'id desc', limit: 25 }
      );
      for (const m of moves) {
        results.push({
          id: m.id,
          ref: m.name,
          typeLabel: 'Factura',
          date: m.invoice_date || '',
          customer: { name: Array.isArray(m.partner_id) ? m.partner_id[1] : '' },
          totals: { grandTotal: Number(m.amount_total || 0) },
          state: m.state,
        });
      }
    } catch {}
    try {
      const orders = await this.executeKw('sale.order', 'search_read', [[]], {
        fields: ['id', 'name', 'date_order', 'partner_id', 'amount_total', 'state'],
        order: 'id desc',
        limit: 25,
      });
      for (const o of orders) {
        results.push({
          id: o.id,
          ref: o.name,
          typeLabel: o.state === 'draft' ? 'Presupuesto' : 'Pedido/Alb.',
          date: (o.date_order || '').slice(0, 10),
          customer: { name: Array.isArray(o.partner_id) ? o.partner_id[1] : '' },
          totals: { grandTotal: Number(o.amount_total || 0) },
          state: o.state,
        });
      }
    } catch {}
    const liveResults = results.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    return simDocs.length > 0 ? [...simDocs, ...liveResults] : liveResults;
  }

  _normalizeFiscalYear(val) {
    const clean = String(val ?? '').trim();
    if (!clean) return '';
    if (/^\d{4}$/.test(clean)) return clean;
    if (/^\d{2}$/.test(clean)) return `20${clean}`;
    return clean;
  }

  _splitRefSerieNumber(ref, fallbackSerie = '', fallbackNumber = '') {
    const raw = String(ref || '').trim();
    if (!raw) return { serie: fallbackSerie, number: fallbackNumber };
    const lastSlash = raw.lastIndexOf('/');
    if (lastSlash > 0) {
      return {
        serie: fallbackSerie || raw.slice(0, lastSlash),
        number: fallbackNumber || raw.slice(lastSlash + 1),
      };
    }
    return { serie: fallbackSerie || raw, number: fallbackNumber || raw };
  }

  _normalizeLocalSavedDoc(d, fallbackIdx = 0) {
    const typeMap = {
      delivery: 'delivery_unbilled',
      invoice: 'invoice',
      simplified: 'simplified',
      order: 'order',
      proforma: 'proforma',
      quotation: 'quotation',
    };
    const labelMap = {
      delivery_unbilled: 'Albarán no facturado',
      delivery_billed: 'Albarán facturado',
      invoice: 'Factura',
      order: 'Pedido',
      proforma: 'Proforma',
      quotation: 'Presupuesto',
      simplified: 'Factura simplificada',
    };
    const typeId = typeMap[d.typeId] || d.typeId || 'invoice';
    const { serie, number } = this._splitRefSerieNumber(d.ref, d.serie, d.number);
    const date = d.date || '';
    return {
      id: d.id ?? `local-${fallbackIdx}`,
      ref: d.ref || '',
      serie,
      number,
      typeId,
      typeLabel: labelMap[typeId] || d.typeLabel || typeId,
      date,
      fiscalYear: d.fiscalYear || date.slice(0, 4),
      customer: d.customer ? { id: d.customer.id, code: d.customer.code, name: d.customer.name } : null,
      state: d.simulated ? 'Simulación' : d.state || 'Guardado',
      totals: d.totals || { grandTotal: 0 },
      lines: Array.isArray(d.lines) ? d.lines : [],
      sourceModel: 'local',
    };
  }

  _matchesCopyFilters(docItem, filters = {}) {
    const types = Array.isArray(filters.docTypes) ? filters.docTypes : [];
    if (types.length > 0 && !types.includes(docItem.typeId)) return false;

    const yFrom = this._normalizeFiscalYear(filters.yearFrom);
    const yTo = this._normalizeFiscalYear(filters.yearTo);
    const docYear = String(docItem.fiscalYear || (docItem.date || '').slice(0, 4) || '');
    if (yFrom && docYear && docYear < yFrom) return false;
    if (yTo && docYear && docYear > yTo) return false;

    const serieFilter = String(filters.serie || '').trim().toLowerCase();
    if (serieFilter) {
      const docSerie = String(docItem.serie || '').toLowerCase();
      const docRef = String(docItem.ref || '').toLowerCase();
      if (!docSerie.includes(serieFilter) && !docRef.includes(serieFilter)) return false;
    }

    const numFilter = String(filters.number || '').trim().toLowerCase();
    if (numFilter) {
      const docNum = String(docItem.number || '').toLowerCase();
      const docRef = String(docItem.ref || '').toLowerCase();
      if (!docNum.includes(numFilter) && !docRef.includes(numFilter)) return false;
    }

    const dateFilter = String(filters.date || '').trim();
    if (dateFilter && String(docItem.date || '') !== dateFilter) return false;

    const custCodeFilter = String(filters.customerCode || '').trim().toLowerCase();
    if (filters.customerId != null && String(filters.customerId) !== '') {
      const idMatch = docItem.customer?.id != null && String(docItem.customer.id) === String(filters.customerId);
      const codeMatch =
        custCodeFilter && String(docItem.customer?.code || '').toLowerCase() === custCodeFilter;
      if (!idMatch && !codeMatch) return false;
    } else if (custCodeFilter) {
      const code = String(docItem.customer?.code || '').toLowerCase();
      const name = String(docItem.customer?.name || '').toLowerCase();
      if (!code.includes(custCodeFilter) && !name.includes(custCodeFilter)) return false;
    }

    return true;
  }

  async searchDocumentsForCopy(filters = {}) {
    const types = Array.isArray(filters.docTypes) ? filters.docTypes : [];
    if (types.length === 0) return [];

    if (this.isDemo()) {
      const saved = this.getDemoSavedDocuments().map((d, i) => this._normalizeLocalSavedDoc(d, i));
      const all = [...saved, ...DEMO_DOCUMENTS.map((d) => ({ ...d, sourceModel: 'local' }))];
      return all
        .filter((d) => this._matchesCopyFilters(d, filters))
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    }

    const simDocs = this.isSimulation()
      ? this.getSimulatedSavedDocuments().map((d, i) => this._normalizeLocalSavedDoc(d, i))
      : [];

    if (this.isFacturaScripts()) {
      const liveDocs = await this.fs.searchDocumentsForCopy(filters);
      const filteredSim = simDocs.filter((d) => this._matchesCopyFilters(d, filters));
      return [...filteredSim, ...liveDocs].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    }

    // Modo Odoo Live
    const results = [];
    const yFrom = this._normalizeFiscalYear(filters.yearFrom);
    const yTo = this._normalizeFiscalYear(filters.yearTo);
    const dateFilter = String(filters.date || '').trim();

    let resolvedPartnerId = filters.customerId != null && String(filters.customerId) !== '' ? Number(filters.customerId) : null;
    if (!resolvedPartnerId && filters.customerCode) {
      const custs = this.cachedCustomers || (await this.getCustomers().catch(() => []));
      const q = String(filters.customerCode).trim().toLowerCase();
      const exact = custs.find((c) => String(c.code || '').toLowerCase() === q);
      if (exact) resolvedPartnerId = Number(exact.id);
    }

    const wantInvoices = types.includes('invoice') || types.includes('simplified');
    if (wantInvoices) {
      try {
        const domain = [['move_type', '=', 'out_invoice']];
        if (dateFilter) domain.push(['invoice_date', '=', dateFilter]);
        else {
          if (/^\d{4}$/.test(yFrom)) domain.push(['invoice_date', '>=', `${yFrom}-01-01`]);
          if (/^\d{4}$/.test(yTo)) domain.push(['invoice_date', '<=', `${yTo}-12-31`]);
        }
        if (resolvedPartnerId) domain.push(['partner_id', '=', resolvedPartnerId]);

        const fields = await this.getAvailableFields('account.move', [
          'id',
          'name',
          'ref',
          'invoice_date',
          'partner_id',
          'amount_total',
          'state',
          'l10n_es_is_simplified',
        ]);
        const moves = await this.executeKw('account.move', 'search_read', [domain], {
          fields,
          order: 'invoice_date desc, id desc',
          limit: 80,
        });
        const partnerById = new Map((this.cachedCustomers || []).map((c) => [c.id, c]));
        for (const m of moves || []) {
          const isSimp = Boolean(m.l10n_es_is_simplified) || /simpl|tpv/i.test(`${m.name || ''} ${m.ref || ''}`);
          const typeId = isSimp ? 'simplified' : 'invoice';
          if (!types.includes(typeId)) continue;
          const pId = Array.isArray(m.partner_id) ? m.partner_id[0] : null;
          const pName = Array.isArray(m.partner_id) ? m.partner_id[1] : '';
          const cachedC = pId ? partnerById.get(pId) : null;
          const { serie, number } = this._splitRefSerieNumber(m.name);
          results.push({
            id: `move-${m.id}`,
            sourceId: m.id,
            sourceModel: 'account.move',
            ref: m.name || `INV/${m.id}`,
            serie,
            number,
            typeId,
            typeLabel: isSimp ? 'Factura simplificada' : 'Factura',
            date: m.invoice_date || '',
            fiscalYear: (m.invoice_date || '').slice(0, 4),
            customer: { id: pId, code: cachedC?.code || (pId ? String(pId).padStart(6, '0') : ''), name: pName },
            state: m.state === 'posted' ? 'Publicada' : m.state || 'Borrador',
            totals: { grandTotal: Number(m.amount_total || 0) },
          });
        }
      } catch {}
    }

    const saleOrderTypes = ['delivery_unbilled', 'delivery_billed', 'order', 'proforma', 'quotation'];
    if (saleOrderTypes.some((t) => types.includes(t))) {
      try {
        const domain = [];
        if (dateFilter) {
          domain.push(['date_order', '>=', `${dateFilter} 00:00:00`]);
          domain.push(['date_order', '<=', `${dateFilter} 23:59:59`]);
        } else {
          if (/^\d{4}$/.test(yFrom)) domain.push(['date_order', '>=', `${yFrom}-01-01 00:00:00`]);
          if (/^\d{4}$/.test(yTo)) domain.push(['date_order', '<=', `${yTo}-12-31 23:59:59`]);
        }
        if (resolvedPartnerId) domain.push(['partner_id', '=', resolvedPartnerId]);

        const fields = await this.getAvailableFields('sale.order', [
          'id',
          'name',
          'date_order',
          'partner_id',
          'amount_total',
          'state',
          'invoice_status',
          'client_order_ref',
        ]);
        const orders = await this.executeKw('sale.order', 'search_read', [domain], {
          fields,
          order: 'date_order desc, id desc',
          limit: 100,
        });
        const partnerById = new Map((this.cachedCustomers || []).map((c) => [c.id, c]));
        for (const o of orders || []) {
          let matchedType = null;
          let matchedLabel = '';
          const isProforma = /proforma/i.test(o.client_order_ref || '');
          if (types.includes('delivery_unbilled') && (o.state === 'sale' || o.state === 'done') && o.invoice_status === 'to invoice') {
            matchedType = 'delivery_unbilled';
            matchedLabel = 'Albarán no facturado';
          } else if (types.includes('delivery_billed') && (o.state === 'sale' || o.state === 'done') && o.invoice_status === 'invoiced') {
            matchedType = 'delivery_billed';
            matchedLabel = 'Albarán facturado';
          } else if (types.includes('order') && (o.state === 'sale' || o.state === 'done')) {
            matchedType = 'order';
            matchedLabel = 'Pedido';
          } else if (types.includes('proforma') && isProforma) {
            matchedType = 'proforma';
            matchedLabel = 'Proforma';
          } else if (types.includes('quotation') && (o.state === 'draft' || o.state === 'sent')) {
            matchedType = 'quotation';
            matchedLabel = 'Presupuesto';
          }
          if (!matchedType) continue;

          const pId = Array.isArray(o.partner_id) ? o.partner_id[0] : null;
          const pName = Array.isArray(o.partner_id) ? o.partner_id[1] : '';
          const cachedC = pId ? partnerById.get(pId) : null;
          const date = (o.date_order || '').slice(0, 10);
          const { serie, number } = this._splitRefSerieNumber(o.name);
          results.push({
            id: `so-${o.id}`,
            sourceId: o.id,
            sourceModel: 'sale.order',
            ref: o.name || `SO/${o.id}`,
            serie,
            number,
            typeId: matchedType,
            typeLabel: matchedLabel,
            date,
            fiscalYear: date.slice(0, 4),
            customer: { id: pId, code: cachedC?.code || (pId ? String(pId).padStart(6, '0') : ''), name: pName },
            state: o.invoice_status === 'to invoice' ? 'Pendiente facturar' : o.invoice_status === 'invoiced' ? 'Facturado' : o.state || '',
            totals: { grandTotal: Number(o.amount_total || 0) },
          });
        }
      } catch {}
    }

    const filteredSim = simDocs.filter((d) => this._matchesCopyFilters(d, filters));
    const filteredLive = results.filter((d) => this._matchesCopyFilters(d, filters));
    return [...filteredSim, ...filteredLive].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  async getDocumentLinesForCopy(docSummary) {
    if (!docSummary) return [];
    if (Array.isArray(docSummary.lines)) {
      const products = this.isDemo() ? DEMO_PRODUCTS : this.cachedProducts || [];
      const byId = new Map(products.map((p) => [String(p.id), p]));
      const byCode = new Map(products.map((p) => [String(p.code || '').toLowerCase(), p]));
      return docSummary.lines.map((l) => {
        const prod =
          (l.productId != null && byId.get(String(l.productId))) ||
          (l.code && byCode.get(String(l.code).toLowerCase())) ||
          null;
        const qty = Number(l.qty ?? 1) || 1;
        const price = Number(l.price ?? 0);
        const discount = Number(l.discount ?? 0);
        const subtotal = Math.round(qty * price * (1 - discount / 100) * 100) / 100;
        return {
          productId: l.productId ?? prod?.id ?? null,
          code: l.code || prod?.code || '',
          description: l.description || prod?.name || '',
          qty,
          price,
          discount,
          taxRate: Number(l.taxRate ?? prod?.taxRate ?? 21),
          codimpuesto: l.codimpuesto || prod?.codimpuesto || null,
          cost: Number(l.cost ?? prod?.cost ?? 0),
          stock: l.stock !== undefined && l.stock !== null ? l.stock : (prod?.stock ?? null),
          subtotal,
        };
      });
    }

    if (this.isFacturaScripts()) {
      return this.fs.getDocumentLinesForCopy(docSummary);
    }

    const products = this.cachedProducts || (await this.getProducts().catch(() => []));
    const byId = new Map((products || []).map((p) => [Number(p.id), p]));

    if (docSummary.sourceModel === 'account.move') {
      let lines = [];
      try {
        lines = await this.executeKw(
          'account.move.line',
          'search_read',
          [[['move_id', '=', docSummary.sourceId], ['display_type', '=', 'product']]],
          { fields: ['id', 'product_id', 'name', 'quantity', 'price_unit', 'discount', 'price_subtotal', 'tax_ids'], order: 'sequence asc, id asc' }
        );
      } catch {
        lines = await this.executeKw(
          'account.move.line',
          'search_read',
          [[['move_id', '=', docSummary.sourceId], ['product_id', '!=', false]]],
          { fields: ['id', 'product_id', 'name', 'quantity', 'price_unit', 'discount', 'price_subtotal', 'tax_ids'], order: 'id asc' }
        );
      }
      return (lines || []).map((l) => {
        const prodId = Array.isArray(l.product_id) ? l.product_id[0] : null;
        const prod = prodId ? byId.get(prodId) : null;
        const firstTaxId = Array.isArray(l.tax_ids) && l.tax_ids.length > 0 ? l.tax_ids[0] : null;
        const taxRate = (firstTaxId && this.cachedTaxes.get(firstTaxId)) ?? prod?.taxRate ?? 21;
        const qty = Number(l.quantity || 1);
        const price = Number(l.price_unit || 0);
        const discount = Number(l.discount || 0);
        return {
          productId: prodId,
          code: prod?.code || (prodId ? String(prodId) : ''),
          description: l.name || prod?.name || '',
          qty,
          price,
          discount,
          taxRate,
          cost: Number(prod?.cost || 0),
          stock: prod?.stock ?? null,
          subtotal: Math.round(qty * price * (1 - discount / 100) * 100) / 100,
        };
      });
    }

    if (docSummary.sourceModel === 'sale.order') {
      const lines = await this.executeKw(
        'sale.order.line',
        'search_read',
        [[['order_id', '=', docSummary.sourceId], ['display_type', '=', false]]],
        { fields: ['id', 'product_id', 'name', 'product_uom_qty', 'price_unit', 'discount', 'price_subtotal', 'tax_id'], order: 'sequence asc, id asc' }
      );
      return (lines || []).map((l) => {
        const prodId = Array.isArray(l.product_id) ? l.product_id[0] : null;
        const prod = prodId ? byId.get(prodId) : null;
        const firstTaxId = Array.isArray(l.tax_id) && l.tax_id.length > 0 ? l.tax_id[0] : null;
        const taxRate = (firstTaxId && this.cachedTaxes.get(firstTaxId)) ?? prod?.taxRate ?? 21;
        const qty = Number(l.product_uom_qty || 1);
        const price = Number(l.price_unit || 0);
        const discount = Number(l.discount || 0);
        return {
          productId: prodId,
          code: prod?.code || (prodId ? String(prodId) : ''),
          description: l.name || prod?.name || '',
          qty,
          price,
          discount,
          taxRate,
          cost: Number(prod?.cost || 0),
          stock: prod?.stock ?? null,
          subtotal: Math.round(qty * price * (1 - discount / 100) * 100) / 100,
        };
      });
    }

    return [];
  }

  async getFullDocumentForPreview(row) {
    if (!row) return null;

    if (this.isFacturaScripts()) {
      return this.fs.getFullDocumentForPreview(row);
    }

    if (this.isDemo()) {
      const targetNum = String(row.docNum || '').trim();
      const targetUpper = targetNum.toUpperCase();
      const targetParts = targetUpper.split('/').filter(Boolean);
      const matchedPurch = this.demoPurchaseDocs.find((d) => String(d.ref || d.docNum || '').trim().toUpperCase() === targetUpper);
      if (matchedPurch) {
        return {
          ref: matchedPurch.ref,
          docType: matchedPurch.docType || 'Factura Compra',
          isPurchase: true,
          date: matchedPurch.date || row.date || '',
          partyLabel: 'Proveedor',
          partyCode: matchedPurch.supplierCode || '',
          partyName: matchedPurch.supplier || row.supplier || '-',
          partyVat: '',
          state: matchedPurch.state || (matchedPurch.paid ? 'Pagada' : 'Pendiente'),
          notes: matchedPurch.notes || '',
          lines: (matchedPurch.lines || []).map((l) => ({ ...l })),
          netBase: Number(matchedPurch.netBase || 0),
          totalVat: Number(matchedPurch.totalVat || 0),
          grandTotal: Number(matchedPurch.grandTotal || 0),
        };
      }
      const saved = this.getDemoSavedDocuments().map((d, i) => this._normalizeLocalSavedDoc(d, i));
      const allDocs = [...saved, ...DEMO_DOCUMENTS];

      const matchedDoc = allDocs.find((d) => {
        const ref = String(d.ref || '').trim().toUpperCase();
        if (!ref || !targetUpper) return false;
        if (ref === targetUpper) return true;
        if (targetParts.length >= 2) {
          const refParts = ref.split('/').filter(Boolean);
          const sameLast = refParts[refParts.length - 1] === targetParts[targetParts.length - 1];
          const samePrefix = targetParts.some((p) => p.length >= 2 && isNaN(p) && refParts.includes(p));
          if (sameLast && samePrefix) return true;
        }
        return false;
      });

      if (matchedDoc) {
        const prodById = new Map(DEMO_PRODUCTS.map((p) => [p.id, p]));
        const lines = (matchedDoc.lines || []).map((l) => {
          const prod = prodById.get(l.productId);
          const qty = Number(l.qty || 0);
          const price = Number(l.price || 0);
          const discount = Number(l.discount || 0);
          const taxRate = Number(l.taxRate ?? prod?.taxRate ?? 21);
          const subtotal = l.subtotal !== undefined
            ? Number(l.subtotal)
            : +(qty * price * (1 - discount / 100)).toFixed(2);
          return {
            code: l.code || prod?.code || String(l.productId || ''),
            description: l.description || prod?.name || '',
            qty,
            price,
            discount,
            taxRate,
            subtotal,
          };
        });
        const netBase = +lines.reduce((acc, l) => acc + l.subtotal, 0).toFixed(2);
        const totalVat = +lines.reduce((acc, l) => acc + l.subtotal * (l.taxRate / 100), 0).toFixed(2);
        const grandTotal = matchedDoc.totals?.grandTotal !== undefined
          ? Number(matchedDoc.totals.grandTotal)
          : +(netBase + totalVat).toFixed(2);
        const custObj = DEMO_CUSTOMERS.find((c) => c.id === matchedDoc.customer?.id || c.code === matchedDoc.customer?.code);

        return {
          ref: matchedDoc.ref,
          docType: row.docType || matchedDoc.typeLabel || 'Documento',
          isPurchase: false,
          date: matchedDoc.date || row.date || '',
          partyLabel: 'Cliente',
          partyCode: matchedDoc.customer?.code || custObj?.code || '',
          partyName: matchedDoc.customer?.name || custObj?.name || row.customerName || '',
          partyVat: matchedDoc.customer?.vat || custObj?.vat || '',
          state: matchedDoc.state || '',
          notes: matchedDoc.notes || '',
          lines,
          netBase,
          totalVat,
          grandTotal,
        };
      }

      const isPurchase = row.supplier !== undefined || String(row.docType || '').toLowerCase().includes('compra');
      const prodById = new Map(DEMO_PRODUCTS.map((p) => [p.id, p]));
      const sourceList = isPurchase ? DEMO_PURCHASE_HISTORY : this.demoSalesHistory;
      const sameDocRows = sourceList.filter((h) => String(h.docNum || '').trim() === targetNum);
      const effectiveRows = sameDocRows.length > 0 ? sameDocRows : [row];

      const lines = effectiveRows.map((h) => {
        const prod = prodById.get(h.productId);
        const qty = Number(h.qty || 0);
        const price = Number(h.price || 0);
        const discount = Number(h.discount || 0);
        const taxRate = Number(prod?.taxRate ?? 21);
        const subtotal = +(qty * price * (1 - discount / 100)).toFixed(2);
        return {
          code: prod?.code || String(h.productId || ''),
          description: h.productName || prod?.name || `Artículo ${h.productId}`,
          qty,
          price,
          discount,
          taxRate,
          subtotal,
        };
      });
      const netBase = +lines.reduce((acc, l) => acc + l.subtotal, 0).toFixed(2);
      const totalVat = +lines.reduce((acc, l) => acc + l.subtotal * (l.taxRate / 100), 0).toFixed(2);
      const grandTotal = +(netBase + totalVat).toFixed(2);
      const custObj = !isPurchase ? DEMO_CUSTOMERS.find((c) => c.id === row.customerId) : null;

      return {
        ref: targetNum || 'Documento',
        docType: row.docType || (isPurchase ? 'Factura Compra' : 'Documento'),
        isPurchase,
        date: row.date || '',
        partyLabel: isPurchase ? 'Proveedor' : 'Cliente',
        partyCode: custObj?.code || '',
        partyName: isPurchase ? (row.supplier || '-') : (row.customerName || custObj?.name || '-'),
        partyVat: custObj?.vat || '',
        state: 'Contabilizado',
        notes: '',
        lines,
        netBase,
        totalVat,
        grandTotal,
      };
    }

    // Modo Odoo Live
    const prods = this.cachedProducts || (await this.getProducts().catch(() => []));
    const byId = new Map(prods.map((p) => [p.id, p]));
    if (!this.cachedTaxes || this.cachedTaxes.size === 0) {
      await this.loadTaxes().catch(() => {});
    }

    let model = row.sourceModel;
    if (!model) {
      const dt = String(row.docType || '').toLowerCase();
      if (dt.includes('pedido') && (dt.includes('compra') || row.supplier !== undefined)) model = 'purchase.order';
      else if (dt.includes('pedido')) model = 'sale.order';
      else model = 'account.move';
    }

    let sourceId = Number(row.sourceId || 0);
    if (!sourceId && row.docNum) {
      const found = await this.executeKw(model, 'search_read', [[['name', '=', row.docNum]]], { fields: ['id'], limit: 1 }).catch(() => []);
      if (Array.isArray(found) && found.length > 0) sourceId = found[0].id;
    }
    if (!sourceId) return null;

    if (model === 'account.move') {
      const recs = await this.executeKw('account.move', 'search_read', [[['id', '=', sourceId]]], {
        fields: ['name', 'move_type', 'invoice_date', 'date', 'partner_id', 'state', 'amount_untaxed', 'amount_tax', 'amount_total', 'narration'],
        limit: 1,
      }).catch(() => []);
      const hdr = recs?.[0];
      if (!hdr) return null;
      const isPurchase = hdr.move_type === 'in_invoice' || hdr.move_type === 'in_refund';
      const linesRaw = await this.executeKw(
        'account.move.line',
        'search_read',
        [[['move_id', '=', sourceId], ['display_type', '=', 'product']]],
        { fields: ['product_id', 'name', 'quantity', 'price_unit', 'discount', 'price_subtotal', 'tax_ids'], order: 'sequence asc, id asc' }
      ).catch(() => []);
      const lines = (linesRaw || []).map((l) => {
        const prodId = Array.isArray(l.product_id) ? l.product_id[0] : null;
        const prod = prodId ? byId.get(prodId) : null;
        const firstTaxId = Array.isArray(l.tax_ids) && l.tax_ids.length > 0 ? l.tax_ids[0] : null;
        const taxRate = (firstTaxId && this.cachedTaxes.get(firstTaxId)) ?? prod?.taxRate ?? 21;
        const qty = Number(l.quantity || 0);
        const price = Number(l.price_unit || 0);
        const discount = Number(l.discount || 0);
        const subtotal = l.price_subtotal !== undefined ? Number(l.price_subtotal) : +(qty * price * (1 - discount / 100)).toFixed(2);
        return {
          code: prod?.code || (prodId ? String(prodId) : ''),
          description: l.name || prod?.name || '',
          qty,
          price,
          discount,
          taxRate,
          subtotal,
        };
      });
      return {
        ref: hdr.name || row.docNum,
        docType: row.docType || (isPurchase ? 'Factura Compra' : 'Factura'),
        isPurchase,
        date: hdr.invoice_date || hdr.date || row.date || '',
        partyLabel: isPurchase ? 'Proveedor' : 'Cliente',
        partyCode: '',
        partyName: Array.isArray(hdr.partner_id) ? hdr.partner_id[1] : (row.customerName || row.supplier || ''),
        partyVat: '',
        state: hdr.state === 'posted' ? 'Contabilizada' : hdr.state || '',
        notes: hdr.narration || '',
        lines,
        netBase: Number(hdr.amount_untaxed || 0),
        totalVat: Number(hdr.amount_tax || 0),
        grandTotal: Number(hdr.amount_total || 0),
      };
    }

    if (model === 'sale.order') {
      const recs = await this.executeKw('sale.order', 'search_read', [[['id', '=', sourceId]]], {
        fields: ['name', 'date_order', 'partner_id', 'state', 'amount_untaxed', 'amount_tax', 'amount_total', 'note'],
        limit: 1,
      }).catch(() => []);
      const hdr = recs?.[0];
      if (!hdr) return null;
      const linesRaw = await this.executeKw(
        'sale.order.line',
        'search_read',
        [[['order_id', '=', sourceId], ['display_type', '=', false]]],
        { fields: ['product_id', 'name', 'product_uom_qty', 'price_unit', 'discount', 'price_subtotal', 'tax_id'], order: 'sequence asc, id asc' }
      ).catch(() => []);
      const lines = (linesRaw || []).map((l) => {
        const prodId = Array.isArray(l.product_id) ? l.product_id[0] : null;
        const prod = prodId ? byId.get(prodId) : null;
        const firstTaxId = Array.isArray(l.tax_id) && l.tax_id.length > 0 ? l.tax_id[0] : null;
        const taxRate = (firstTaxId && this.cachedTaxes.get(firstTaxId)) ?? prod?.taxRate ?? 21;
        const qty = Number(l.product_uom_qty || 0);
        const price = Number(l.price_unit || 0);
        const discount = Number(l.discount || 0);
        const subtotal = l.price_subtotal !== undefined ? Number(l.price_subtotal) : +(qty * price * (1 - discount / 100)).toFixed(2);
        return {
          code: prod?.code || (prodId ? String(prodId) : ''),
          description: l.name || prod?.name || '',
          qty,
          price,
          discount,
          taxRate,
          subtotal,
        };
      });
      return {
        ref: hdr.name || row.docNum,
        docType: row.docType || 'Pedido',
        isPurchase: false,
        date: (hdr.date_order || row.date || '').slice(0, 10),
        partyLabel: 'Cliente',
        partyCode: '',
        partyName: Array.isArray(hdr.partner_id) ? hdr.partner_id[1] : (row.customerName || ''),
        partyVat: '',
        state: hdr.state || '',
        notes: hdr.note || '',
        lines,
        netBase: Number(hdr.amount_untaxed || 0),
        totalVat: Number(hdr.amount_tax || 0),
        grandTotal: Number(hdr.amount_total || 0),
      };
    }

    if (model === 'purchase.order') {
      const recs = await this.executeKw('purchase.order', 'search_read', [[['id', '=', sourceId]]], {
        fields: ['name', 'date_order', 'partner_id', 'state', 'amount_untaxed', 'amount_tax', 'amount_total', 'notes'],
        limit: 1,
      }).catch(() => []);
      const hdr = recs?.[0];
      if (!hdr) return null;
      const linesRaw = await this.executeKw(
        'purchase.order.line',
        'search_read',
        [[['order_id', '=', sourceId], ['display_type', '=', false]]],
        { fields: ['product_id', 'name', 'product_qty', 'price_unit', 'discount', 'price_subtotal', 'taxes_id'], order: 'sequence asc, id asc' }
      ).catch(() => []);
      const lines = (linesRaw || []).map((l) => {
        const prodId = Array.isArray(l.product_id) ? l.product_id[0] : null;
        const prod = prodId ? byId.get(prodId) : null;
        const firstTaxId = Array.isArray(l.taxes_id) && l.taxes_id.length > 0 ? l.taxes_id[0] : null;
        const taxRate = (firstTaxId && this.cachedTaxes.get(firstTaxId)) ?? prod?.taxRate ?? 21;
        const qty = Number(l.product_qty || 0);
        const price = Number(l.price_unit || 0);
        const discount = Number(l.discount || 0);
        const subtotal = l.price_subtotal !== undefined ? Number(l.price_subtotal) : +(qty * price * (1 - discount / 100)).toFixed(2);
        return {
          code: prod?.code || (prodId ? String(prodId) : ''),
          description: l.name || prod?.name || '',
          qty,
          price,
          discount,
          taxRate,
          subtotal,
        };
      });
      return {
        ref: hdr.name || row.docNum,
        docType: row.docType || 'Pedido Compra',
        isPurchase: true,
        date: (hdr.date_order || row.date || '').slice(0, 10),
        partyLabel: 'Proveedor',
        partyCode: '',
        partyName: Array.isArray(hdr.partner_id) ? hdr.partner_id[1] : (row.supplier || ''),
        partyVat: '',
        state: hdr.state || '',
        notes: hdr.notes || '',
        lines,
        netBase: Number(hdr.amount_untaxed || 0),
        totalVat: Number(hdr.amount_tax || 0),
        grandTotal: Number(hdr.amount_total || 0),
      };
    }

    return null;
  }

  // ===== USUARIOS FASTERP & MÓDULOS AMPLIADOS =====

  getLocalFastErpUsers() {
    try {
      const parsed = JSON.parse(this.config.fastErpUsers || '[]');
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((u) => ({
          username: String(u.username || '').trim(),
          name: String(u.name || u.username || '').trim(),
          role: String(u.role || 'Operador').trim(),
          pin: String(u.pin ?? ''),
          source: 'local',
        })).filter((u) => u.username);
      }
    } catch {}
    return DEMO_USERS.map((u) => ({ ...u, source: 'local' }));
  }

  async getFastErpUsers() {
    const localUsers = this.getLocalFastErpUsers();
    if (!this.isFacturaScripts()) return localUsers;
    try {
      const fsUsers = await this.fs.getUsers();
      const merged = [...localUsers];
      const seen = new Set(localUsers.map((u) => u.username.toLowerCase()));
      for (const u of fsUsers) {
        if (!seen.has(u.username.toLowerCase())) {
          seen.add(u.username.toLowerCase());
          merged.push(u);
        }
      }
      return merged;
    } catch {
      return localUsers;
    }
  }

  async saveFastErpUsers(users) {
    const cleanList = (users || [])
      .map((u) => ({
        username: String(u.username || '').trim(),
        name: String(u.name || u.username || '').trim(),
        role: String(u.role || 'Operador').trim(),
        pin: String(u.pin ?? ''),
      }))
      .filter((u) => u.username);
    this.config.fastErpUsers = JSON.stringify(cleanList.length > 0 ? cleanList : DEMO_USERS);
    await this.saveConfig(this.config);
    return cleanList;
  }

  async setActiveFastErpUser(user) {
    this.activeFastErpUser = user || null;
    if (user) {
      this.companyInfo.user = user.name || user.username;
      if (this.config.lastFastErpUser !== user.username) {
        this.config.lastFastErpUser = user.username;
        Promise.resolve(this.saveConfig(this.config)).catch(() => {});
      }
    }
  }

  async saveCustomer(data) {
    if (this.isDemo()) {
      const existingIdx = data.isEdit
        ? this.demoCustomers.findIndex((c) => String(c.code) === String(data.code) || String(c.id) === String(data.id))
        : -1;
      if (existingIdx >= 0) {
        this.demoCustomers[existingIdx] = {
          ...this.demoCustomers[existingIdx],
          name: data.name || this.demoCustomers[existingIdx].name,
          commercialName: data.commercialName || data.name || this.demoCustomers[existingIdx].commercialName,
          vat: data.vat ?? this.demoCustomers[existingIdx].vat,
          address: data.address ?? this.demoCustomers[existingIdx].address,
          city: data.city ?? this.demoCustomers[existingIdx].city,
          phone: data.phone ?? this.demoCustomers[existingIdx].phone,
          email: data.email ?? this.demoCustomers[existingIdx].email,
          paymentTerm: data.paymentTerm || this.demoCustomers[existingIdx].paymentTerm,
          notes: data.notes ?? this.demoCustomers[existingIdx].notes,
        };
        return this.demoCustomers[existingIdx];
      }
      const nextId = Math.max(0, ...this.demoCustomers.map((c) => Number(c.id) || 0)) + 1;
      const newCode = data.code || String(2300 + nextId).padStart(6, '0');
      const created = {
        id: nextId,
        code: newCode,
        name: data.name || `Cliente ${newCode}`,
        commercialName: data.commercialName || data.name || '',
        vat: data.vat || '',
        address: data.address || '',
        city: data.city || '',
        zip: data.zip || '',
        province: data.province || '',
        phone: data.phone || '',
        email: data.email || '',
        pricelistId: data.pricelistId || 1,
        pricelistName: data.pricelistName || 'Tarifa 1 (General)',
        discount: Number(data.discount || 0),
        earlyPayDiscount: 0,
        paymentTerm: data.paymentTerm || 'Contado',
        balance: 0,
        pendingDeliveryTotal: 0,
        pendingDeliveryCount: 0,
        lastDeliveryDate: '-',
        notes: data.notes || '',
        active: true,
      };
      this.demoCustomers.unshift(created);
      return created;
    }

    if (this.isFacturaScripts()) {
      return this.fs.saveCustomer(data);
    }

    // Odoo Live
    const vals = {
      name: data.name || '',
      vat: data.vat || false,
      phone: data.phone || false,
      email: data.email || false,
      street: data.address || false,
      city: data.city || false,
      comment: data.notes || false,
      customer_rank: 1,
    };
    if (data.code) vals.ref = data.code;
    if (data.isEdit && data.id) {
      await this.executeKw('res.partner', 'write', [[Number(data.id)], vals]);
    } else {
      await this.executeKw('res.partner', 'create', [vals]);
    }
    this.cachedCustomers = null;
    return vals;
  }

  async getSuppliers(forceRefresh = false) {
    if (this.isDemo()) {
      return this.demoSuppliers;
    }
    if (this.isFacturaScripts()) {
      return this.fs.getSuppliers(forceRefresh);
    }
    if (!forceRefresh && this.cachedSuppliers) return this.cachedSuppliers;
    try {
      const partners = await this.executeKw(
        'res.partner',
        'search_read',
        [[['supplier_rank', '>', 0]]],
        { fields: ['id', 'ref', 'name', 'vat', 'street', 'city', 'zip', 'phone', 'email', 'comment', 'credit'], limit: 500, order: 'name asc' }
      );
      this.cachedSuppliers = (partners || []).map((p) => ({
        id: p.id,
        code: p.ref || String(p.id),
        codproveedor: p.ref || String(p.id),
        name: p.name || '',
        commercialName: p.name || '',
        vat: p.vat || '',
        address: p.street || '',
        city: p.city || '',
        zip: p.zip || '',
        phone: p.phone || '',
        email: p.email || '',
        paymentTerm: 'Transferencia',
        balance: Number(p.credit || 0),
        notes: p.comment || '',
        active: true,
      }));
      return this.cachedSuppliers;
    } catch {
      return [];
    }
  }

  async saveSupplier(data) {
    if (this.isDemo()) {
      const existingIdx = data.isEdit
        ? this.demoSuppliers.findIndex((s) => String(s.code) === String(data.code) || String(s.id) === String(data.id))
        : -1;
      if (existingIdx >= 0) {
        this.demoSuppliers[existingIdx] = {
          ...this.demoSuppliers[existingIdx],
          name: data.name || this.demoSuppliers[existingIdx].name,
          commercialName: data.commercialName || data.name || this.demoSuppliers[existingIdx].commercialName,
          vat: data.vat ?? this.demoSuppliers[existingIdx].vat,
          address: data.address ?? this.demoSuppliers[existingIdx].address,
          city: data.city ?? this.demoSuppliers[existingIdx].city,
          phone: data.phone ?? this.demoSuppliers[existingIdx].phone,
          email: data.email ?? this.demoSuppliers[existingIdx].email,
          paymentTerm: data.paymentTerm || this.demoSuppliers[existingIdx].paymentTerm,
          notes: data.notes ?? this.demoSuppliers[existingIdx].notes,
        };
        return this.demoSuppliers[existingIdx];
      }
      const nextId = Math.max(0, ...this.demoSuppliers.map((s) => Number(s.id) || 0)) + 1;
      const newCode = data.code || String(nextId).padStart(4, '0');
      const created = {
        id: nextId,
        code: newCode,
        codproveedor: newCode,
        name: data.name || `Proveedor ${newCode}`,
        commercialName: data.commercialName || data.name || '',
        vat: data.vat || '',
        address: data.address || '',
        city: data.city || '',
        zip: '',
        province: '',
        phone: data.phone || '',
        email: data.email || '',
        paymentTerm: data.paymentTerm || 'Transferencia',
        codsubcuenta: '',
        balance: 0,
        notes: data.notes || '',
        active: true,
      };
      this.demoSuppliers.unshift(created);
      return created;
    }

    if (this.isFacturaScripts()) {
      return this.fs.saveSupplier(data);
    }

    const vals = {
      name: data.name || '',
      vat: data.vat || false,
      phone: data.phone || false,
      email: data.email || false,
      street: data.address || false,
      city: data.city || false,
      comment: data.notes || false,
      supplier_rank: 1,
    };
    if (data.code) vals.ref = data.code;
    if (data.isEdit && data.id) {
      await this.executeKw('res.partner', 'write', [[Number(data.id)], vals]);
    } else {
      await this.executeKw('res.partner', 'create', [vals]);
    }
    this.cachedSuppliers = null;
    return vals;
  }

  async getPurchaseDocuments() {
    if (this.isDemo()) {
      return [...this.demoPurchaseDocs].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    }
    if (this.isFacturaScripts()) {
      return this.fs.getPurchaseDocuments();
    }
    try {
      const moves = await this.executeKw(
        'account.move',
        'search_read',
        [[['move_type', '=', 'in_invoice']]],
        { fields: ['id', 'name', 'invoice_date', 'partner_id', 'state', 'payment_state', 'amount_untaxed', 'amount_tax', 'amount_total'], limit: 150, order: 'invoice_date desc, id desc' }
      );
      return (moves || []).map((m) => ({
        id: `in-${m.id}`,
        sourceModel: 'account.move',
        sourceId: m.id,
        ref: m.name || `FPROV #${m.id}`,
        docNum: m.name || `FPROV #${m.id}`,
        docType: 'Factura Compra',
        isPurchase: true,
        date: m.invoice_date || '',
        supplierCode: Array.isArray(m.partner_id) ? String(m.partner_id[0]) : '',
        supplier: Array.isArray(m.partner_id) ? m.partner_id[1] : '-',
        state: m.payment_state === 'paid' ? 'Pagada' : 'Pendiente pago',
        paid: m.payment_state === 'paid',
        netBase: Number(m.amount_untaxed || 0),
        totalVat: Number(m.amount_tax || 0),
        grandTotal: Number(m.amount_total || 0),
      }));
    } catch {
      return [];
    }
  }

  async savePurchaseDocument(purchaseDoc) {
    if (this.isDemo()) {
      const seq = this.demoPurchaseDocs.length + 230;
      const typeId = purchaseDoc.typeId || '';
      const isRefund = typeId === 'purchase_refund' || String(purchaseDoc.docType || '').toLowerCase().includes('devolu');
      const prefixMap = {
        purchase_invoice: 'FC',
        purchase_delivery: 'AC',
        purchase_order: 'PC',
        purchase_quotation: 'PRC',
        purchase_refund: 'DC',
      };
      const prefix = prefixMap[typeId] || (purchaseDoc.docType === 'Albarán Compra' ? 'AC' : 'FC');
      const ref = purchaseDoc.ref || `2026/${prefix}/${String(seq).padStart(4, '0')}`;
      const sign = isRefund ? -1 : 1;
      const lines = (purchaseDoc.lines || []).map((l) => {
        const qty = sign * Math.abs(Number(l.qty || 1));
        const price = Number(l.price || 0);
        const discount = Number(l.discount || 0);
        const taxRate = Number(l.taxRate ?? 21);
        const subtotal = +(qty * price * (1 - discount / 100)).toFixed(2);
        return { ...l, qty, price, discount, taxRate, subtotal };
      });
      const netBase = +lines.reduce((s, l) => s + l.subtotal, 0).toFixed(2);
      const totalVat = +lines.reduce((s, l) => s + l.subtotal * (l.taxRate / 100), 0).toFixed(2);
      const grandTotal = +(netBase + totalVat).toFixed(2);
      const stateByType = {
        purchase_invoice: 'Pendiente pago',
        purchase_delivery: 'Pendiente facturar',
        purchase_order: 'Pendiente recibir',
        purchase_quotation: 'Borrador',
        purchase_refund: 'Devolución registrada',
      };
      const created = {
        id: `demo-purch-${Date.now()}`,
        ref,
        docNum: ref,
        typeId: typeId || 'purchase_invoice',
        docType: purchaseDoc.docType || 'Factura de compra',
        isPurchase: true,
        date: purchaseDoc.date || new Date().toISOString().slice(0, 10),
        supplierCode: purchaseDoc.supplierCode || '',
        supplier: purchaseDoc.supplierName || '-',
        state: stateByType[typeId] || 'Pendiente pago',
        paid: isRefund,
        notes: purchaseDoc.notes || '',
        netBase,
        totalVat,
        grandTotal,
        lines,
      };
      this.demoPurchaseDocs.unshift(created);
      if (typeId === 'purchase_invoice' || (!typeId && created.docType.toLowerCase().includes('factura'))) {
        this.demoSupplierReceipts.unshift({
          id: `rp-${Date.now()}`,
          code: `PAG/2026/${String(this.demoSupplierReceipts.length + 1).padStart(3, '0')}`,
          docRef: created.ref,
          supplierCode: created.supplierCode,
          supplierName: created.supplier,
          date: created.date,
          dueDate: created.date,
          amount: created.grandTotal,
          paid: false,
          paidDate: '',
          paymentMethod: 'Transferencia',
        });
      }
      return created;
    }

    if (this.isFacturaScripts()) {
      return this.fs.savePurchaseDocument(purchaseDoc);
    }

    // Odoo Live: purchase.order or account.move
    const partnerId = Number(purchaseDoc.supplierId || purchaseDoc.supplierCode || 0);
    const orderLines = (purchaseDoc.lines || []).map((l) => [
      0,
      0,
      {
        product_id: Number(l.productId) || false,
        name: l.description || l.code || 'Artículo',
        product_qty: Number(l.qty || 1),
        price_unit: Number(l.price || 0),
      },
    ]);
    const id = await this.executeKw('purchase.order', 'create', [{ partner_id: partnerId, order_line: orderLines }]);
    return { ref: `PO #${id}`, id };
  }

  async getCustomerReceipts() {
    if (this.isDemo()) {
      return [...this.demoCustomerReceipts].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    }
    if (this.isFacturaScripts()) {
      return this.fs.getCustomerReceipts();
    }
    try {
      const moves = await this.executeKw(
        'account.move',
        'search_read',
        [[['move_type', '=', 'out_invoice'], ['state', '=', 'posted']]],
        { fields: ['id', 'name', 'partner_id', 'invoice_date', 'invoice_date_due', 'amount_total', 'amount_residual', 'payment_state'], limit: 200, order: 'invoice_date desc' }
      );
      return (moves || []).map((m) => ({
        id: m.id,
        code: m.name || `FAC #${m.id}`,
        docRef: m.name || '',
        customerCode: Array.isArray(m.partner_id) ? String(m.partner_id[0]) : '',
        customerName: Array.isArray(m.partner_id) ? m.partner_id[1] : '-',
        date: m.invoice_date || '',
        dueDate: m.invoice_date_due || m.invoice_date || '',
        amount: Number(m.amount_residual || m.amount_total || 0),
        paid: m.payment_state === 'paid',
        paidDate: m.payment_state === 'paid' ? m.invoice_date : '',
        paymentMethod: 'Odoo',
      }));
    } catch {
      return [];
    }
  }

  async markCustomerReceiptPaid(receipt, paymentInfo = {}) {
    if (this.isDemo()) {
      const item = this.demoCustomerReceipts.find((r) => String(r.id) === String(receipt.id));
      if (item) {
        const origAmount = +Number(item.amount || 0).toFixed(2);
        const reqAmount = paymentInfo.amount !== undefined ? +Number(paymentInfo.amount).toFixed(2) : origAmount;
        const payAmount = reqAmount > 0 ? Math.min(origAmount, reqAmount) : origAmount;
        const isPartial = origAmount > 0 && payAmount > 0 && payAmount < origAmount - 0.005;
        const remaining = isPartial ? +(origAmount - payAmount).toFixed(2) : 0;
        const paidDate = paymentInfo.paidDate || new Date().toISOString().slice(0, 10);

        item.amount = payAmount;
        item.paid = true;
        item.paidDate = paidDate;
        if (paymentInfo.paymentMethod) item.paymentMethod = paymentInfo.paymentMethod;
        if (paymentInfo.codpago) item.codpago = paymentInfo.codpago;
        if (paymentInfo.notes) item.notes = paymentInfo.notes;

        if (isPartial && remaining > 0) {
          this.demoCustomerReceipts.unshift({
            ...item,
            id: `rc-rem-${Date.now()}`,
            code: `${item.code}-R`,
            amount: remaining,
            paid: false,
            paidDate: '',
            notes: `Resto pendiente tras entrega parcial de ${payAmount.toFixed(2)} €`,
          });
        }

        const cust = this.demoCustomers.find((c) => String(c.code) === String(item.customerCode));
        if (cust) cust.balance = Math.max(0, +(Number(cust.balance || 0) - payAmount).toFixed(2));
        return { ...item, isPartial, paidAmount: payAmount, remaining };
      }
      return item;
    }
    if (this.isFacturaScripts()) {
      return this.fs.markCustomerReceiptPaid(receipt, paymentInfo);
    }
    return { ok: true };
  }

  async updateCustomerReceipt(receipt, updates = {}) {
    if (this.isDemo()) {
      const item = this.demoCustomerReceipts.find((r) => String(r.id) === String(receipt.id));
      if (item) {
        const wasPaid = Boolean(item.paid);
        const prevAmt = Number(item.amount || 0);
        const nextPaid = updates.paid !== undefined ? Boolean(updates.paid) : wasPaid;
        const nextAmt = updates.amount !== undefined && Number(updates.amount) > 0 ? +Number(updates.amount).toFixed(2) : prevAmt;
        item.paid = nextPaid;
        item.amount = nextAmt;
        item.paidDate = nextPaid ? (updates.paidDate || item.paidDate || new Date().toISOString().slice(0, 10)) : '';
        if (updates.paymentMethod !== undefined) item.paymentMethod = updates.paymentMethod;
        if (updates.codpago !== undefined) item.codpago = updates.codpago;
        if (updates.notes !== undefined) item.notes = updates.notes;

        const cust = this.demoCustomers.find((c) => String(c.code) === String(item.customerCode));
        if (cust) {
          const prevPaidDelta = wasPaid ? prevAmt : 0;
          const nextPaidDelta = nextPaid ? nextAmt : 0;
          cust.balance = Math.max(0, +(Number(cust.balance || 0) + prevPaidDelta - nextPaidDelta).toFixed(2));
        }
      }
      return item;
    }
    if (this.isFacturaScripts()) {
      return this.fs.updateCustomerReceipt(receipt, updates);
    }
    return { ok: true };
  }

  _reconcileDemoReceipts(isPurchase, docRef, restoredAmount = 0) {
    if (!docRef) return;
    const list = isPurchase ? this.demoSupplierReceipts : this.demoCustomerReceipts;
    const unpaid = list.filter((r) => !r.paid && String(r.docRef || '') === String(docRef));
    if (unpaid.length > 0) {
      const primary = unpaid[0];
      let total = +Number(primary.amount || 0);
      for (let i = 1; i < unpaid.length; i++) {
        total += Number(unpaid[i].amount || 0);
        const dupIdx = list.indexOf(unpaid[i]);
        if (dupIdx >= 0) list.splice(dupIdx, 1);
      }
      primary.amount = +(total + Number(restoredAmount || 0)).toFixed(2);
      primary.codpago = '005';
      primary.paymentMethod = 'CRÉDITO / PENDIENTE';
      const hasAnyPaid = list.some((r) => r.paid && String(r.docRef || '') === String(docRef));
      if (!hasAnyPaid) primary.notes = '';
    }
  }

  async deleteCustomerReceipt(receipt, mode = 'delete') {
    if (this.isDemo()) {
      if (mode === 'revert') {
        const res = await this.updateCustomerReceipt(receipt, { paid: false, paidDate: '' });
        this._reconcileDemoReceipts(false, receipt.docRef, 0);
        return res;
      }
      const idx = this.demoCustomerReceipts.findIndex((r) => String(r.id) === String(receipt.id));
      if (idx >= 0) {
        const [removed] = this.demoCustomerReceipts.splice(idx, 1);
        if (removed.paid) {
          const cust = this.demoCustomers.find((c) => String(c.code) === String(removed.customerCode));
          if (cust) cust.balance = +(Number(cust.balance || 0) + Number(removed.amount || 0)).toFixed(2);
          this._reconcileDemoReceipts(false, removed.docRef, Number(removed.amount || 0));
        }
      }
      return { ok: true };
    }
    if (this.isFacturaScripts()) {
      return this.fs.deleteCustomerReceipt(receipt, mode);
    }
    return { ok: true };
  }

  async getSupplierReceipts() {
    if (this.isDemo()) {
      return [...this.demoSupplierReceipts].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    }
    if (this.isFacturaScripts()) {
      return this.fs.getSupplierReceipts();
    }
    try {
      const moves = await this.executeKw(
        'account.move',
        'search_read',
        [[['move_type', '=', 'in_invoice'], ['state', '=', 'posted']]],
        { fields: ['id', 'name', 'partner_id', 'invoice_date', 'invoice_date_due', 'amount_total', 'amount_residual', 'payment_state'], limit: 200, order: 'invoice_date desc' }
      );
      return (moves || []).map((m) => ({
        id: m.id,
        code: m.name || `FPROV #${m.id}`,
        docRef: m.name || '',
        supplierCode: Array.isArray(m.partner_id) ? String(m.partner_id[0]) : '',
        supplierName: Array.isArray(m.partner_id) ? m.partner_id[1] : '-',
        date: m.invoice_date || '',
        dueDate: m.invoice_date_due || m.invoice_date || '',
        amount: Number(m.amount_residual || m.amount_total || 0),
        paid: m.payment_state === 'paid',
        paidDate: m.payment_state === 'paid' ? m.invoice_date : '',
        paymentMethod: 'Odoo',
      }));
    } catch {
      return [];
    }
  }

  async markSupplierReceiptPaid(receipt, paymentInfo = {}) {
    if (this.isDemo()) {
      const item = this.demoSupplierReceipts.find((r) => String(r.id) === String(receipt.id));
      if (item) {
        const origAmount = +Number(item.amount || 0).toFixed(2);
        const reqAmount = paymentInfo.amount !== undefined ? +Number(paymentInfo.amount).toFixed(2) : origAmount;
        const payAmount = reqAmount > 0 ? Math.min(origAmount, reqAmount) : origAmount;
        const isPartial = origAmount > 0 && payAmount > 0 && payAmount < origAmount - 0.005;
        const remaining = isPartial ? +(origAmount - payAmount).toFixed(2) : 0;
        const paidDate = paymentInfo.paidDate || new Date().toISOString().slice(0, 10);

        item.amount = payAmount;
        item.paid = true;
        item.paidDate = paidDate;
        if (paymentInfo.paymentMethod) item.paymentMethod = paymentInfo.paymentMethod;
        if (paymentInfo.codpago) item.codpago = paymentInfo.codpago;
        if (paymentInfo.notes) item.notes = paymentInfo.notes;

        if (isPartial && remaining > 0) {
          this.demoSupplierReceipts.unshift({
            ...item,
            id: `rp-rem-${Date.now()}`,
            code: `${item.code}-R`,
            amount: remaining,
            paid: false,
            paidDate: '',
            notes: `Resto pendiente tras pago parcial de ${payAmount.toFixed(2)} €`,
          });
        }

        const sup = this.demoSuppliers.find((s) => String(s.code) === String(item.supplierCode));
        if (sup) sup.balance = Math.max(0, +(Number(sup.balance || 0) - payAmount).toFixed(2));
        return { ...item, isPartial, paidAmount: payAmount, remaining };
      }
      return item;
    }
    if (this.isFacturaScripts()) {
      return this.fs.markSupplierReceiptPaid(receipt, paymentInfo);
    }
    return { ok: true };
  }

  async updateSupplierReceipt(receipt, updates = {}) {
    if (this.isDemo()) {
      const item = this.demoSupplierReceipts.find((r) => String(r.id) === String(receipt.id));
      if (item) {
        const wasPaid = Boolean(item.paid);
        const prevAmt = Number(item.amount || 0);
        const nextPaid = updates.paid !== undefined ? Boolean(updates.paid) : wasPaid;
        const nextAmt = updates.amount !== undefined && Number(updates.amount) > 0 ? +Number(updates.amount).toFixed(2) : prevAmt;
        item.paid = nextPaid;
        item.amount = nextAmt;
        item.paidDate = nextPaid ? (updates.paidDate || item.paidDate || new Date().toISOString().slice(0, 10)) : '';
        if (updates.paymentMethod !== undefined) item.paymentMethod = updates.paymentMethod;
        if (updates.codpago !== undefined) item.codpago = updates.codpago;
        if (updates.notes !== undefined) item.notes = updates.notes;

        const sup = this.demoSuppliers.find((s) => String(s.code) === String(item.supplierCode));
        if (sup) {
          const prevPaidDelta = wasPaid ? prevAmt : 0;
          const nextPaidDelta = nextPaid ? nextAmt : 0;
          sup.balance = Math.max(0, +(Number(sup.balance || 0) + prevPaidDelta - nextPaidDelta).toFixed(2));
        }
      }
      return item;
    }
    if (this.isFacturaScripts()) {
      return this.fs.updateSupplierReceipt(receipt, updates);
    }
    return { ok: true };
  }

  async deleteSupplierReceipt(receipt, mode = 'delete') {
    if (this.isDemo()) {
      if (mode === 'revert') {
        const res = await this.updateSupplierReceipt(receipt, { paid: false, paidDate: '' });
        this._reconcileDemoReceipts(true, receipt.docRef, 0);
        return res;
      }
      const idx = this.demoSupplierReceipts.findIndex((r) => String(r.id) === String(receipt.id));
      if (idx >= 0) {
        const [removed] = this.demoSupplierReceipts.splice(idx, 1);
        if (removed.paid) {
          const sup = this.demoSuppliers.find((s) => String(s.code) === String(removed.supplierCode));
          if (sup) sup.balance = +(Number(sup.balance || 0) + Number(removed.amount || 0)).toFixed(2);
          this._reconcileDemoReceipts(true, removed.docRef, Number(removed.amount || 0));
        }
      }
      return { ok: true };
    }
    if (this.isFacturaScripts()) {
      return this.fs.deleteSupplierReceipt(receipt, mode);
    }
    return { ok: true };
  }
}

export function getDocTypeById(id) {
  return DOC_TYPES.find((d) => d.id === id) || DOC_TYPES[0];
}
