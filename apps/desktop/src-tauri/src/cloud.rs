//! The window's side of Bambu's cloud: one account, one device list, one send.
//!
//! Everything that knows a URL lives in `shale_host::cloud::api`; this file
//! only holds the account for the life of the process, puts the tokens in the
//! Windows Credential Manager through the same helper the printer's access code
//! uses, and turns the module's errors into strings the pane can show.
//!
//! `SHALE_CLOUD_HOST` points the client somewhere else — a loopback server, in
//! the probe — and exists for the same reason `SHALE_CURA_DIR` does: a thing
//! that can only be tested against the real service is a thing that is not
//! tested.

use std::sync::{Arc, Mutex};

use serde::Serialize;
use shale_host::cloud::{api, devices, Cloud, HttpTransport, SecretStore};

/// The vault, as `SecretStore`. Keys are already scoped by `Shale/` inside the
/// secrets module, so a token and the printer's access code never collide.
pub struct Vault;

impl SecretStore for Vault {
    fn get(&self, key: &str) -> Result<Option<String>, String> {
        crate::secrets::get(key)
    }

    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        crate::secrets::set(key, value)
    }

    fn delete(&self, key: &str) -> Result<(), String> {
        crate::secrets::clear(key)
    }
}

/// The account, and whether the vault has been read yet.
///
/// Reading the vault is a Windows call and it happens on the first command that
/// needs the account, never while the window is being built: a credential store
/// that is slow to answer must not be able to keep the window from appearing.
pub struct CloudState {
    cloud: Mutex<Cloud<HttpTransport>>,
    loaded: std::sync::atomic::AtomicBool,
}

pub fn state() -> CloudState {
    let host = std::env::var("SHALE_CLOUD_HOST").unwrap_or_else(|_| api::GLOBAL_HOST.to_string());
    // A probe signs in against a loopback server with a made-up account; it must
    // not leave those tokens in the real vault, where the next real sign-in
    // would find them and try to refresh somebody's fixture.
    let store: Arc<dyn SecretStore> =
        if std::env::var("SHALE_CLOUD_STORE").as_deref() == Ok("memory") {
            Arc::new(shale_host::cloud::MemoryStore::default())
        } else {
            Arc::new(Vault)
        };
    CloudState {
        cloud: Mutex::new(Cloud::new(&host, Arc::new(HttpTransport), store)),
        loaded: std::sync::atomic::AtomicBool::new(false),
    }
}

pub(crate) fn lock(
    state: &CloudState,
) -> Result<std::sync::MutexGuard<'_, Cloud<HttpTransport>>, String> {
    let mut cloud = state
        .cloud
        .lock()
        .map_err(|_| "the cloud session is in an unknown state; restart Shale".to_string())?;
    if !state.loaded.swap(true, std::sync::atomic::Ordering::SeqCst) {
        cloud.load();
    }
    Ok(cloud)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub signed_in: bool,
    pub account: Option<String>,
    pub host: String,
}

