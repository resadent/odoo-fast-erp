use serde_json::{json, Value};
use std::time::Duration;
use tauri::State;

struct HttpState {
    client: reqwest::Client,
}

/// Llamada directa JSON-RPC a Odoo desde Rust (sin proxy local ni restricciones CORS).
#[tauri::command]
async fn odoo_jsonrpc(
    state: State<'_, HttpState>,
    odoo_url: String,
    service: String,
    method: String,
    args: Value,
) -> Result<Value, String> {
    let endpoint = format!("{}/jsonrpc", odoo_url.trim_end_matches('/'));
    let payload = json!({
        "jsonrpc": "2.0",
        "method": "call",
        "params": {
            "service": service,
            "method": method,
            "args": args
        },
        "id": 1
    });

    let resp = state
        .client
        .post(&endpoint)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Error conectando con Odoo ({endpoint}): {e}"))?;

    let status = resp.status();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("Respuesta JSON inválida de Odoo ({status}): {e}"))?;

    if !status.is_success() {
        return Err(format!("Odoo HTTP {status}: {body}"));
    }
    if let Some(err) = body.get("error") {
        let msg = err
            .pointer("/data/message")
            .or_else(|| err.get("message"))
            .and_then(|v| v.as_str())
            .unwrap_or("Error JSON-RPC en Odoo");
        return Err(msg.to_string());
    }

    Ok(body.get("result").cloned().unwrap_or(Value::Null))
}

/// Llamada directa API JSON-2 de Odoo 19 (/json/2/<model>/<method>) desde Rust.
#[tauri::command]
async fn odoo_json2(
    state: State<'_, HttpState>,
    odoo_url: String,
    db: String,
    api_key: String,
    model: String,
    method: String,
    body: Value,
) -> Result<Value, String> {
    let endpoint = format!(
        "{}/json/2/{}/{}",
        odoo_url.trim_end_matches('/'),
        model.trim(),
        method.trim()
    );

    let mut req = state
        .client
        .post(&endpoint)
        .header("Authorization", format!("bearer {}", api_key.trim()))
        .json(&body);

    if !db.trim().is_empty() {
        req = req.header("X-Odoo-Database", db.trim());
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Error conectando con Odoo 19 ({endpoint}): {e}"))?;

    let status = resp.status();
    let json_val: Value = resp
        .json()
        .await
        .map_err(|e| format!("Respuesta JSON inválida de Odoo 19 ({status}): {e}"))?;

    if !status.is_success() {
        let msg = json_val
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Error en API JSON-2 de Odoo 19");
        return Err(format!("HTTP {status}: {msg}"));
    }

    Ok(json_val)
}

fn normalize_fs_base(fs_url: &str) -> String {
    let trimmed = fs_url.trim().trim_end_matches('/');
    if let Some(stripped) = trimmed.strip_suffix("/api/3") {
        stripped.trim_end_matches('/').to_string()
    } else {
        trimmed.to_string()
    }
}

fn json_value_to_param_pairs(obj: Option<Value>) -> Vec<(String, String)> {
    let mut pairs = Vec::new();
    if let Some(Value::Object(map)) = obj {
        for (k, v) in map {
            match v {
                Value::Null => {}
                Value::String(s) => pairs.push((k, s)),
                Value::Number(n) => pairs.push((k, n.to_string())),
                Value::Bool(b) => pairs.push((k, if b { "1" } else { "0" }.to_string())),
                other => {
                    if let Ok(s) = serde_json::to_string(&other) {
                        pairs.push((k, s));
                    }
                }
            }
        }
    }
    pairs
}

/// Llamada directa REST API v3 a FacturaScripts desde Rust (sin proxy local ni CORS).
#[tauri::command]
async fn facturascripts_request(
    state: State<'_, HttpState>,
    fs_url: String,
    method: String,
    endpoint: String,
    api_key: String,
    query: Option<Value>,
    form: Option<Value>,
) -> Result<Value, String> {
    let base = normalize_fs_base(&fs_url);
    let clean_endpoint = endpoint.trim().trim_start_matches('/');
    if base.is_empty() || clean_endpoint.is_empty() {
        return Err("Faltan fs_url o endpoint de FacturaScripts".to_string());
    }

    let url = format!("{base}/api/3/{clean_endpoint}");
    let http_method = method.trim().to_uppercase();
    let req_method = reqwest::Method::from_bytes(http_method.as_bytes())
        .map_err(|_| format!("Método HTTP inválido: {http_method}"))?;

    let mut req = state
        .client
        .request(req_method, &url)
        .header("Token", api_key.trim())
        .header("Accept", "application/json");

    let query_pairs = json_value_to_param_pairs(query);
    if !query_pairs.is_empty() {
        req = req.query(&query_pairs);
    }

    if matches!(http_method.as_str(), "POST" | "PUT" | "PATCH") {
        let form_pairs = json_value_to_param_pairs(form);
        if !form_pairs.is_empty() {
            req = req.form(&form_pairs);
        }
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Error conectando con FacturaScripts ({url}): {e}"))?;

    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Error leyendo respuesta de FacturaScripts ({status}): {e}"))?;

    if !status.is_success() {
        if let Ok(json_err) = serde_json::from_str::<Value>(&text) {
            let msg = json_err
                .get("error")
                .or_else(|| json_err.get("message"))
                .and_then(|v| v.as_str())
                .unwrap_or(&text);
            return Err(format!("FacturaScripts HTTP {status}: {msg}"));
        }
        return Err(format!("FacturaScripts HTTP {status}: {text}"));
    }

    if text.trim().is_empty() {
        return Ok(Value::Null);
    }

    serde_json::from_str::<Value>(&text)
        .map_err(|e| format!("Respuesta JSON inválida de FacturaScripts ({status}): {e}"))
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((triple >> 6) & 0x3F) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(triple & 0x3F) as usize] as char } else { '=' });
    }
    out
}

