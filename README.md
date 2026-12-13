# Odoo FastERP

> **Interfaz de facturación comercial y TPV de alta velocidad, 100 % navegable por teclado, conectada directamente a Odoo (16 / 17 / 18 / 19) y FacturaScripts (API REST v3).**

![Odoo](https://img.shields.io/badge/Odoo-16%20%7C%2017%20%7C%2018%20%7C%2019-714B67?style=flat-square&logo=odoo&logoColor=white)
![FacturaScripts](https://img.shields.io/badge/FacturaScripts-API%20v3-0066CC?style=flat-square)
![Tauri](https://img.shields.io/badge/Desktop-Tauri%202%20%C2%B7%20Rust-24C8D8?style=flat-square&logo=tauri&logoColor=white)
![Frontend](https://img.shields.io/badge/Frontend-Vanilla%20JS%20%C2%B7%20Sin%20Build-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![Teclado](https://img.shields.io/badge/Control-100%25%20Teclado-0A1F36?style=flat-square)

**Odoo FastERP** ofrece un flujo ágil de mostrador y facturación comercial 100 % orientado a teclado encima de **Odoo** y **FacturaScripts**: sin pantallas pesadas, sin recargas entre campos y con **Modo Demo local** incluido para probar toda la operativa al instante sin servidor.

> [!WARNING]
> **Aviso fiscal (España — VeriFactu / RD 1007/2023):** Este proyecto **NO cuenta con Declaración Responsable** ni está certificado como Sistema Informático de Facturación (SIF) conforme al Real Decreto 1007/2023 y la Orden HAC/1177/2024. **No debe utilizarse para emitir facturas sujetas a normativa VeriFactu / RRSIF.** Se distribuye «tal cual» (*as is*) bajo licencia MIT, sin garantías y bajo la exclusiva responsabilidad de quien lo utilice.

---

## Capturas de pantalla

### Pantalla principal de facturación (rejilla 100 % teclado)
![Pantalla principal de Odoo FastERP](docs/screenshots/screen-main.png)

### Consulta de Clientes (`res.partner`) con ficha de tarifas y saldo
![Consulta de clientes en Odoo FastERP](docs/screenshots/screen-customers.png)

### Consulta de Artículos (`product.product`) con costes, stock y tarifas
![Consulta de artículos en Odoo FastERP](docs/screenshots/screen-products.png)

---

## Características principales

- **Operativa 100 % teclado (`Intro` continuo):** avanza por *Cliente → Serie → Fecha → Código → Cantidad (con aviso de stock) → (Coste) → Precio → Descuento → Nueva línea* sin tocar el ratón, con indicador visual opcional de teclas pulsadas (HUD).
- **6 tipos de documento (`Ctrl+N`):** Factura, Factura Simplificada (TPV), Albarán, Pedido, Proforma y Presupuesto.
- **Carga completa paginada sin límites:** descarga clientes (`res.partner`) y artículos + reglas de tarifas (`product.product` / `product.pricelist.item`) en lotes de 1.000 para trabajar con catálogos grandes sin cortes, con hidratación de stock en segundo plano.
- **Scroll virtual fluido:** las listas de Clientes y Artículos mantienen solo las filas visibles en el DOM (`table-layout: fixed`), manteniendo el desplazamiento instantáneo con miles de registros.
- **Búsqueda flexible inteligente:** filtra por cualquier parte del nombre, código, CIF/NIF, EAN o población, ignorando mayúsculas y tildes y admitiendo varias palabras sueltas en cualquier orden.
- **Modo Coste y Margen en tiempo real (`Ctrl+F5`):** detiene el cursor en el coste unitario para ajustar márgenes y beneficio neto por línea y por documento al vuelo.
- **Histórico Cliente / Artículo (`Ctrl+H`):** consulta al instante los últimos precios y descuentos aplicados a ese cliente para ese producto y aplícalos con `Intro`.
- **Aparcado de documentos (`F11`):** aparca tickets o facturas a medias en almacenamiento local y recupéralos después.
- **Impresión dual:** formato **Ticket 80 mm** (TPV) o **A4** (valorado o sin valorar).
- **Modo Demo integrado:** datos de ejemplo realistas (clientes, artículos, tarifas, stock e históricos) listos nada más abrir la app.

---

## Atajos de teclado

| Atajo | Función |
|---|---|
| `Ctrl + N` | Cambiar tipo de documento (Factura, Fra. S. TPV, Albarán, Pedido, Proforma, Presupuesto) |
| `F3` / `F4` en Cliente | **Consulta de Clientes** (`res.partner`) + ventana de **Estado del cliente** |
| `F4` en Código | **Consulta de Artículos** (`product.product`) con costes, stock y tarifas |
| `F4` en Artículos | **Búsqueda Avanzada** (código, descripción, familia, proveedor, solo con stock) |
| `F5` / `F6` en Artículos | **Histórico de Ventas** / **Histórico de Compras** del artículo |
| `Ctrl + F5` | Activar/desactivar **Coste y Margen en tiempo real** |
| `Ctrl + H` | **Histórico de ventas Cliente + Artículo** |
| `F7` / `F8` | Descuento comercial global (%) / Observaciones del documento |
| `F10` | **Cobrar / Cerrar documento** (métodos de cobro o datos de factura + entrega a cuenta + imprimir) |
| `F11` | **Aparcar / Recuperar** documentos en curso |
| `F2` | Buscar y reimprimir documentos recientes |
| `Ctrl + Supr` | Borrar la línea actual |
| `F12` | Configuración de conexión con Odoo / FacturaScripts / Modo Demo |
| `F1` | Ayuda rápida de atajos |
| `Esc` | Volver / Cerrar ventana actual |

---

## Inicio rápido

### Opción 1: Aplicación de escritorio nativa (Tauri 2 + Rust)
En la versión de escritorio, las llamadas a Odoo y FacturaScripts se realizan directamente desde Rust (`reqwest`), **sin necesidad de proxy local ni problemas de CORS**.

Requisitos: **Rust (`cargo`)** y en Windows las **Visual Studio C++ Build Tools** (+ WebView2).

```bash
cargo build --release --manifest-path src-tauri/Cargo.toml
```

El ejecutable compilado se genera en `src-tauri/target/release/odoo-fast-erp.exe` (en Windows).

### Opción 2: Navegador + servidor local ligero (sin instalar dependencias)
- **Windows:** haz doble clic en `INICIAR.bat` (o ejecuta `powershell -ExecutionPolicy Bypass -File server.ps1`). Se abrirá automáticamente en `http://127.0.0.1:8068/`.
- **Linux / macOS / servidor:**
  ```bash
  python3 server.py --port 8068
  ```

---

## Conexión con tu servidor Odoo (`F12`)

1. En Odoo, ve a **Preferencias → Seguridad de la cuenta → Claves API** y genera una API Key (también admite usuario + contraseña por JSON-RPC).
2. En **Odoo FastERP**, pulsa **`F12`** (o haz clic en el indicador superior `MODO DEMO`).
3. Selecciona **Odoo Live**, elige protocolo (**JSON-RPC** o **API JSON-2** de Odoo 19) e introduce **URL**, **Base de Datos**, **Usuario** y **API Key**.
4. Pulsa **Probar conexión** y **`F10`** para guardar.

---

## Conexión con tu servidor FacturaScripts (`F12`)

1. En FacturaScripts, ve a **Administrador → Panel de control → Avanzado** y asegúrate de tener habilitada la **API REST**.
2. Ve a **Administrador → Panel de control → Claves API**, crea una clave con permisos de lectura/escritura sobre clientes, productos, variantes, stocks, tarifas, impuestos, formas de pago y documentos de venta, y cópiala.
3. En **FastERP**, pulsa **`F12`** (o haz clic en el indicador superior `MODO DEMO`).
4. Selecciona **FacturaScripts Live (API REST v3)** e introduce la **URL** de tu servidor (ej. `http://localhost:8000` o `https://tu-dominio.com/facturascripts`) y tu **Clave API / Token**. Opcionalmente puedes indicar códigos de **Almacén** y **Serie** (estándar / TPV).
5. Pulsa **Probar conexión** y **`F10`** para guardar.

---

## Mapeo con modelos de Odoo

- **Presupuesto / Proforma:** `sale.order` (borrador / enviado)
- **Pedido:** `sale.order` confirmado (`action_confirm`)
- **Albarán:** `sale.order` confirmado + validación de `stock.picking` (`button_validate`)
- **Factura / Fra. Simplificada (TPV):** flujo completo `sale.order` → albarán → `account.move` (`out_invoice`, publicada con `action_post`) con respaldo directo a `account.move` y registro de cobro mediante `account.payment.register`.
- **Coste en tiempo real (`Ctrl+F5`):** se envía en `purchase_price` de `sale.order.line` (si `sale_margin` está instalado) y se detalla en las notas del documento.

---

## Mapeo con endpoints de FacturaScripts (API v3)

- **Catálogos y maestros:** `clientes`, `productos`, `variantes`, `stocks` (hidratación en segundo plano), `tarifas`, `impuestos`, `familias`, `formaspagos`, `almacenes`, `series` y `empresas`.
- **Presupuesto / Proforma:** `POST /api/3/crearPresupuestoCliente`
- **Pedido:** `POST /api/3/crearPedidoCliente`
- **Albarán:** `POST /api/3/crearAlbaranCliente`
- **Factura / Fra. Simplificada (TPV):** `POST /api/3/crearFacturaCliente` (incluyendo `pagada=1` cuando se cobra al contado y `codpago` de `formaspagos`).
- **Históricos:** consultas sobre `lineafacturaclientes` / `lineaalbaranclientes` (ventas) y `lineafacturaproveedores` (compras).

---

## Estructura del proyecto

```text
├── public/                    # Interfaz web (HTML, CSS y JS modular sin bundler)
│   ├── index.html
│   ├── css/styles.css
│   └── js/
│       ├── app.js             # Flujo principal, rejilla editable e impresión
│       ├── odoo-api.js        # Cliente transparente (Odoo, FacturaScripts y Demo)
│       ├── facturascripts-api.js # Adaptador FacturaScripts API REST v3
│       ├── modals.js          # Modales navegables por teclado + scroll virtual
│       ├── keyboard.js        # Gestor central de atajos, pila de modales y HUD
│       ├── state.js           # Cálculo de bases, IVA, márgenes y aparcados
│       └── demo-data.js       # Datos de demostración locales
├── src-tauri/                 # Wrapper nativo de escritorio (Tauri 2 + Rust)
│   ├── src/lib.rs             # Comandos nativos odoo_jsonrpc, odoo_json2 y facturascripts_request
│   ├── Cargo.toml
│   └── tauri.conf.json
├── docs/screenshots/          # Capturas para documentación
├── INICIAR.bat                # Arranque rápido en Windows
├── server.ps1                 # Servidor estático + proxy local (PowerShell)
├── server.py                  # Servidor estático + proxy local (Python 3)
└── FastErpServer.cs           # Servidor proxy ligero compilable en C#
```

---

## Aviso legal / Marcas

- **Odoo FastERP** es un proyecto independiente y no está afiliado, respaldado ni patrocinado oficialmente por **Odoo S.A.** ni por **FacturaScripts**. *Odoo* es una marca registrada de Odoo S.A. y *FacturaScripts* es una marca / proyecto independiente.
- Los datos incluidos en el Modo Demo son completamente ficticios.
- Este software **no dispone de Declaración Responsable** ni certificación VeriFactu / RRSIF (RD 1007/2023). Se publica bajo [licencia MIT](LICENSE), sin garantía de ningún tipo.