#[tauri::command]
pub fn cloud_state(state: tauri::State<CloudState>) -> Result<Session, String> {
    let cloud = lock(&state)?;
    Ok(Session {
        signed_in: cloud.signed_in(),
        account: cloud.account().map(str::to_string),
        host: cloud.host().to_string(),
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginStep {
    /// True when Bambu wants a code before it will hand out tokens.
    pub needs_code: bool,
    pub tfa_key: Option<String>,
    /// `email` for the message Bambu sends, `authenticator` for an app code.
    pub kind: Option<String>,
}

/// Sign in with the address and the password. When Bambu asks for a code, the
/// code is sent to that address before this returns, so the pane only has to
/// show the field.
#[tauri::command]
pub fn cloud_login(
    state: tauri::State<CloudState>,
    email: String,
    password: String,
) -> Result<LoginStep, String> {
    let mut cloud = lock(&state)?;
    match cloud
        .sign_in(&email, &password)
        .map_err(|err| err.to_string())?
    {
        shale_host::cloud::SignIn::SignedIn => Ok(LoginStep {
            needs_code: false,
            tfa_key: None,
            kind: None,
        }),
        shale_host::cloud::SignIn::NeedsCode { tfa_key, kind } => {
            // An email code has to be sent. An authenticator code is already
            // on the person's phone, so there is nothing to send.
            let kind = match kind {
                shale_host::cloud::CodeKind::Email => {
                    cloud.send_code(&email).map_err(|err| err.to_string())?;
                    "email"
                }
                shale_host::cloud::CodeKind::Authenticator => "authenticator",
            };
            Ok(LoginStep {
                needs_code: true,
                tfa_key: Some(tfa_key),
                kind: Some(kind.to_string()),
            })
        }
    }
}

/// Open Bambu Lab's own sign-in page (Google, Apple, or email) and store the
/// tokens the page hands back. The email form stays available beside this.
#[tauri::command]
pub async fn cloud_login_web(
    app: tauri::AppHandle,
    state: tauri::State<'_, CloudState>,
) -> Result<Session, String> {
    let host = lock(&state)?.host().to_string();
    let (access, refresh, expires, account) = crate::bambu_login::sign_in(&app, &host).await?;
    let mut cloud = lock(&state)?;
    cloud
        .adopt_web_login(&access, &refresh, expires, &account)
        .map_err(|err| err.to_string())?;
    Ok(Session {
        signed_in: cloud.signed_in(),
        account: cloud.account().map(str::to_string),
        host: cloud.host().to_string(),
    })
}

#[tauri::command]
pub fn cloud_verify(
    state: tauri::State<CloudState>,
    email: String,
    tfa_key: String,
    code: String,
    kind: Option<String>,
) -> Result<(), String> {
    let kind = match kind.as_deref() {
        Some("authenticator") | Some("tfa") => shale_host::cloud::CodeKind::Authenticator,
        _ => shale_host::cloud::CodeKind::Email,
    };
    let mut cloud = lock(&state)?;
    cloud
        .submit_code(&email, &tfa_key, &code, kind)
        .map(|_| ())
        .map_err(|err| err.to_string())
}

/// Global, or China (`CN` / `China` / `zh-CN`) which uses `api.bambulab.cn`.
/// Switching region while signed in signs out: the two clouds do not share tokens.
#[tauri::command]
pub fn cloud_set_region(
    state: tauri::State<CloudState>,
    region: String,
) -> Result<Session, String> {
    let mut cloud = lock(&state)?;
    cloud.set_region(&region).map_err(|err| err.to_string())?;
    Ok(Session {
        signed_in: cloud.signed_in(),
        account: cloud.account().map(str::to_string),
        host: cloud.host().to_string(),
    })
}

#[tauri::command]
pub fn cloud_sign_out(state: tauri::State<CloudState>) -> Result<(), String> {
    let mut cloud = lock(&state)?;
    cloud.sign_out().map_err(|err| err.to_string())
}

/// One row per printer, already sorted so the machines that can take a print
/// come first. The state is a phrase, not an enum, because the pane only shows
/// it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceRow {
    pub dev_id: String,
    pub label: String,
    pub model: String,
    pub state: String,
    pub may_print: bool,
}

#[tauri::command]
pub fn cloud_devices(state: tauri::State<CloudState>) -> Result<Vec<DeviceRow>, String> {
    let mut cloud = lock(&state)?;
    let list = cloud.devices().map_err(|err| err.to_string())?;
    Ok(devices::rows(&list)
        .into_iter()
        .map(|row| DeviceRow {
            dev_id: row.dev_id,
            label: row.label,
            model: row.model,
            state: row.state.line(),
            may_print: row.state.may_print(),
        })
        .collect())
}

/// Send the plate that was sliced last. The G-code is read from the file the
/// slicer wrote, not from the window: a 500 KB string through the IPC boundary
/// is a copy nobody needs.
#[tauri::command]
pub fn cloud_send(
    state: tauri::State<CloudState>,
    app: tauri::State<crate::AppState>,
    dev_id: String,
    task_name: String,
    ams_mapping: Option<Vec<i32>>,
    timelapse: Option<bool>,
    bed_levelling: Option<bool>,
    flow_cali: Option<bool>,
    vibration_cali: Option<bool>,
    use_ams: Option<bool>,
    material: Option<String>,
    colour: Option<String>,
    nozzle: Option<String>,
) -> Result<String, String> {
    let path = crate::last_gcode_path(&app)?
        .ok_or_else(|| "there is nothing to send: slice the plate first".to_string())?;
    let gcode = std::fs::read(&path)
        .map_err(|err| format!("cannot read the G-code at {}: {err}", path.display()))?;
    let (printer_id, solids) = {
        let inner = crate::lock(&app)?;
        let solids = crate::preview_for_path(&inner, &path, colour.as_deref().unwrap_or("#FFFFFF"));
        (inner.printer_id.clone().unwrap_or_default(), solids)
    };
    let mapping = ams_mapping.unwrap_or_default();
    if !shale_host::ams_mapping_ok(&mapping) {
        return Err("Each tool must map to the external spool or an AMS tray.".into());
    }
    let options = shale_host::print_options::resolve(
        &printer_id,
        &shale_host::print_options::PartialOptions {
            timelapse,
            bed_levelling,
            flow_cali,
            vibration_cali,
            use_ams,
        },
    );
    let mut plate = shale_host::gcode3mf::plate_from_gcode(
        &gcode,
        &task_name,
        shale_host::print_options::model_id_for(&printer_id),
        nozzle.as_deref().unwrap_or("0.4"),
        material.as_deref().unwrap_or(""),
        colour.as_deref().unwrap_or("#FFFFFF"),
        &mapping,
        "",
    );
    plate.index = 1;
    plate.solids = solids;
    let mapping = plate.ams_mapping.clone();
    let bed_on = options.bed_levelling && !options.automatic_bed;
    let flow_on = options.flow_available && options.flow_cali && !options.automatic_flow;
    let task = serde_json::json!({
        "ams_mapping": mapping,
        "use_ams": shale_host::print_options::use_ams(&options, &mapping),
        "timelapse": options.timelapse,
        "bed_leveling": bed_on,
        "bed_levelling": bed_on,
        "flow_cali": flow_on,
        "vibration_cali": options.vibration_available && options.vibration_cali,
    });
    let archive = shale_host::gcode3mf::write(&[plate])?;
    let mut cloud = lock(&state)?;
    cloud
        .send_print_task(&dev_id, &task_name, "plate.gcode.3mf", &archive, &task)
        .map_err(|err| err.to_string())
}
