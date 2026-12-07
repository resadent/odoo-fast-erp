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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .pool_max_idle_per_host(16)
        .build()
        .expect("No se pudo inicializar el cliente HTTP nativo");

    tauri::Builder::default()
        .manage(HttpState { client })
        .invoke_handler(tauri::generate_handler![odoo_jsonrpc, odoo_json2])
        .run(tauri::generate_context!())
        .expect("Error ejecutando Odoo FastERP (Tauri)");
}