/// Descarga un documento PDF oficial desde FacturaScripts (/api/3/exportar*Cliente/{id}) en Base64.
#[tauri::command]
async fn facturascripts_export_pdf(
    state: State<'_, HttpState>,
    fs_url: String,
    endpoint: String,
    api_key: String,
    query: Option<Value>,
) -> Result<Value, String> {
    let base = normalize_fs_base(&fs_url);
    let clean_endpoint = endpoint.trim().trim_start_matches('/');
    if base.is_empty() || clean_endpoint.is_empty() {
        return Err("Faltan fs_url o endpoint de exportación".to_string());
    }

    let url = format!("{base}/api/3/{clean_endpoint}");
    let mut req = state
        .client
        .get(&url)
        .header("Token", api_key.trim());

    let query_pairs = json_value_to_param_pairs(query);
    if !query_pairs.is_empty() {
        req = req.query(&query_pairs);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Error descargando PDF de FacturaScripts ({url}): {e}"))?;

    let status = resp.status();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/pdf")
        .to_string();

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Error leyendo PDF de FacturaScripts ({status}): {e}"))?;

    if !status.is_success() {
        let text = String::from_utf8_lossy(&bytes);
        if let Ok(json_err) = serde_json::from_str::<Value>(&text) {
            let msg = json_err
                .get("error")
                .or_else(|| json_err.get("message"))
                .and_then(|v| v.as_str())
                .unwrap_or(&text);
            return Err(format!("FacturaScripts HTTP {status}: {msg}"));
        }
        return Err(format!("FacturaScripts HTTP {status}: {text}"));
    }

    Ok(json!({
        "contentType": content_type,
        "base64": base64_encode(&bytes)
    }))
}

fn config_ini_path() -> Result<std::path::PathBuf, String> {
    let exe_path = std::env::current_exe()
        .map_err(|e| format!("No se pudo localizar la carpeta del programa: {e}"))?;
    let exe_dir = exe_path
        .parent()
        .ok_or_else(|| "No se pudo obtener el directorio del ejecutable".to_string())?;
    Ok(exe_dir.join("config.ini"))
}

#[tauri::command]
fn load_config_ini() -> Result<Value, String> {
    let path = config_ini_path()?;
    let path_str = path.to_string_lossy().to_string();
    if !path.exists() {
        return Ok(json!({
            "exists": false,
            "path": path_str,
            "content": ""
        }));
    }
    let content = std::fs::read_to_string(&path)
        .map_err(|e| format!("Error leyendo {path_str}: {e}"))?;
    Ok(json!({
        "exists": true,
        "path": path_str,
        "content": content
    }))
}

#[tauri::command]
fn save_config_ini(content: String) -> Result<Value, String> {
    let path = config_ini_path()?;
    let path_str = path.to_string_lossy().to_string();
    std::fs::write(&path, content.as_bytes())
        .map_err(|e| format!("Error guardando {path_str}: {e}"))?;
    Ok(json!({
        "ok": true,
        "path": path_str
    }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .pool_max_idle_per_host(16)
        .build()
        .expect("No se pudo inicializar el cliente HTTP nativo");

    tauri::Builder::default()
        .manage(HttpState { client })
        .invoke_handler(tauri::generate_handler![
            odoo_jsonrpc,
            odoo_json2,
            facturascripts_request,
            facturascripts_export_pdf,
            load_config_ini,
            save_config_ini
        ])
        .run(tauri::generate_context!())
        .expect("Error ejecutando Odoo FastERP (Tauri)");
}
