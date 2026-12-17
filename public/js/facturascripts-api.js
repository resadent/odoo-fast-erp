// Capa de conexión transparente para FacturaScripts API REST v3 (/api/3/*)

export function normalizeFsBase(url) {
  const clean = String(url || '').trim().replace(/\/+$/, '');
  return clean.replace(/\/api\/3$/i, '').replace(/\/+$/, '');
}

export function normalizeFsDate(val) {
  if (!val) return '';
  const str = String(val).trim();
  const datePart = str.split(' ')[0].split('T')[0];
  const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(datePart);
  if (dmy) {
    return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  }
  return datePart;
}

function toBool(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const s = String(v ?? '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'si';
}

function toError(err) {
  if (err instanceof Error) return err;
  return new Error(typeof err === 'string' ? err : err?.message || String(err));
}

export class FacturaScriptsAdapter {
  constructor(client) {
    this.client = client;
    this.resetCaches();
  }

  resetCaches() {
    this.cachedTarifas = [];
    this._tarifasLoaded = false;
    this._tarifasPromise = null;
    this._gruposLoaded = false;
    this._gruposPromise = null;
    this.grupoTarifaByCode = new Map();
    this.cachedDocFormats = [];
    this.docStatesById = new Map();
    this.invoiceEmitStateId = null;
    this.invoiceDraftStateId = null;
    this.taxByCode = new Map();
    this.codeByRate = new Map();
    this.familyByCode = new Map();
    this.resolvedAlmacen = '';
    this.resolvedSerie = 'A';
    this.resolvedSerieSimplified = 'A';
  }

  async request(method, endpoint, { query = null, form = null } = {}) {
    const cfg = this.client.config;
    const base = normalizeFsBase(cfg.fsUrl);
    const cleanEndpoint = String(endpoint || '').trim().replace(/^\/+/, '');
    if (!base) {
      throw new Error('Falta la URL del servidor FacturaScripts.');
    }
    if (!cleanEndpoint) {
      throw new Error('Falta el endpoint de FacturaScripts.');
    }

    const httpMethod = String(method || 'GET').trim().toUpperCase();
    const apiKey = String(cfg.fsApiKey || '').trim();

    if (this.client.isTauri()) {
      try {
        return await window.__TAURI__.core.invoke('facturascripts_request', {
          fsUrl: base,
          method: httpMethod,
          endpoint: cleanEndpoint,
          apiKey,
          query: query || null,
          form: form || null,
        });
      } catch (err) {
        throw toError(err);
      }
    }

    if (cfg.useProxy !== false) {
      const res = await fetch('/api/facturascripts/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fsUrl: base,
          method: httpMethod,
          endpoint: cleanEndpoint,
          apiKey,
          query: query || undefined,
          form: form || undefined,
        }),
      });
      const text = await res.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
      }
      if (!res.ok) {
        throw new Error(this.formatHttpError(res.status, data, text));
      }
      return data;
    }

    // Llamada directa desde navegador (requiere CORS habilitado en FacturaScripts)
    let url = `${base}/api/3/${cleanEndpoint}`;
    if (query && typeof query === 'object') {
      const sp = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) {
        if (v === null || v === undefined) continue;
        sp.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      }
      const qs = sp.toString();
      if (qs) url += `?${qs}`;
    }

    const headers = {
      Token: apiKey,
      Accept: 'application/json',
    };
    const fetchOpts = { method: httpMethod, headers };

    if (['POST', 'PUT', 'PATCH'].includes(httpMethod) && form && typeof form === 'object') {
      const bodyParams = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) {
        if (v === null || v === undefined) continue;
        if (typeof v === 'boolean') {
          bodyParams.append(k, v ? '1' : '0');
        } else if (typeof v === 'object') {
          bodyParams.append(k, JSON.stringify(v));
        } else {
          bodyParams.append(k, String(v));
        }
      }
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=utf-8';
      fetchOpts.body = bodyParams.toString();
    }

    const res = await fetch(url, fetchOpts);
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      throw new Error(this.formatHttpError(res.status, data, text));
    }
    return data;
  }

  formatHttpError(status, data, rawText) {
    const apiMsg =
      (typeof data?.error === 'string' && data.error) ||
      data?.error?.message ||
      data?.message ||
      '';
    if (status === 401) {
      return apiMsg || 'HTTP 401: Token de FacturaScripts inválido, ausente o desactivado.';
    }
    if (status === 409) {
      return apiMsg || 'HTTP 409: La API REST de FacturaScripts está desactivada o hay un conflicto de clave.';
    }
    return apiMsg ? `FacturaScripts HTTP ${status}: ${apiMsg}` : `FacturaScripts HTTP ${status}: ${rawText || 'Error de conexión'}`;
  }

  async fetchAll(endpoint, extraQuery = {}, idField = null, batchSize = 1000) {
    const all = [];
    const seen = new Set();
    let offset = 0;

    while (true) {
      const batch = await this.request('GET', endpoint, {
        query: { ...extraQuery, limit: batchSize, offset },
      });
      if (!Array.isArray(batch) || batch.length === 0) break;

      let added = 0;
      for (const row of batch) {
        if (idField && row && row[idField] !== undefined && row[idField] !== null) {
          const key = String(row[idField]);
          if (seen.has(key)) continue;
          seen.add(key);
        }
        all.push(row);
        added++;
      }
      if (added === 0 || batch.length < batchSize) break;
      offset += batchSize;
    }

    return all;
  }

  async authenticate() {
    const cfg = this.client.config;
    if (!normalizeFsBase(cfg.fsUrl)) {
      throw new Error('Introduce la URL de tu servidor FacturaScripts (ej. http://localhost:8000).');
    }
    if (!String(cfg.fsApiKey || '').trim()) {
      throw new Error('FacturaScripts API v3 requiere una Clave API / Token (Administrador → Panel de control → Claves API).');
    }

    this.resetCaches();

    // Verificar acceso leyendo empresa (respaldo: clientes?limit=1 si la clave no tiene permiso sobre empresas)
    let company = null;
    try {
      const companies = await this.request('GET', 'empresas', { query: { limit: 5 } });
      if (Array.isArray(companies) && companies.length > 0) {
        company = companies[0];
      }
    } catch (err) {
      if (/401|409/.test(err.message)) throw err;
      await this.request('GET', 'clientes', { query: { limit: 1 } });
    }

    this.client.uid = 1;
    this.client.serverVersion = 'FacturaScripts API v3';
    this.client.verifactuStatus = { checked: false, installed: false, modules: [] };
    this.client.companyInfo = {
      name: company?.nombrecorto || company?.nombre || 'FacturaScripts',
      vat: company?.cifnif || '',
      address: company?.direccion || '',
      city: company?.ciudad || '',
      phone: company?.telefono1 || company?.telefono2 || '',
      warehouse: cfg.fsCodAlmacen || 'ALMACÉN PRINCIPAL',
      station: 'FACTURASCRIPTS',
      user: 'API v3',
      fiscalYear: String(new Date().getFullYear()),
    };

    await Promise.allSettled([
      this.loadPaymentMethods(),
      this.loadTarifas(),
      this.loadGruposClientes(),
      this.loadImpuestos(),
      this.loadAlmacenes(),
      this.loadSeries(),
      this.loadFamilias(),
      this.loadDocFormats(),
      this.loadDocStates(),
    ]);

    this.client.preloadCatalogs();

    return {
      uid: this.client.uid,
      version: this.client.serverVersion,
      verifactu: this.client.verifactuStatus,
    };
  }

  async loadPaymentMethods() {
    let fps = null;
    try {
      fps = await this.request('GET', 'formapagos', { query: { limit: 100 } });
    } catch {
      try {
        fps = await this.request('GET', 'formaspagos', { query: { limit: 100 } });
      } catch {}
    }
    if (Array.isArray(fps) && fps.length > 0) {
      this.client.cachedPaymentMethods = fps
        .filter((fp) => fp.activa === undefined || toBool(fp.activa))
        .map((fp, idx) => {
          const normLabel = String(`${fp.codpago || ''} ${fp.descripcion || ''}`)
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
          const isCredit =
            Number(fp.plazovencimiento || 0) > 0 ||
            /cred|pend|pagar|giro|recib|efectos|aplaz/i.test(normLabel) ||
            String(fp.codpago || '').toUpperCase() === 'FP2';
          return {
            id: fp.codpago,
            codpago: fp.codpago,
            code: fp.codpago || String(idx).padStart(3, '0'),
            name: fp.descripcion || fp.codpago,
            type: isCredit ? 'credit' : 'cash',
            pagado: isCredit ? false : toBool(fp.pagado),
          };
        });
    }
  }

  async loadTarifas() {
    try {
      const list = await this.request('GET', 'tarifas', { query: { limit: 100 } });
      this.cachedTarifas = Array.isArray(list) ? list : [];
      this.client.cachedPricelists = this.cachedTarifas.map((t) => {
        const code = String(t.codtarifa ?? '').trim();
        return {
          id: code,
          name: (t.nombre && String(t.nombre).trim()) || code,
        };
      });
      this._tarifasLoaded = true;
    } catch {
      this.cachedTarifas = [];
      this.client.cachedPricelists = [];
    }
  }

  async ensureTarifasLoaded() {
    if (this._tarifasLoaded) return this.cachedTarifas;
    if (this._tarifasPromise) return this._tarifasPromise;
    this._tarifasPromise = this.loadTarifas().finally(() => {
      this._tarifasPromise = null;
    });
    return this._tarifasPromise;
  }

  async loadGruposClientes() {
    try {
      const list = await this.request('GET', 'grupoclientes', { query: { limit: 200 } });
      this.grupoTarifaByCode.clear();
      for (const g of Array.isArray(list) ? list : []) {
        const codGrupo = g?.codgrupo != null ? String(g.codgrupo).trim() : '';
        const codTarifa = g?.codtarifa != null ? String(g.codtarifa).trim() : '';
        if (codGrupo && codTarifa) {
          this.grupoTarifaByCode.set(codGrupo, codTarifa);
        }
      }
      this._gruposLoaded = true;
    } catch {
      this.grupoTarifaByCode.clear();
    }
  }

  async ensureGruposLoaded() {
    if (this._gruposLoaded) return this.grupoTarifaByCode;
    if (this._gruposPromise) return this._gruposPromise;
    this._gruposPromise = this.loadGruposClientes().finally(() => {
      this._gruposPromise = null;
    });
    return this._gruposPromise;
  }

  async loadImpuestos() {
    try {
      const list = await this.request('GET', 'impuestos', { query: { limit: 100 } });
      this.taxByCode.clear();
      this.codeByRate.clear();
      for (const imp of Array.isArray(list) ? list : []) {
        const rate = Number(imp.iva ?? 21);
        this.taxByCode.set(imp.codimpuesto, rate);
        // Preferir códigos estándar IVA21/IVA10/IVA4/IVA0 frente a variantes con recargo si comparten tipo
        const existing = this.codeByRate.get(rate);
        if (!existing || /^IVA\d+$/i.test(String(imp.codimpuesto || ''))) {
          this.codeByRate.set(rate, imp.codimpuesto);
        }
      }
    } catch {}
  }

  async loadAlmacenes() {
    const cfgAlmacen = String(this.client.config.fsCodAlmacen || '').trim();
    try {
      const list = await this.request('GET', 'almacenes', { query: { limit: 50 } });
      const almacenes = Array.isArray(list) ? list : [];
      const match =
        (cfgAlmacen && almacenes.find((a) => a.codalmacen === cfgAlmacen)) ||
        almacenes[0];
      this.resolvedAlmacen = cfgAlmacen || match?.codalmacen || '';
      if (match?.nombre || this.resolvedAlmacen) {
        this.client.companyInfo.warehouse = match?.nombre || this.resolvedAlmacen;
      }
    } catch {
      this.resolvedAlmacen = cfgAlmacen;
    }
  }

  async loadSeries() {
    const cfgSerie = String(this.client.config.fsCodSerie || '').trim();
    const cfgSerieFs = String(this.client.config.fsCodSerieSimplified || '').trim();
    try {
      const list = await this.request('GET', 'series', { query: { limit: 50 } });
      const series = Array.isArray(list) ? list : [];
      const defSerie =
        (cfgSerie && series.find((s) => s.codserie === cfgSerie)?.codserie) ||
        series.find((s) => s.codserie === 'A')?.codserie ||
        series[0]?.codserie ||
        'A';
      const simpSerie =
        (cfgSerieFs && series.find((s) => s.codserie === cfgSerieFs)?.codserie) ||
        series.find((s) => /simpl|tpv|tick|fs/i.test(`${s.codserie} ${s.descripcion || ''}`))?.codserie ||
        defSerie;
      this.resolvedSerie = cfgSerie || defSerie;
      this.resolvedSerieSimplified = cfgSerieFs || simpSerie;
    } catch {
      this.resolvedSerie = cfgSerie || 'A';
      this.resolvedSerieSimplified = cfgSerieFs || this.resolvedSerie;
    }
  }

  async loadFamilias() {
    try {
      const list = await this.fetchAll('familias', {}, 'codfamilia');
      this.familyByCode.clear();
      for (const f of list) {
        this.familyByCode.set(f.codfamilia, f.descripcion || f.codfamilia);
      }
    } catch {}
  }

  async loadDocFormats() {
    try {
      const list = await this.request('GET', 'formatodocumentos', { query: { limit: 100 } });
      this.cachedDocFormats = Array.isArray(list) ? list : [];
    } catch {
      this.cachedDocFormats = [];
    }
  }

  async loadDocStates() {
    try {
      const list = await this.request('GET', 'estadodocumentos', { query: { limit: 100 } });
      this.docStatesById.clear();
      const invoiceStates = [];
      for (const s of Array.isArray(list) ? list : []) {
        if (s?.idestado === undefined || s?.idestado === null) continue;
        this.docStatesById.set(Number(s.idestado), s);
        if (s.tipodoc === 'FacturaCliente' && (s.activo === undefined || toBool(s.activo))) {
          invoiceStates.push(s);
        }
      }
      const emitState =
        invoiceStates.find((s) => !toBool(s.editable) && /emit/i.test(s.nombre || '')) ||
        invoiceStates.find((s) => !toBool(s.editable));
      const draftState =
        invoiceStates.find((s) => toBool(s.editable) && toBool(s.predeterminado)) ||
        invoiceStates.find((s) => toBool(s.editable));
      this.invoiceEmitStateId = emitState ? Number(emitState.idestado) : null;
      this.invoiceDraftStateId = draftState ? Number(draftState.idestado) : null;
    } catch {
      this.docStatesById.clear();
      this.invoiceEmitStateId = null;
      this.invoiceDraftStateId = null;
    }
  }

  async emitFacturaCliente(idfactura) {
    if (!this.invoiceEmitStateId) {
      await this.loadDocStates();
    }
    const emitId = this.invoiceEmitStateId || 11;
    const idStr = encodeURIComponent(String(idfactura));
    try {
      await this.request('PUT', `facturaclientes/${idStr}`, {
        form: { idestado: emitId },
      });
    } catch {
      await this.request('PUT', `editarFacturaCliente/${idStr}`, {
        form: { idestado: emitId },
      });
    }
    return {
      id: idfactura,
      idestado: emitId,
      editable: false,
      stateName: this.docStatesById.get(emitId)?.nombre || 'Emitida',
    };
  }

  getDocFormatsForType(typeId) {
    const tipoMap = {
      invoice: 'FacturaCliente',
      simplified: 'FacturaCliente',
      delivery: 'AlbaranCliente',
      order: 'PedidoCliente',
      proforma: 'PresupuestoCliente',
      quotation: 'PresupuestoCliente',
    };
    const tipodoc = tipoMap[typeId];
    if (!tipodoc) return [];
    return this.cachedDocFormats.filter((f) => f.tipodoc === tipodoc);
  }

  getExportEndpoint(typeId, docId) {
    const map = {
      invoice: 'exportarFacturaCliente',
      simplified: 'exportarFacturaCliente',
      delivery: 'exportarAlbaranCliente',
      order: 'exportarPedidoCliente',
      proforma: 'exportarPresupuestoCliente',
      quotation: 'exportarPresupuestoCliente',
    };
    const ep = map[typeId] || 'exportarFacturaCliente';
    return `${ep}/${encodeURIComponent(String(docId))}`;
  }

  async exportDocumentPdf(typeId, docId, formatId = null) {
    const cfg = this.client.config;
    const base = normalizeFsBase(cfg.fsUrl);
    if (!base) {
      throw new Error('Falta la URL del servidor FacturaScripts.');
    }
    const apiKey = String(cfg.fsApiKey || '').trim();
    const endpoint = this.getExportEndpoint(typeId, docId);
    const query = { type: 'PDF' };
    if (formatId !== null && formatId !== undefined && String(formatId).trim() !== '') {
      query.format = String(formatId).trim();
    }

    const decodeBase64Pdf = (b64, contentType) => {
      const bin = atob(b64 || '');
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      return new Blob([bytes], { type: contentType || 'application/pdf' });
    };

    if (this.client.isTauri()) {
      try {
        const res = await window.__TAURI__.core.invoke('facturascripts_export_pdf', {
          fsUrl: base,
          endpoint,
          apiKey,
          query,
        });
        return decodeBase64Pdf(res?.base64, res?.contentType);
      } catch (err) {
        throw toError(err);
      }
    }

    if (cfg.useProxy !== false) {
      const res = await fetch('/api/facturascripts/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fsUrl: base,
          endpoint,
          apiKey,
          query,
        }),
      });
      const text = await res.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
      }
      if (!res.ok) {
        throw new Error(this.formatHttpError(res.status, data, text));
      }
      return decodeBase64Pdf(data?.base64, data?.contentType);
    }

    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      sp.append(k, String(v));
    }
    const res = await fetch(`${base}/api/3/${endpoint}?${sp.toString()}`, {
      method: 'GET',
      headers: { Token: apiKey },
    });
    if (!res.ok) {
      const text = await res.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {}
      throw new Error(this.formatHttpError(res.status, data, text));
    }
    const buf = await res.arrayBuffer();
    return new Blob([buf], { type: res.headers.get('content-type') || 'application/pdf' });
  }

  async getCustomers(forceRefresh = false) {
    if (this.client.cachedCustomers && !forceRefresh) return this.client.cachedCustomers;
    if (this.client._customersPromise && !forceRefresh) return this.client._customersPromise;

    this.client._customersPromise = (async () => {
      await Promise.allSettled([this.ensureTarifasLoaded(), this.ensureGruposLoaded()]);

      const [raw, contacts] = await Promise.all([
        this.fetchAll('clientes', { 'sort[nombre]': 'ASC' }, 'codcliente', 1000),
        this.fetchAll('contactos', {}, 'idcontacto', 1000).catch(() => []),
      ]);

      const contactById = new Map();
      const contactByCliente = new Map();
      for (const ct of Array.isArray(contacts) ? contacts : []) {
        if (ct.idcontacto !== undefined && ct.idcontacto !== null) {
          contactById.set(Number(ct.idcontacto), ct);
        }
        if (ct.codcliente !== undefined && ct.codcliente !== null && String(ct.codcliente).trim() !== '') {
          const cliKey = String(ct.codcliente);
          const prev = contactByCliente.get(cliKey);
          const hasLoc = Boolean((ct.ciudad || '').trim() || (ct.direccion || '').trim());
          const prevHasLoc = Boolean((prev?.ciudad || '').trim() || (prev?.direccion || '').trim());
          if (!prev || (hasLoc && !prevHasLoc)) {
            contactByCliente.set(cliKey, ct);
          }
        }
      }

      const tarifaNames = new Map(this.client.cachedPricelists.map((t) => [String(t.id), t.name]));
      const payNames = new Map((this.client.cachedPaymentMethods || []).map((p) => [p.codpago, p.name]));

      this.client.cachedCustomers = raw
        .filter((c) => !toBool(c.debaja))
        .map((c) => {
          const ct =
            (c.idcontactofact && contactById.get(Number(c.idcontactofact))) ||
            (c.idcontactoenv && contactById.get(Number(c.idcontactoenv))) ||
            contactByCliente.get(String(c.codcliente)) ||
            null;
          const directTariff =
            c.codtarifa != null && String(c.codtarifa).trim() !== '' ? String(c.codtarifa).trim() : null;
          const groupCode =
            c.codgrupo != null && String(c.codgrupo).trim() !== '' ? String(c.codgrupo).trim() : null;
          const tariffId = directTariff || (groupCode ? this.grupoTarifaByCode.get(groupCode) || null : null);

          return {
            id: c.codcliente,
            codcliente: c.codcliente,
            code: c.codcliente || '',
            name: c.razonsocial || c.nombre || '',
            commercialName: c.nombre || c.razonsocial || '',
            vat: c.cifnif || '',
            address: ct?.direccion || '',
            city: ct?.ciudad || '',
            zip: ct?.codpostal || '',
            province: ct?.provincia || '',
            phone: c.telefono1 || c.telefono2 || ct?.telefono1 || ct?.telefono2 || '',
            email: c.email || ct?.email || '',
            pricelistId: tariffId,
            pricelistName: (tariffId && tarifaNames.get(tariffId)) || tariffId || 'Sin tarifa (PVP base)',
            discount: 0,
            earlyPayDiscount: 0,
            paymentTerm: (c.codpago && payNames.get(c.codpago)) || c.codpago || 'Contado',
            codpago: c.codpago || '',
            balance: Number(c.riesgoalcanzado || 0),
            pendingDeliveryTotal: 0,
            pendingDeliveryCount: 0,
            lastDeliveryDate: '-',
            notes: (c.observaciones || '').trim(),
            active: true,
          };
        });

      return this.client.cachedCustomers;
    })().finally(() => {
      this.client._customersPromise = null;
    });

    return this.client._customersPromise;
  }

  async getCustomerStatus(customer) {
    const cacheKey = customer.codcliente || customer.id;
    const cached = this.client.customerStatusCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 60000) {
      return cached.data;
    }

    try {
      const [albRes, recRes] = await Promise.allSettled([
        this.request('GET', 'albaranclientes', {
          query: {
            'filter[codcliente]': cacheKey,
            'filter[editable]': 1,
            'sort[fecha]': 'DESC',
            limit: 50,
          },
        }),
        this.request('GET', 'reciboclientes', {
          query: {
            'filter[codcliente]': cacheKey,
            'filter[pagado]': 0,
            limit: 100,
          },
        }),
      ]);

      const openDeliveries =
        albRes.status === 'fulfilled' && Array.isArray(albRes.value) ? albRes.value : [];
      const unpaidReceipts =
        recRes.status === 'fulfilled' && Array.isArray(recRes.value) ? recRes.value : [];

      const pendingDeliveryTotal = openDeliveries.reduce((s, a) => s + Number(a.total || 0), 0);
      const unpaidBalance =
        unpaidReceipts.length > 0
          ? unpaidReceipts.reduce((s, r) => s + Number(r.importe || 0), 0)
          : Number(customer.balance || 0);

      const data = {
        balance: unpaidBalance,
        pendingDeliveryTotal,
        pendingDeliveryCount: openDeliveries.length,
        lastDeliveryDate: openDeliveries[0]?.fecha ? normalizeFsDate(openDeliveries[0].fecha) : '-',
      };
      this.client.customerStatusCache.set(cacheKey, { ts: Date.now(), data });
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

  computeTariffPrice(tarifa, basePrice, cost) {
    const x = Number(tarifa.valorx || 0);
    const y = Number(tarifa.valory || 0);
    let price;
    if (tarifa.aplicar === 'coste') {
      price = cost * (1 + x / 100) + y;
    } else {
      price = basePrice * (1 - x / 100) - y;
    }
    price = Math.max(0, Math.round(price * 10000) / 10000);
    const dto = basePrice > 0 && price <= basePrice ? ((basePrice - price) / basePrice) * 100 : 0;
    const margen = cost > 0 ? ((price - cost) / cost) * 100 : null;
    return {
      id: String(tarifa.codtarifa),
      name: tarifa.nombre || String(tarifa.codtarifa),
      dto: Number(dto.toFixed(2)),
      lineDiscount: 0,
      margen: margen !== null ? Number(margen.toFixed(2)) : null,
      price: Number(price.toFixed(4)),
    };
  }

  async getProducts(forceRefresh = false) {
    if (this.client.cachedProducts && !forceRefresh) return this.client.cachedProducts;
    if (this.client._productsPromise && !forceRefresh) return this.client._productsPromise;

    this.client._productsPromise = (async () => {
      await this.ensureTarifasLoaded();

      const [productsRaw, variantsRaw, prodTarifasRaw] = await Promise.all([
        this.fetchAll('productos', { 'sort[referencia]': 'ASC' }, 'idproducto', 1000),
        this.fetchAll('variantes', {}, 'idvariante', 1000).catch(() => []),
        this.fetchAll('productotarifas', {}, 'id', 2000).catch(() => []),
      ]);

      const variantsByProduct = new Map();
      for (const v of variantsRaw) {
        if (!v || v.idproducto === undefined || v.idproducto === null) continue;
        const pid = Number(v.idproducto);
        if (!variantsByProduct.has(pid)) variantsByProduct.set(pid, []);
        variantsByProduct.get(pid).push(v);
      }

      const ptByRef = new Map();
      const ptByProdId = new Map();
      for (const pt of Array.isArray(prodTarifasRaw) ? prodTarifasRaw : []) {
        const tarCode = pt?.codtarifa != null ? String(pt.codtarifa).trim() : '';
        if (!tarCode) continue;
        const refKey = String(pt.referencia || '').trim();
        if (refKey) {
          if (!ptByRef.has(refKey)) ptByRef.set(refKey, new Map());
          ptByRef.get(refKey).set(tarCode, pt);
        }
        if (pt.idproducto !== undefined && pt.idproducto !== null) {
          const pid = Number(pt.idproducto);
          if (!ptByProdId.has(pid)) ptByProdId.set(pid, new Map());
          ptByProdId.get(pid).set(tarCode, pt);
        }
      }

      const tarifaNameById = new Map(
        this.cachedTarifas.map((t) => {
          const code = String(t.codtarifa ?? '').trim();
          return [code, (t.nombre && String(t.nombre).trim()) || code];
        })
      );

      const mapped = [];
      for (const p of productsRaw) {
        if (toBool(p.bloqueado)) continue;
        if (p.sevende !== undefined && !toBool(p.sevende)) continue;

        const taxCode = p.codimpuesto || '';
        const taxRate = this.taxByCode.has(taxCode) ? this.taxByCode.get(taxCode) : 21;
        const category = (p.codfamilia && this.familyByCode.get(p.codfamilia)) || p.codfamilia || 'General';
        const prodVariants = variantsByProduct.get(Number(p.idproducto)) || [];
        const entries = prodVariants.length > 0 ? prodVariants : [null];

        for (const v of entries) {
          const ref = (v?.referencia || p.referencia || String(p.idproducto)).trim();
          const basePrice = Number(v?.precio ?? p.precio ?? 0);
          const cost = Number(v?.coste ?? 0);
          const refPtMap = ptByRef.get(ref);
          const pidPtMap = ptByProdId.get(Number(p.idproducto));

          const seenTarIds = new Set();
          const tariffs = [];

          const buildPtEntry = (tarCode, pt) => {
            const price = Math.round(Number(pt.precio ?? basePrice) * 10000) / 10000;
            const dtopor = Number(pt.dtopor || 0);
            const margen =
              pt.margen !== null && pt.margen !== undefined ? Number(pt.margen) : null;
            return {
              id: tarCode,
              name: tarifaNameById.get(tarCode) || `Tarifa ${tarCode}`,
              dto: Number(dtopor.toFixed(2)),
              lineDiscount: Number(dtopor.toFixed(2)),
              margen,
              price,
            };
          };

          if (this.cachedTarifas.length > 0) {
            for (const t of this.cachedTarifas) {
              const tarCode = String(t.codtarifa ?? '').trim();
              seenTarIds.add(tarCode);
              const pt = refPtMap?.get(tarCode) || pidPtMap?.get(tarCode);
              tariffs.push(pt ? buildPtEntry(tarCode, pt) : this.computeTariffPrice(t, basePrice, cost));
            }
          }

          const extraPtMap = refPtMap || pidPtMap;
          if (extraPtMap) {
            for (const [tarCode, pt] of extraPtMap.entries()) {
              if (!seenTarIds.has(tarCode)) {
                tariffs.push(buildPtEntry(tarCode, pt));
              }
            }
          }

          if (tariffs.length === 0) {
            tariffs.push({ id: 'STD', name: 'Tarifa General', dto: 0, lineDiscount: 0, margen: null, price: basePrice });
          }

          mapped.push({
            id: ref,
            fsProductId: p.idproducto,
            code: ref,
            name: p.descripcion || ref,
            barcode: v?.codbarras || '',
            category,
            supplier: p.codfabricante || '-',
            uom: 'Ud',
            taxRate,
            codimpuesto: taxCode || this.codeByRate.get(taxRate) || 'IVA21',
            cost,
            lastPurchasePrice: cost,
            avgPurchasePrice: cost,
            price: basePrice,
            stock: v && v.stockfis !== undefined ? Number(v.stockfis) : null,
            virtualStock: null,
            tariffs,
          });
        }
      }

      this.client.cachedProducts = mapped;
      this.hydrateProductStockInBackground();
      return this.client.cachedProducts;
    })().finally(() => {
      this.client._productsPromise = null;
    });

    return this.client._productsPromise;
  }

  async hydrateProductStockInBackground() {
    if (this.client._stockHydrating || !this.client.cachedProducts || this.client.cachedProducts.length === 0) {
      return;
    }
    this.client._stockHydrating = true;
    try {
      const query = {};
      if (this.resolvedAlmacen) {
        query['filter[codalmacen]'] = this.resolvedAlmacen;
      }
      const stocks = await this.fetchAll('stocks', query, 'idstock');
      const byRef = new Map();
      for (const s of stocks) {
        const ref = String(s.referencia || '').trim();
        if (!ref) continue;
        const prev = byRef.get(ref) || { qty: 0, avail: 0 };
        prev.qty += Number(s.cantidad || 0);
        prev.avail += Number(s.disponible ?? s.cantidad ?? 0);
        byRef.set(ref, prev);
      }

      for (const prod of this.client.cachedProducts) {
        const st = byRef.get(prod.code);
        if (st) {
          prod.stock = st.qty;
          prod.virtualStock = st.avail;
        } else if (prod.stock === null) {
          prod.stock = 0;
          prod.virtualStock = 0;
        }
      }
    } catch {
      // No bloquear la interfaz si la lectura de stocks no está permitida
    } finally {
      this.client._stockHydrating = false;
    }
  }

  async getProductSalesHistory(productId, customerId = null) {
    const ref = String(productId || '').trim();
    if (!ref) return [];
    const custStr = customerId != null && String(customerId).trim() !== '' ? String(customerId).trim() : null;

    const [facLinesRes, facHeadersRes, albLinesRes, albHeadersRes] = await Promise.allSettled([
      this.request('GET', 'lineafacturaclientes', {
        query: { 'filter[referencia]': ref, 'sort[idlinea]': 'DESC', limit: 500 },
      }),
      this.request(
        'GET',
        'facturaclientes',
        custStr
          ? { query: { 'filter[codcliente]': custStr, 'sort[idfactura]': 'DESC', limit: 200 } }
          : { query: { 'sort[idfactura]': 'DESC', limit: 200 } }
      ),
      this.request('GET', 'lineaalbaranclientes', {
        query: { 'filter[referencia]': ref, 'sort[idlinea]': 'DESC', limit: 500 },
      }),
      this.request(
        'GET',
        'albaranclientes',
        custStr
          ? { query: { 'filter[codcliente]': custStr, 'sort[idalbaran]': 'DESC', limit: 200 } }
          : { query: { 'sort[idalbaran]': 'DESC', limit: 200 } }
      ),
    ]);

    const rows = [];

    if (facLinesRes.status === 'fulfilled' && Array.isArray(facLinesRes.value)) {
      const headerMap = new Map();
      const headers = facHeadersRes.status === 'fulfilled' && Array.isArray(facHeadersRes.value) ? facHeadersRes.value : [];
      for (const h of headers) {
        headerMap.set(Number(h.idfactura), h);
      }
      for (const l of facLinesRes.value) {
        const doc = headerMap.get(Number(l.idfactura));
        if (custStr && (!doc || String(doc.codcliente ?? '').trim() !== custStr)) continue;
        rows.push({
          id: `fac-${l.idlinea}`,
          sourceModel: 'facturaclientes',
          sourceId: Number(l.idfactura),
          date: doc ? normalizeFsDate(doc.fecha) : '',
          docType: 'Factura',
          docNum: doc?.codigo || `FAC #${l.idfactura}`,
          customerId: doc?.codcliente || custStr || null,
          customerName: doc?.nombrecliente || '',
          productId: ref,
          productName: l.descripcion || ref,
          qty: Number(l.cantidad || 0),
          price: Number(l.pvpunitario || 0),
          discount: Number(l.dtopor || 0),
        });
      }
    }

    if (albLinesRes.status === 'fulfilled' && Array.isArray(albLinesRes.value)) {
      const headerMap = new Map();
      const headers = albHeadersRes.status === 'fulfilled' && Array.isArray(albHeadersRes.value) ? albHeadersRes.value : [];
      for (const h of headers) {
        headerMap.set(Number(h.idalbaran), h);
      }
      for (const l of albLinesRes.value) {
        const doc = headerMap.get(Number(l.idalbaran));
        if (custStr && (!doc || String(doc.codcliente ?? '').trim() !== custStr)) continue;
        rows.push({
          id: `alb-${l.idlinea}`,
          sourceModel: 'albaranclientes',
          sourceId: Number(l.idalbaran),
          date: doc ? normalizeFsDate(doc.fecha) : '',
          docType: 'Albarán',
          docNum: doc?.codigo || `ALB #${l.idalbaran}`,
          customerId: doc?.codcliente || custStr || null,
          customerName: doc?.nombrecliente || '',
          productId: ref,
          productName: l.descripcion || ref,
          qty: Number(l.cantidad || 0),
          price: Number(l.pvpunitario || 0),
          discount: Number(l.dtopor || 0),
        });
      }
    }

    return rows.sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 40);
  }

  async getProductPurchaseHistory(productId) {
    const ref = String(productId || '').trim();
    if (!ref) return [];

    try {
      const [lines, headers] = await Promise.all([
        this.request('GET', 'lineafacturaproveedores', {
          query: { 'filter[referencia]': ref, 'sort[idlinea]': 'DESC', limit: 30 },
        }),
        this.request('GET', 'facturaproveedores', {
          query: { 'sort[idfactura]': 'DESC', limit: 60 },
        }).catch(() => []),
      ]);

      const headerMap = new Map();
      for (const h of Array.isArray(headers) ? headers : []) {
        headerMap.set(Number(h.idfactura), h);
      }

      return (Array.isArray(lines) ? lines : []).map((l) => {
        const doc = headerMap.get(Number(l.idfactura));
        return {
          id: l.idlinea,
          sourceModel: 'facturaproveedores',
          sourceId: Number(l.idfactura),
          date: doc ? normalizeFsDate(doc.fecha) : '',
          docType: 'Factura Compra',
          docNum: doc?.codigo || `FPROV #${l.idfactura}`,
          supplier: doc?.nombre || doc?.codproveedor || '-',
          productId: ref,
          qty: Number(l.cantidad || 0),
          price: Number(l.pvpunitario || 0),
          discount: Number(l.dtopor || 0),
        };
      });
    } catch {
      return [];
    }
  }

  async getFullDocumentForPreview(row) {
    if (!row) return null;
    const endpointMap = {
      facturaclientes: { header: 'facturaclientes', line: 'lineafacturaclientes', idField: 'idfactura', docType: 'Factura', isPurchase: false },
      albaranclientes: { header: 'albaranclientes', line: 'lineaalbaranclientes', idField: 'idalbaran', docType: 'Albarán', isPurchase: false },
      pedidoclientes: { header: 'pedidoclientes', line: 'lineapedidoclientes', idField: 'idpedido', docType: 'Pedido', isPurchase: false },
      presupuestoclientes: { header: 'presupuestoclientes', line: 'lineapresupuestoclientes', idField: 'idpresupuesto', docType: 'Presupuesto', isPurchase: false },
      facturaproveedores: { header: 'facturaproveedores', line: 'lineafacturaproveedores', idField: 'idfactura', docType: 'Factura Compra', isPurchase: true },
      albaranproveedores: { header: 'albaranproveedores', line: 'lineaalbaranproveedores', idField: 'idalbaran', docType: 'Albarán Compra', isPurchase: true },
      pedidoproveedores: { header: 'pedidoproveedores', line: 'lineapedidoproveedores', idField: 'idpedido', docType: 'Pedido Compra', isPurchase: true },
      presupuestoproveedores: { header: 'presupuestoproveedores', line: 'lineapresupuestoproveedores', idField: 'idpresupuesto', docType: 'Presupuesto Compra', isPurchase: true },
    };

    let model = row.sourceModel;
    if (!model || !endpointMap[model]) {
      const dt = String(row.docType || '').toLowerCase();
      if (dt.includes('compra') && dt.includes('albar')) model = 'albaranproveedores';
      else if (dt.includes('compra') || row.supplier !== undefined) model = 'facturaproveedores';
      else if (dt.includes('albar')) model = 'albaranclientes';
      else if (dt.includes('pedido')) model = 'pedidoclientes';
      else if (dt.includes('presup')) model = 'presupuestoclientes';
      else model = 'facturaclientes';
    }

    const cfg = endpointMap[model];
    let sourceId = Number(row.sourceId || 0);
    let header = null;

    if (sourceId > 0) {
      header = await this.request('GET', `${cfg.header}/${sourceId}`).catch(() => null);
    }
    if (!header && row.docNum) {
      const found = await this.request('GET', cfg.header, {
        query: { 'filter[codigo]': String(row.docNum), limit: 1 },
      }).catch(() => []);
      if (Array.isArray(found) && found.length > 0) {
        header = found[0];
        sourceId = Number(header[cfg.idField] || 0);
      }
    }
    if (!header && !sourceId) return null;

    const queryFilter = { [`filter[${cfg.idField}]`]: String(sourceId || header[cfg.idField]), 'sort[orden]': 'ASC', limit: 200 };
    const rawLines = await this.request('GET', cfg.line, { query: queryFilter }).catch(() => []);
    const lines = (Array.isArray(rawLines) ? rawLines : []).map((l) => {
      const qty = Number(l.cantidad || 0);
      const price = Number(l.pvpunitario || 0);
      const discount = Number(l.dtopor || 0);
      const subtotal = l.pvptotal !== undefined && l.pvptotal !== null
        ? Number(l.pvptotal)
        : +(qty * price * (1 - discount / 100)).toFixed(2);
      let taxRate = Number(l.iva || 0);
      if (!taxRate && l.codimpuesto && this.taxByCode?.has(l.codimpuesto)) {
        taxRate = Number(this.taxByCode.get(l.codimpuesto) || 0);
      }
      return {
        code: l.referencia || '',
        description: l.descripcion || l.referencia || '',
        qty,
        price,
        discount,
        taxRate,
        subtotal,
      };
    });

    const netBase = header?.neto !== undefined && header?.neto !== null
      ? Number(header.neto)
      : +lines.reduce((acc, l) => acc + l.subtotal, 0).toFixed(2);
    const totalVat = header?.totaliva !== undefined && header?.totaliva !== null
      ? Number(header.totaliva)
      : +lines.reduce((acc, l) => acc + l.subtotal * (l.taxRate / 100), 0).toFixed(2);
    const grandTotal = header?.total !== undefined && header?.total !== null
      ? Number(header.total)
      : +(netBase + totalVat).toFixed(2);

    const stateObj = header?.idestado && this.docStatesById?.get(Number(header.idestado));
    const partyCode = cfg.isPurchase ? (header?.codproveedor || '') : (header?.codcliente || row.customerId || '');
    const partyName = cfg.isPurchase
      ? (header?.nombre || row.supplier || '')
      : (header?.nombrecliente || row.customerName || '');

    return {
      ref: header?.codigo || row.docNum || `${cfg.docType} #${sourceId}`,
      docType: row.docType || cfg.docType,
      isPurchase: cfg.isPurchase,
      date: header ? normalizeFsDate(header.fecha) : (row.date || ''),
      partyLabel: cfg.isPurchase ? 'Proveedor' : 'Cliente',
      partyCode,
      partyName,
      partyVat: header?.cifnif || '',
      state: stateObj?.nombre || (header?.pagada ? 'Pagada' : ''),
      notes: header?.observaciones || '',
      lines,
      netBase,
      totalVat,
      grandTotal,
    };
  }

  async saveDocument(doc, totals, paymentInfo = null) {
    const validLines = doc.lines.filter((l) => l.productId || l.code || l.description);
    if (validLines.length === 0) {
      throw new Error('El documento no contiene líneas válidas.');
    }

    const endpointMap = {
      invoice: 'crearFacturaCliente',
      simplified: 'crearFacturaCliente',
      delivery: 'crearAlbaranCliente',
      order: 'crearPedidoCliente',
      proforma: 'crearPresupuestoCliente',
      quotation: 'crearPresupuestoCliente',
    };
    const endpoint = endpointMap[doc.type.id] || 'crearFacturaCliente';

    const fsLines = validLines.map((l) => {
      const item = {
        descripcion: l.description || l.code || 'Artículo',
        cantidad: Number(l.qty) || 1,
        pvpunitario: Number(l.price) || 0,
        dtopor: Number(l.discount) || 0,
      };
      if (l.code) item.referencia = l.code;
      const taxCode = l.codimpuesto || this.codeByRate.get(Number(l.taxRate ?? 21));
      if (taxCode) item.codimpuesto = taxCode;
      return item;
    });

    if (Number(doc.shippingCost) > 0) {
      const shipLine = {
        descripcion: 'Gastos de envío / Portes',
        cantidad: 1,
        pvpunitario: Number(doc.shippingCost),
        dtopor: 0,
      };
      const vat21 = this.codeByRate.get(21);
      if (vat21) shipLine.codimpuesto = vat21;
      fsLines.push(shipLine);
    }

    const costNotes = validLines
      .filter((l) => l.costModified)
      .map((l) => `${l.code}: coste=${Number(l.cost).toFixed(2)}€, margen=${(l.subtotal - l.cost * l.qty).toFixed(2)}€`)
      .join(' | ');
    const extraTags = [];
    if (doc.type.id === 'simplified') extraTags.push('[Factura Simplificada TPV]');
    if (doc.type.id === 'proforma') extraTags.push('[PROFORMA]');
    if (costNotes) extraTags.push(`[Costes modificados: ${costNotes}]`);
    const observaciones = [doc.notes, ...extraTags].filter(Boolean).join('\n');

    const codcliente = doc.customer?.codcliente || doc.customer?.id || doc.customer?.code;
    if (!codcliente) {
      throw new Error('Selecciona un cliente válido antes de guardar en FacturaScripts.');
    }

    // Serie: si el usuario no la alteró respecto a la serie local por defecto, usar la configurada en FacturaScripts
    const defaultSerie = doc.type.serie;
    let codserie =
      doc.serie && doc.serie !== defaultSerie && !doc.serie.includes('/')
        ? doc.serie
        : doc.type.id === 'simplified'
          ? this.resolvedSerieSimplified
          : this.resolvedSerie;

    const form = {
      codcliente: String(codcliente),
      fecha: doc.date,
      lineas: JSON.stringify(fsLines),
    };
    if (codserie) form.codserie = codserie;
    if (this.resolvedAlmacen) form.codalmacen = this.resolvedAlmacen;
    if (Number(doc.globalDiscount) > 0) form.dtopor1 = Number(doc.globalDiscount);
    if (Number(doc.earlyPayDiscount) > 0) form.dtopor2 = Number(doc.earlyPayDiscount);
    if (doc.clientOrderRef) form.numero2 = doc.clientOrderRef;
    if (observaciones) form.observaciones = observaciones;

    const payCode =
      paymentInfo?.method?.codpago ||
      doc.customer?.codpago ||
      this.client.cachedPaymentMethods?.[0]?.codpago;
    if (payCode) form.codpago = payCode;

    const isInvoice = doc.type.id === 'invoice' || doc.type.id === 'simplified';
    const shouldAutoEmit = isInvoice && this.client.config.fsAutoEmitInvoice !== false;
    let isPaid = false;
    if (isInvoice) {
      const resolvedMethod =
        paymentInfo?.method ||
        (this.client.cachedPaymentMethods || []).find((m) => String(m.codpago || '').toUpperCase() === String(payCode || '').toUpperCase()) ||
        null;
      const methodNorm = String(`${resolvedMethod?.codpago || payCode || ''} ${resolvedMethod?.name || doc.paymentTerm || ''}`)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      const isCreditPay =
        resolvedMethod?.type === 'credit' ||
        /cred|pend/i.test(methodNorm) ||
        String(payCode || '').toUpperCase() === 'FP2';
      const isContadoPay =
        !isCreditPay &&
        (String(payCode || '').toUpperCase() === 'CONT' ||
          /contado|efectivo/i.test(methodNorm) ||
          Boolean(resolvedMethod?.pagado));
      isPaid =
        !isCreditPay &&
        (isContadoPay ||
          (Boolean(paymentInfo) && Number(paymentInfo.delivered || 0) >= totals.grandTotal - 0.01));
      form.pagada = isPaid ? 1 : 0;
      // No enviar idestado en crearFacturaCliente: FacturaScripts rechaza añadir líneas si el estado no es editable.
      // La emisión (Boceto -> Emitida) se realiza justo tras crear el documento.
    }

    const res = await this.request('POST', endpoint, { form });
    const created = res?.doc || res || {};
    const docId =
      created.idfactura ??
      created.idalbaran ??
      created.idpedido ??
      created.idpresupuesto ??
      created.id ??
      Date.now();
    const docRef = created.codigo || `${doc.type.label.toUpperCase()} #${docId}`;

    let isEditable = created.editable !== undefined ? toBool(created.editable) : true;
    if (
      shouldAutoEmit &&
      (isEditable || (this.invoiceEmitStateId && Number(created.idestado) !== this.invoiceEmitStateId))
    ) {
      try {
        await this.emitFacturaCliente(docId);
        isEditable = false;
      } catch (emitErr) {
        console.warn('Factura creada en FacturaScripts; aviso al cambiar a Emitida:', emitErr);
      }
    }

    if (isInvoice && isPaid && docId) {
      try {
        const recs = await this.request('GET', 'reciboclientes', {
          query: { 'filter[idfactura]': docId, limit: 20 },
        }).catch(() => []);
        const payDate = doc.date || new Date().toISOString().slice(0, 10);
        for (const r of Array.isArray(recs) ? recs : []) {
          if (!toBool(r.pagado)) {
            await this.request('PUT', `reciboclientes/${encodeURIComponent(r.idrecibo)}`, {
              form: { pagado: 1, fechapago: payDate, codpago: payCode || r.codpago || 'CONT' },
            }).catch(() => {});
          }
        }
      } catch {}
    }

    const stateName = isInvoice
      ? isEditable
        ? this.docStatesById.get(Number(created.idestado))?.nombre || 'Boceto'
        : this.docStatesById.get(this.invoiceEmitStateId || 11)?.nombre || 'Emitida'
      : this.docStatesById.get(Number(created.idestado))?.nombre || (isEditable ? 'Abierto' : 'Cerrado');

    return {
      id: docId,
      ref: docRef,
      model: `FacturaScripts ${endpoint}`,
      editable: isEditable,
      stateName,
      record: {
        ...doc,
        id: docId,
        ref: docRef,
        editable: isEditable,
        stateName,
        totals,
        paymentInfo,
        lines: validLines,
      },
    };
  }

  async getRecentDocuments() {
    const [facRes, albRes, pedRes, preRes] = await Promise.allSettled([
      this.request('GET', 'facturaclientes', { query: { 'sort[idfactura]': 'DESC', limit: 20 } }),
      this.request('GET', 'albaranclientes', { query: { 'sort[idalbaran]': 'DESC', limit: 15 } }),
      this.request('GET', 'pedidoclientes', { query: { 'sort[idpedido]': 'DESC', limit: 10 } }),
      this.request('GET', 'presupuestoclientes', { query: { 'sort[idpresupuesto]': 'DESC', limit: 10 } }),
    ]);

    const results = [];
    const pushRows = (res, idField, typeId, typeLabel) => {
      if (res.status !== 'fulfilled' || !Array.isArray(res.value)) return;
      for (const row of res.value) {
        const stateInfo = row.idestado != null ? this.docStatesById.get(Number(row.idestado)) : null;
        const editable = toBool(row.editable);
        const stateName = stateInfo?.nombre || (editable ? 'Abierto' : 'Cerrado');
        results.push({
          id: row[idField] ?? row.codigo,
          ref: row.codigo || `${typeLabel} #${row[idField]}`,
          typeId,
          typeLabel,
          date: normalizeFsDate(row.fecha),
          customer: { name: row.nombrecliente || row.codcliente || '' },
          totals: { grandTotal: Number(row.total || 0) },
          idestado: row.idestado ?? null,
          editable,
          state: stateName,
        });
      }
    };

    pushRows(facRes, 'idfactura', 'invoice', 'Factura');
    pushRows(albRes, 'idalbaran', 'delivery', 'Albarán');
    pushRows(pedRes, 'idpedido', 'order', 'Pedido');
    pushRows(preRes, 'idpresupuesto', 'quotation', 'Presupuesto');

    return results.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  async searchDocumentsForCopy(filters = {}) {
    const types = Array.isArray(filters.docTypes) ? filters.docTypes : [];
    if (types.length === 0) return [];

    const wantAlb = types.includes('delivery_unbilled') || types.includes('delivery_billed');
    const wantFac = types.includes('invoice') || types.includes('simplified');
    const wantPed = types.includes('order');
    const wantPre = types.includes('proforma') || types.includes('quotation');

    const baseQuery = { limit: 80 };
    if (filters.customerId != null && String(filters.customerId) !== '') {
      baseQuery['filter[codcliente]'] = String(filters.customerId);
    } else if (filters.customerCode && /^[a-zA-Z0-9_-]+$/.test(filters.customerCode.trim())) {
      // Si coincide exactamente con algún cliente en caché, filtramos en servidor
      const q = filters.customerCode.trim().toLowerCase();
      const cached = (this.client.cachedCustomers || []).find(
        (c) => String(c.code || '').toLowerCase() === q
      );
      if (cached) {
        baseQuery['filter[codcliente]'] = String(cached.codcliente || cached.id);
      }
    }

    const jobs = [];
    if (wantAlb) {
      jobs.push(
        this.request('GET', 'albaranclientes', {
          query: { ...baseQuery, 'sort[idalbaran]': 'DESC' },
        }).then((rows) => ({ kind: 'albaran', rows }))
      );
    }
    if (wantFac) {
      jobs.push(
        this.request('GET', 'facturaclientes', {
          query: { ...baseQuery, 'sort[idfactura]': 'DESC' },
        }).then((rows) => ({ kind: 'factura', rows }))
      );
    }
    if (wantPed) {
      jobs.push(
        this.request('GET', 'pedidoclientes', {
          query: { ...baseQuery, 'sort[idpedido]': 'DESC' },
        }).then((rows) => ({ kind: 'pedido', rows }))
      );
    }
    if (wantPre) {
      jobs.push(
        this.request('GET', 'presupuestoclientes', {
          query: { ...baseQuery, 'sort[idpresupuesto]': 'DESC' },
        }).then((rows) => ({ kind: 'presupuesto', rows }))
      );
    }

    const settled = await Promise.allSettled(jobs);
    const docs = [];

    for (const res of settled) {
      if (res.status !== 'fulfilled' || !Array.isArray(res.value?.rows)) continue;
      const { kind, rows } = res.value;

      for (const row of rows) {
        const editable = row.editable !== undefined ? toBool(row.editable) : true;
        const stateInfo = row.idestado != null ? this.docStatesById.get(Number(row.idestado)) : null;
        let typeId = 'invoice';
        let typeLabel = 'Factura';
        let sourceModel = 'facturaclientes';
        let sourceId = row.idfactura;

        if (kind === 'albaran') {
          sourceModel = 'albaranclientes';
          sourceId = row.idalbaran;
          typeId = editable ? 'delivery_unbilled' : 'delivery_billed';
          typeLabel = editable ? 'Albarán no facturado' : 'Albarán facturado';
        } else if (kind === 'factura') {
          sourceModel = 'facturaclientes';
          sourceId = row.idfactura;
          const isSimp =
            (this.resolvedSerieSimplified !== this.resolvedSerie && row.codserie === this.resolvedSerieSimplified) ||
            /simpl|tpv/i.test(`${row.observaciones || ''} ${row.codserie || ''}`);
          typeId = isSimp ? 'simplified' : 'invoice';
          typeLabel = isSimp ? 'Factura simplificada' : 'Factura';
        } else if (kind === 'pedido') {
          sourceModel = 'pedidoclientes';
          sourceId = row.idpedido;
          typeId = 'order';
          typeLabel = 'Pedido';
        } else if (kind === 'presupuesto') {
          sourceModel = 'presupuestoclientes';
          sourceId = row.idpresupuesto;
          const isProforma = /proforma/i.test(row.observaciones || '');
          typeId = isProforma ? 'proforma' : 'quotation';
          typeLabel = isProforma ? 'Proforma' : 'Presupuesto';
        }

        const date = normalizeFsDate(row.fecha);
        const item = {
          id: `${sourceModel}-${sourceId}`,
          sourceId,
          sourceModel,
          ref: row.codigo || `${typeLabel} #${sourceId}`,
          serie: row.codserie || '',
          number: String(row.numero ?? row.codigo ?? sourceId ?? ''),
          typeId,
          typeLabel,
          date,
          fiscalYear: date.slice(0, 4),
          customer: {
            id: row.codcliente || '',
            code: row.codcliente || '',
            name: row.nombrecliente || row.codcliente || '',
          },
          state: stateInfo?.nombre || (editable ? 'Pendiente / Abierto' : 'Cerrado'),
          totals: { grandTotal: Number(row.total || 0) },
        };

        if (this.client._matchesCopyFilters(item, filters)) {
          docs.push(item);
        }
      }
    }

    return docs.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  async getDocumentLinesForCopy(docSummary) {
    if (!docSummary || docSummary.sourceId == null) return [];
    const map = {
      facturaclientes: { endpoint: 'lineafacturaclientes', fk: 'idfactura' },
      albaranclientes: { endpoint: 'lineaalbaranclientes', fk: 'idalbaran' },
      pedidoclientes: { endpoint: 'lineapedidoclientes', fk: 'idpedido' },
      presupuestoclientes: { endpoint: 'lineapresupuestoclientes', fk: 'idpresupuesto' },
    };
    const cfg = map[docSummary.sourceModel];
    if (!cfg) return [];

    let rawLines = [];
    try {
      rawLines = await this.request('GET', cfg.endpoint, {
        query: { [`filter[${cfg.fk}]`]: docSummary.sourceId, 'sort[orden]': 'ASC', limit: 200 },
      });
    } catch {
      rawLines = await this.request('GET', cfg.endpoint, {
        query: { [`filter[${cfg.fk}]`]: docSummary.sourceId, limit: 200 },
      }).catch(() => []);
    }

    const products = this.client.cachedProducts || (await this.client.getProducts().catch(() => []));
    const byCode = new Map((products || []).map((p) => [String(p.code || '').toLowerCase(), p]));

    return (Array.isArray(rawLines) ? rawLines : []).map((l) => {
      const ref = String(l.referencia || '').trim();
      const prod = ref ? byCode.get(ref.toLowerCase()) : null;
      const qty = Number(l.cantidad ?? 1) || 1;
      const price = Number(l.pvpunitario ?? 0);
      const discount = Number(l.dtopor ?? 0);
      const taxRate =
        l.iva !== undefined && l.iva !== null
          ? Number(l.iva)
          : (l.codimpuesto && this.taxByCode.has(l.codimpuesto) ? this.taxByCode.get(l.codimpuesto) : prod?.taxRate ?? 21);

      return {
        productId: prod?.id || ref || null,
        code: ref || prod?.code || '',
        description: l.descripcion || prod?.name || ref || 'Artículo',
        qty,
        price,
        discount,
        taxRate,
        codimpuesto: l.codimpuesto || prod?.codimpuesto || this.codeByRate.get(taxRate) || 'IVA21',
        cost: Number(prod?.cost ?? 0),
        stock: prod?.stock ?? null,
        subtotal: Math.round(qty * price * (1 - discount / 100) * 100) / 100,
      };
    });
  }

  async getUsers() {
    try {
      const users = await this.request('GET', 'users', { query: { limit: 100 } });
      const list = [];
      const seen = new Set();
      if (Array.isArray(users)) {
        for (const u of users) {
          if (u.enabled === false) continue;
          const nick = String(u.nick || '').trim();
          if (!nick || seen.has(nick.toLowerCase())) continue;
          seen.add(nick.toLowerCase());
          list.push({
            username: nick,
            name: nick,
            role: u.admin ? 'Administrador FS' : 'Usuario FS',
            pin: '',
            source: 'facturascripts',
          });
        }
      }
      return list;
    } catch {
      return [];
    }
  }

  async saveCustomer(data) {
    const form = {
      nombre: String(data.name || '').trim(),
      razonsocial: String(data.commercialName || data.name || '').trim(),
      cifnif: String(data.vat || '').trim(),
      telefono1: String(data.phone || '').trim(),
      email: String(data.email || '').trim(),
      observaciones: String(data.notes || '').trim(),
    };
    if (data.pricelistId) form.codtarifa = String(data.pricelistId);
    if (data.codpago) form.codpago = String(data.codpago);

    const existingCode = String(data.codcliente || data.code || '').trim();
    let res;
    if (data.isEdit && existingCode) {
      res = await this.request('PUT', `clientes/${encodeURIComponent(existingCode)}`, { form });
    } else {
      if (existingCode) form.codcliente = existingCode;
      res = await this.request('POST', 'clientes', { form });
    }
    this.client.cachedCustomers = null;
    return res?.data || res;
  }

  async getSuppliers(forceRefresh = false) {
    if (!forceRefresh && this.client.cachedSuppliers) {
      return this.client.cachedSuppliers;
    }
    const [provs, contacts, payMethods, subcuentas] = await Promise.all([
      this.fetchAll('proveedores', { 'sort[nombre]': 'ASC' }, 'codproveedor', 1000),
      this.fetchAll('contactos', {}, 'idcontacto', 1000).catch(() => []),
      this.fetchAll('formapagos', {}, 'codpago', 500).catch(() => []),
      this.fetchAll('subcuentas', { 'filter[codcuenta]': '400' }, 'idsubcuenta', 1000).catch(() => []),
    ]);

    const contactById = new Map();
    const contactByProv = new Map();
    for (const ct of Array.isArray(contacts) ? contacts : []) {
      if (ct.idcontacto !== undefined && ct.idcontacto !== null) {
        contactById.set(Number(ct.idcontacto), ct);
      }
      if (ct.codproveedor !== undefined && ct.codproveedor !== null && String(ct.codproveedor).trim() !== '') {
        const pk = String(ct.codproveedor);
        if (!contactByProv.has(pk)) contactByProv.set(pk, ct);
      }
    }
    const payNames = new Map();
    for (const pm of Array.isArray(payMethods) ? payMethods : []) {
      payNames.set(pm.codpago, pm.descripcion || pm.codpago);
    }
    const subByCode = new Map();
    for (const sc of Array.isArray(subcuentas) ? subcuentas : []) {
      const code = String(sc.codsubcuenta || '').trim();
      if (!code) continue;
      const prev = subByCode.get(code) || 0;
      subByCode.set(code, +(prev + (Number(sc.haber || 0) - Number(sc.debe || 0))).toFixed(2));
    }

    this.client.cachedSuppliers = (Array.isArray(provs) ? provs : [])
      .filter((p) => !toBool(p.debaja))
      .map((p) => {
        const ct = contactById.get(Number(p.idcontacto)) || contactByProv.get(String(p.codproveedor)) || null;
        const codSub = String(p.codsubcuenta || '').trim();
        return {
          id: p.codproveedor,
          code: p.codproveedor,
          codproveedor: p.codproveedor,
          name: p.razonsocial || p.nombre || `Proveedor ${p.codproveedor}`,
          commercialName: p.nombre || p.razonsocial || '',
          vat: p.cifnif || '',
          address: ct?.direccion || '',
          city: ct?.ciudad || '',
          zip: ct?.codpostal || '',
          province: ct?.provincia || '',
          phone: p.telefono1 || p.telefono2 || ct?.telefono1 || '',
          email: p.email || ct?.email || '',
          codpago: p.codpago || '',
          paymentTerm: (p.codpago && payNames.get(p.codpago)) || p.codpago || 'Contado',
          codsubcuenta: codSub,
          balance: codSub && subByCode.has(codSub) ? subByCode.get(codSub) : 0,
          notes: (p.observaciones || '').trim(),
          active: true,
        };
      });
    return this.client.cachedSuppliers;
  }

  async saveSupplier(data) {
    const form = {
      nombre: String(data.commercialName || data.name || '').trim(),
      razonsocial: String(data.name || '').trim(),
      cifnif: String(data.vat || '').trim(),
      telefono1: String(data.phone || '').trim(),
      email: String(data.email || '').trim(),
      observaciones: String(data.notes || '').trim(),
    };
    if (data.codpago) form.codpago = String(data.codpago);

    const existingCode = String(data.codproveedor || data.code || '').trim();
    let res;
    if (data.isEdit && existingCode) {
      res = await this.request('PUT', `proveedores/${encodeURIComponent(existingCode)}`, { form });
    } else {
      if (existingCode) form.codproveedor = existingCode;
      res = await this.request('POST', 'proveedores', { form });
    }
    this.client.cachedSuppliers = null;
    return res?.data || res;
  }

  async getPurchaseDocuments() {
    const [facRes, albRes, pedRes, preRes] = await Promise.allSettled([
      this.request('GET', 'facturaproveedores', { query: { 'sort[idfactura]': 'DESC', limit: 150 } }),
      this.request('GET', 'albaranproveedores', { query: { 'sort[idalbaran]': 'DESC', limit: 150 } }),
      this.request('GET', 'pedidoproveedores', { query: { 'sort[idpedido]': 'DESC', limit: 100 } }),
      this.request('GET', 'presupuestoproveedores', { query: { 'sort[idpresupuesto]': 'DESC', limit: 100 } }),
    ]);

    const docs = [];
    if (facRes.status === 'fulfilled' && Array.isArray(facRes.value)) {
      for (const f of facRes.value) {
        const isRef = Number(f.total || 0) < 0;
        docs.push({
          id: `fprov-${f.idfactura}`,
          sourceModel: 'facturaproveedores',
          sourceId: Number(f.idfactura),
          ref: f.codigo || `FPROV #${f.idfactura}`,
          docNum: f.codigo || `FPROV #${f.idfactura}`,
          docType: isRef ? 'Devolución Compra' : 'Factura Compra',
          isPurchase: true,
          date: normalizeFsDate(f.fecha),
          supplierCode: f.codproveedor || '',
          supplier: f.nombre || f.codproveedor || '-',
          state: f.pagada ? 'Pagada' : 'Pendiente pago',
          paid: Boolean(f.pagada),
          netBase: Number(f.neto || 0),
          totalVat: Number(f.totaliva || 0),
          grandTotal: Number(f.total || 0),
        });
      }
    }
    if (albRes.status === 'fulfilled' && Array.isArray(albRes.value)) {
      for (const a of albRes.value) {
        docs.push({
          id: `aprov-${a.idalbaran}`,
          sourceModel: 'albaranproveedores',
          sourceId: Number(a.idalbaran),
          ref: a.codigo || `APROV #${a.idalbaran}`,
          docNum: a.codigo || `APROV #${a.idalbaran}`,
          docType: 'Albarán Compra',
          isPurchase: true,
          date: normalizeFsDate(a.fecha),
          supplierCode: a.codproveedor || '',
          supplier: a.nombre || a.codproveedor || '-',
          state: a.editable ? 'Pendiente facturar' : 'Facturado',
          paid: !a.editable,
          netBase: Number(a.neto || 0),
          totalVat: Number(a.totaliva || 0),
          grandTotal: Number(a.total || 0),
        });
      }
    }
    if (pedRes.status === 'fulfilled' && Array.isArray(pedRes.value)) {
      for (const p of pedRes.value) {
        docs.push({
          id: `pprov-${p.idpedido}`,
          sourceModel: 'pedidoproveedores',
          sourceId: Number(p.idpedido),
          ref: p.codigo || `PPROV #${p.idpedido}`,
          docNum: p.codigo || `PPROV #${p.idpedido}`,
          docType: 'Pedido Compra',
          isPurchase: true,
          date: normalizeFsDate(p.fecha),
          supplierCode: p.codproveedor || '',
          supplier: p.nombre || p.codproveedor || '-',
          state: p.editable ? 'Pendiente recibir' : 'Recibido',
          paid: !p.editable,
          netBase: Number(p.neto || 0),
          totalVat: Number(p.totaliva || 0),
          grandTotal: Number(p.total || 0),
        });
      }
    }
    if (preRes.status === 'fulfilled' && Array.isArray(preRes.value)) {
      for (const pr of preRes.value) {
        docs.push({
          id: `prprov-${pr.idpresupuesto}`,
          sourceModel: 'presupuestoproveedores',
          sourceId: Number(pr.idpresupuesto),
          ref: pr.codigo || `PRPROV #${pr.idpresupuesto}`,
          docNum: pr.codigo || `PRPROV #${pr.idpresupuesto}`,
          docType: 'Presupuesto Compra',
          isPurchase: true,
          date: normalizeFsDate(pr.fecha),
          supplierCode: pr.codproveedor || '',
          supplier: pr.nombre || pr.codproveedor || '-',
          state: pr.editable ? 'Pendiente' : 'Aprobado',
          paid: !pr.editable,
          netBase: Number(pr.neto || 0),
          totalVat: Number(pr.totaliva || 0),
          grandTotal: Number(pr.total || 0),
        });
      }
    }
    return docs.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  async savePurchaseDocument(purchaseDoc) {
    const typeId = purchaseDoc.typeId || '';
    const dt = String(purchaseDoc.docType || '').toLowerCase();
    const isRefund = typeId === 'purchase_refund' || dt.includes('devolu');
    let endpoint = 'crearFacturaProveedor';
    if (typeId === 'purchase_delivery' || dt.includes('albar')) endpoint = 'crearAlbaranProveedor';
    else if (typeId === 'purchase_order' || dt.includes('pedido')) endpoint = 'crearPedidoProveedor';
    else if (typeId === 'purchase_quotation' || dt.includes('presup')) endpoint = 'crearPresupuestoProveedor';

    const lineas = (purchaseDoc.lines || []).map((l) => {
      const rawQty = Number(l.qty || 1);
      return {
        referencia: l.code || '',
        descripcion: l.description || l.code || 'Artículo',
        cantidad: isRefund ? -Math.abs(rawQty) : rawQty,
        pvpunitario: Number(l.price || 0),
        dtopor: Number(l.discount || 0),
        codimpuesto: this.codeByRate?.get(Number(l.taxRate ?? 21)) || 'IVA21',
      };
    });
    const notesText = isRefund
      ? `[DEVOLUCIÓN DE COMPRA] ${purchaseDoc.notes || ''}`.trim()
      : (purchaseDoc.notes || '');
    const form = {
      codproveedor: String(purchaseDoc.supplierCode || ''),
      fecha: purchaseDoc.date || new Date().toISOString().slice(0, 10),
      observaciones: notesText,
      lineas: JSON.stringify(lineas),
    };
    if (this.codalmacen) form.codalmacen = this.codalmacen;
    if (purchaseDoc.codpago) form.codpago = purchaseDoc.codpago;
    const res = await this.request('POST', endpoint, { form });
    const savedDoc = res?.doc || res?.data || res;
    return {
      ref: savedDoc?.codigo || `${endpoint} OK`,
      id: savedDoc?.idfactura || savedDoc?.idalbaran || savedDoc?.idpedido || savedDoc?.idpresupuesto || null,
      raw: savedDoc,
    };
  }

  async getCustomerReceipts() {
    const [receipts, customers, payMethods] = await Promise.all([
      this.request('GET', 'reciboclientes', { query: { 'sort[idrecibo]': 'DESC', limit: 300 } }).catch(() => []),
      this.client.cachedCustomers ? Promise.resolve(this.client.cachedCustomers) : this.getCustomers().catch(() => []),
      this.fetchAll('formapagos', {}, 'codpago', 500).catch(() => []),
    ]);
    const custMap = new Map((customers || []).map((c) => [String(c.codcliente || c.code), c.name]));
    const payMap = new Map((payMethods || []).map((p) => [p.codpago, p.descripcion || p.codpago]));

    return (Array.isArray(receipts) ? receipts : []).map((r) => ({
      id: r.idrecibo,
      idfactura: r.idfactura || null,
      idempresa: r.idempresa || 1,
      coddivisa: r.coddivisa || 'EUR',
      numero: Number(r.numero || 1),
      sourceModel: 'facturaclientes',
      sourceId: Number(r.idfactura || 0),
      docNum: r.codigofactura || '',
      code: r.codigofactura ? `${r.codigofactura} #${r.numero || 1}` : `REC #${r.idrecibo}`,
      docRef: r.codigofactura || `FAC #${r.idfactura || ''}`,
      customerCode: r.codcliente || '',
      customerName: custMap.get(String(r.codcliente || '')) || r.codcliente || '-',
      date: normalizeFsDate(r.fecha),
      dueDate: normalizeFsDate(r.vencimiento),
      amount: Number(r.importe || 0),
      paid: Boolean(r.pagado),
      paidDate: normalizeFsDate(r.fechapago),
      codpago: r.codpago || '',
      paymentMethod: (r.codpago && payMap.get(r.codpago)) || r.codpago || '-',
      notes: (r.observaciones || '').trim(),
    }));
  }

  async markCustomerReceiptPaid(receipt, paymentInfo = {}) {
    const today = paymentInfo.paidDate || new Date().toISOString().slice(0, 10);
    const origAmount = +Number(receipt.amount || 0).toFixed(2);
    const reqAmount = paymentInfo.amount !== undefined ? +Number(paymentInfo.amount).toFixed(2) : origAmount;
    const payAmount = reqAmount > 0 ? Math.min(origAmount, reqAmount) : origAmount;
    const isPartial = origAmount > 0 && payAmount > 0 && payAmount < origAmount - 0.005;
    const remaining = isPartial ? +(origAmount - payAmount).toFixed(2) : 0;

    const form = { pagado: 1, fechapago: today };
    if (paymentInfo.codpago) form.codpago = paymentInfo.codpago;
    if (isPartial) form.importe = payAmount.toFixed(2);
    const obsText = [
      receipt.notes || '',
      isPartial ? `Entrega parcial (${payAmount.toFixed(2)} € de ${origAmount.toFixed(2)} €)` : '',
      paymentInfo.notes || '',
    ].filter(Boolean).join(' | ');
    if (obsText) form.observaciones = obsText;

    const res = await this.request('PUT', `reciboclientes/${encodeURIComponent(receipt.id)}`, { form });

    if (isPartial && remaining > 0) {
      const remForm = {
        codcliente: receipt.customerCode || '',
        idempresa: receipt.idempresa || 1,
        coddivisa: receipt.coddivisa || 'EUR',
        codpago: this._resolveCreditCodPago(),
        fecha: today,
        vencimiento: receipt.dueDate || today,
        importe: remaining.toFixed(2),
        pagado: 0,
        numero: Number(receipt.numero || 1) + 1,
        observaciones: `Resto pendiente de ${receipt.docRef || receipt.code}`,
      };
      if (receipt.idfactura) remForm.idfactura = receipt.idfactura;
      if (receipt.docRef) remForm.codigofactura = receipt.docRef;
      await this.request('POST', 'reciboclientes', { form: remForm });
    }

    this.client.customerStatusCache?.clear();
    return { ...(res?.data || res), isPartial, paidAmount: payAmount, remaining };
  }

  _resolveCreditCodPago() {
    const methods = this.client.cachedPaymentMethods || [];
    const exactFp2 = methods.find((m) => String(m.codpago || '').toUpperCase() === 'FP2');
    if (exactFp2) return exactFp2.codpago;
    const byName = methods.find((m) => {
      const lbl = String(`${m.codpago || ''} ${m.name || ''}`)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return /cred/i.test(lbl);
    });
    if (byName) return byName.codpago;
    const anyCredit = methods.find((m) => m.type === 'credit');
    return anyCredit?.codpago || 'FP2';
  }

  async _reconcileInvoiceReceipts(isPurchase, receipt, forceCreditMethod = false) {
    const idfactura = Number(receipt?.idfactura || receipt?.sourceId || 0);
    if (!idfactura) return;
    const invEp = isPurchase ? 'facturaproveedores' : 'facturaclientes';
    const recEp = isPurchase ? 'reciboproveedores' : 'reciboclientes';
    const partyKey = isPurchase ? 'codproveedor' : 'codcliente';
    const partyVal = isPurchase ? (receipt.supplierCode || '') : (receipt.customerCode || '');
    const creditCodPago = this._resolveCreditCodPago();

    try {
      const [inv, allRecs] = await Promise.all([
        this.request('GET', `${invEp}/${idfactura}`).catch(() => null),
        this.request('GET', recEp, { query: { 'filter[idfactura]': idfactura, limit: 100 } }).catch(() => []),
      ]);
      if (!inv || inv.total === undefined || inv.total === null) return;

      const invoiceTotal = +Number(inv.total || 0).toFixed(2);
      const recs = Array.isArray(allRecs) ? allRecs : [];
      const paidRecs = recs.filter((r) => toBool(r.pagado));
      const unpaidRecs = recs.filter((r) => !toBool(r.pagado));
      const paidSum = +paidRecs.reduce((s, r) => s + Number(r.importe || 0), 0).toFixed(2);
      const neededUnpaid = +Math.max(0, invoiceTotal - paidSum).toFixed(2);

      if (unpaidRecs.length > 0) {
        if (neededUnpaid <= 0.005) {
          for (const u of unpaidRecs) {
            await this.request('DELETE', `${recEp}/${encodeURIComponent(u.idrecibo)}`).catch(() => {});
          }
        } else {
          // Consolidar en el primer recibo pendiente con el importe real restante de la factura
          const primary = unpaidRecs[0];
          const form = {
            importe: neededUnpaid.toFixed(2),
            pagado: 0,
            fechapago: '',
          };
          if (forceCreditMethod) {
            form.codpago = creditCodPago;
          }
          if (paidSum <= 0.005) {
            form.observaciones = '';
          }
          await this.request('PUT', `${recEp}/${encodeURIComponent(primary.idrecibo)}`, { form });
          for (let i = 1; i < unpaidRecs.length; i++) {
            await this.request('DELETE', `${recEp}/${encodeURIComponent(unpaidRecs[i].idrecibo)}`).catch(() => {});
          }
        }
      } else if (neededUnpaid > 0.005) {
        // Si se borraron todos los recibos, regenerar el recibo pendiente por el importe total restante en Crédito
        const today = new Date().toISOString().slice(0, 10);
        const newForm = {
          [partyKey]: inv[partyKey] || partyVal,
          idfactura,
          codigofactura: inv.codigo || receipt.docRef || '',
          idempresa: inv.idempresa || receipt.idempresa || 1,
          coddivisa: inv.coddivisa || receipt.coddivisa || 'EUR',
          codpago: forceCreditMethod ? creditCodPago : (inv.codpago || creditCodPago),
          fecha: inv.fecha ? normalizeFsDate(inv.fecha) : today,
          vencimiento: receipt.dueDate || today,
          importe: neededUnpaid.toFixed(2),
          pagado: 0,
          numero: paidRecs.length + 1,
        };
        await this.request('POST', recEp, { form: newForm });
      }
    } catch (err) {
      console.warn('Aviso al cuadrar recibos con total de factura:', err);
    }
  }

  async updateCustomerReceipt(receipt, updates = {}) {
    const isPaid = updates.paid !== undefined ? Boolean(updates.paid) : Boolean(receipt.paid);
    const form = {
      pagado: isPaid ? 1 : 0,
      fechapago: isPaid ? (updates.paidDate || receipt.paidDate || new Date().toISOString().slice(0, 10)) : '',
    };
    if (updates.amount !== undefined && Number(updates.amount) > 0) {
      form.importe = Number(updates.amount).toFixed(2);
    }
    if (updates.codpago !== undefined) form.codpago = updates.codpago;
    if (updates.notes !== undefined) form.observaciones = updates.notes;
    const res = await this.request('PUT', `reciboclientes/${encodeURIComponent(receipt.id)}`, { form });
    await this._reconcileInvoiceReceipts(false, receipt);
    this.client.customerStatusCache?.clear();
    return res?.data || res;
  }

  async deleteCustomerReceipt(receipt, mode = 'delete') {
    if (mode === 'revert') {
      return this.updateCustomerReceipt(receipt, { paid: false, paidDate: '', codpago: this._resolveCreditCodPago() });
    }
    const res = await this.request('DELETE', `reciboclientes/${encodeURIComponent(receipt.id)}`);
    await this._reconcileInvoiceReceipts(false, receipt, true);
    this.client.customerStatusCache?.clear();
    return res;
  }

  async getSupplierReceipts() {
    const [receipts, suppliers, payMethods] = await Promise.all([
      this.request('GET', 'reciboproveedores', { query: { 'sort[idrecibo]': 'DESC', limit: 300 } }).catch(() => []),
      this.client.cachedSuppliers ? Promise.resolve(this.client.cachedSuppliers) : this.getSuppliers().catch(() => []),
      this.fetchAll('formapagos', {}, 'codpago', 500).catch(() => []),
    ]);
    const supMap = new Map((suppliers || []).map((s) => [String(s.codproveedor || s.code), s.name]));
    const payMap = new Map((payMethods || []).map((p) => [p.codpago, p.descripcion || p.codpago]));

    return (Array.isArray(receipts) ? receipts : []).map((r) => ({
      id: r.idrecibo,
      idfactura: r.idfactura || null,
      idempresa: r.idempresa || 1,
      coddivisa: r.coddivisa || 'EUR',
      numero: Number(r.numero || 1),
      sourceModel: 'facturaproveedores',
      sourceId: Number(r.idfactura || 0),
      docNum: r.codigofactura || '',
      code: r.codigofactura ? `${r.codigofactura} #${r.numero || 1}` : `PAG #${r.idrecibo}`,
      docRef: r.codigofactura || `FPROV #${r.idfactura || ''}`,
      supplierCode: r.codproveedor || '',
      supplierName: supMap.get(String(r.codproveedor || '')) || r.codproveedor || '-',
      date: normalizeFsDate(r.fecha),
      dueDate: normalizeFsDate(r.vencimiento),
      amount: Number(r.importe || 0),
      paid: Boolean(r.pagado),
      paidDate: normalizeFsDate(r.fechapago),
      codpago: r.codpago || '',
      paymentMethod: (r.codpago && payMap.get(r.codpago)) || r.codpago || '-',
      notes: (r.observaciones || '').trim(),
    }));
  }

  async markSupplierReceiptPaid(receipt, paymentInfo = {}) {
    const today = paymentInfo.paidDate || new Date().toISOString().slice(0, 10);
    const origAmount = +Number(receipt.amount || 0).toFixed(2);
    const reqAmount = paymentInfo.amount !== undefined ? +Number(paymentInfo.amount).toFixed(2) : origAmount;
    const payAmount = reqAmount > 0 ? Math.min(origAmount, reqAmount) : origAmount;
    const isPartial = origAmount > 0 && payAmount > 0 && payAmount < origAmount - 0.005;
    const remaining = isPartial ? +(origAmount - payAmount).toFixed(2) : 0;

    const form = { pagado: 1, fechapago: today };
    if (paymentInfo.codpago) form.codpago = paymentInfo.codpago;
    if (isPartial) form.importe = payAmount.toFixed(2);
    const obsText = [
      receipt.notes || '',
      isPartial ? `Pago parcial (${payAmount.toFixed(2)} € de ${origAmount.toFixed(2)} €)` : '',
      paymentInfo.notes || '',
    ].filter(Boolean).join(' | ');
    if (obsText) form.observaciones = obsText;

    const res = await this.request('PUT', `reciboproveedores/${encodeURIComponent(receipt.id)}`, { form });

    if (isPartial && remaining > 0) {
      const remForm = {
        codproveedor: receipt.supplierCode || '',
        idempresa: receipt.idempresa || 1,
        coddivisa: receipt.coddivisa || 'EUR',
        codpago: this._resolveCreditCodPago(),
        fecha: today,
        vencimiento: receipt.dueDate || today,
        importe: remaining.toFixed(2),
        pagado: 0,
        numero: Number(receipt.numero || 1) + 1,
        observaciones: `Resto pendiente de ${receipt.docRef || receipt.code}`,
      };
      if (receipt.idfactura) remForm.idfactura = receipt.idfactura;
      if (receipt.docRef) remForm.codigofactura = receipt.docRef;
      await this.request('POST', 'reciboproveedores', { form: remForm });
    }

    this.client.cachedSuppliers = null;
    return { ...(res?.data || res), isPartial, paidAmount: payAmount, remaining };
  }

  async updateSupplierReceipt(receipt, updates = {}) {
    const isPaid = updates.paid !== undefined ? Boolean(updates.paid) : Boolean(receipt.paid);
    const form = {
      pagado: isPaid ? 1 : 0,
      fechapago: isPaid ? (updates.paidDate || receipt.paidDate || new Date().toISOString().slice(0, 10)) : '',
    };
    if (updates.amount !== undefined && Number(updates.amount) > 0) {
      form.importe = Number(updates.amount).toFixed(2);
    }
    if (updates.codpago !== undefined) form.codpago = updates.codpago;
    if (updates.notes !== undefined) form.observaciones = updates.notes;
    const res = await this.request('PUT', `reciboproveedores/${encodeURIComponent(receipt.id)}`, { form });
    await this._reconcileInvoiceReceipts(true, receipt);
    this.client.cachedSuppliers = null;
    return res?.data || res;
  }

  async deleteSupplierReceipt(receipt, mode = 'delete') {
    if (mode === 'revert') {
      return this.updateSupplierReceipt(receipt, { paid: false, paidDate: '', codpago: this._resolveCreditCodPago() });
    }
    const res = await this.request('DELETE', `reciboproveedores/${encodeURIComponent(receipt.id)}`);
    await this._reconcileInvoiceReceipts(true, receipt, true);
    this.client.cachedSuppliers = null;
    return res;
  }
}
