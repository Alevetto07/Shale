//! Everything Shale knows about Bambu's cloud, in one file.
//!
//! These endpoints are not documented and not versioned. They are the calls
//! Bambu Studio's own client makes, transcribed here so that the rest of Shale
//! never contains a URL, a field name or a magic string from that service. If
//! Bambu changes one, this file is the only place that has to change, and the
//! error the user sees names the call that failed rather than "login failed".
//!
//! Nothing here decides anything: it builds a request and reads an answer.

use serde::Deserialize;

use super::HttpRequest;

/// The two clouds. A European or American account lives on `.com`; an account
/// registered in mainland China lives on `.cn`, and the two do not share
/// tokens.
pub const GLOBAL_HOST: &str = "https://api.bambulab.com";
pub const CHINA_HOST: &str = "https://api.bambulab.cn";

/// A call, before it becomes bytes.
#[derive(Debug, Clone)]
pub struct Call {
    /// Where it goes, for the error message: `POST /v1/user-service/user/login`.
    pub name: &'static str,
    pub method: &'static str,
    pub path: &'static str,
    pub body: Body,
}

#[derive(Debug, Clone)]
pub enum Body {
    None,
    Json(serde_json::Value),
    /// `(boundary, bytes)`: the multipart body is assembled here, complete.
    Multipart {
        boundary: String,
        bytes: Vec<u8>,
    },
}

impl Call {
    pub fn into_request(self, host: &str, token: Option<&str>) -> HttpRequest {
        let mut headers = vec![("Accept".to_string(), "application/json".to_string())];
        if let Some(token) = token {
            headers.push(("Authorization".to_string(), format!("Bearer {token}")));
        }
        let body = match self.body {
            Body::None => None,
            Body::Json(value) => {
                headers.push(("Content-Type".to_string(), "application/json".to_string()));
                Some(value.to_string().into_bytes())
            }
            Body::Multipart { boundary, bytes } => {
                headers.push((
                    "Content-Type".to_string(),
                    format!("multipart/form-data; boundary={boundary}"),
                ));
                Some(bytes)
            }
        };
        HttpRequest {
            name: self.name,
            method: self.method,
            url: format!("{host}{}", self.path),
            headers,
            body,
        }
    }
}

fn json(
    name: &'static str,
    method: &'static str,
    path: &'static str,
    value: serde_json::Value,
) -> Call {
    Call {
        name,
        method,
        path,
        body: Body::Json(value),
    }
}

// ---------------------------------------------------------------- sign in

/// Email and password. The answer is either tokens or a request for a code:
/// Bambu sends a six-digit code to the address when the account has two-factor
/// on, when the address is new to this machine, or when it decides to.
pub fn login(account: &str, password: &str) -> Call {
    json(
        "POST /v1/user-service/user/login",
        "POST",
        "/v1/user-service/user/login",
        serde_json::json!({ "account": account, "password": password, "apiError": "" }),
    )
}

/// Ask for the code to be sent. `codeLogin` is what the client sends for a
/// sign-in code, as opposed to `codeResetPassword`.
pub fn send_code(email: &str) -> Call {
    json(
        "POST /v1/user-service/user/sendemail/code",
        "POST",
        "/v1/user-service/user/sendemail/code",
        serde_json::json!({ "email": email, "type": "codeLogin" }),
    )
}

/// The code, with the `tfaKey` the first answer carried. The key is what ties
/// the code to the attempt that asked for it.
/// Bambu Studio exchanges the ticket from its localhost callback here. The
/// ticket is in the URL, never in the call name, so an error cannot echo it.
pub fn ticket_exchange_request(host: &str, ticket: &str) -> HttpRequest {
    HttpRequest {
        name: "POST /v1/user-service/user/ticket",
        method: "POST",
        url: format!(
            "{host}/v1/user-service/user/ticket/{}",
            path_segment(ticket)
        ),
        headers: vec![
            ("Accept".to_string(), "application/json".to_string()),
            ("Content-Type".to_string(), "application/json".to_string()),
        ],
        // Studio's plugin posts the ticket in the path and again in the body.
        // The call name stays generic so a log line cannot echo the ticket.
        body: Some(
            serde_json::json!({ "ticket": ticket })
                .to_string()
                .into_bytes(),
        ),
    }
}

/// The same exchange with the ticket in the body, used when the path form is
/// refused. The call name still does not contain the ticket.
pub fn ticket_exchange_body_request(host: &str, ticket: &str) -> HttpRequest {
    HttpRequest {
        name: "POST /v1/user-service/user/ticket",
        method: "POST",
        url: format!("{host}/v1/user-service/user/ticket"),
        headers: vec![
            ("Accept".to_string(), "application/json".to_string()),
            ("Content-Type".to_string(), "application/json".to_string()),
        ],
        body: Some(
            serde_json::json!({ "ticket": ticket })
                .to_string()
                .into_bytes(),
        ),
    }
}

pub fn my_profile_request(host: &str, access: &str) -> HttpRequest {
    HttpRequest {
        name: "GET /v1/user-service/my/profile",
        method: "GET",
        url: format!("{host}/v1/user-service/my/profile"),
        headers: vec![
            ("Accept".to_string(), "application/json".to_string()),
            ("Authorization".to_string(), format!("Bearer {access}")),
        ],
        body: None,
    }
}

fn path_segment(raw: &str) -> String {
    let mut out = String::new();
    for byte in raw.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => out.push(byte as char),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// Tokens from a ticket answer. Looks at the object and at `data`, and never
/// logs the body.
pub fn tokens_from_ticket_body(body: &[u8]) -> Option<(String, String, i64)> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    tokens_from_value(&value)
}

pub fn tokens_from_value(value: &serde_json::Value) -> Option<(String, String, i64)> {
    let object = value.as_object()?;
    let nested = object.get("data").and_then(|item| item.as_object());
    let source = nested.unwrap_or(object);
    let access = source
        .get("accessToken")
        .or_else(|| source.get("token"))
        .and_then(|item| item.as_str())
        .filter(|text| !text.is_empty())?;
    // An absent refresh token stays empty. Copying the access token into its
    // place made every later call look refreshable, and Bambu then refused it.
    let refresh = source
        .get("refreshToken")
        .or_else(|| source.get("refresh_token"))
        .and_then(|item| item.as_str())
        .filter(|text| !text.is_empty())
        .unwrap_or("")
        .to_string();
    let expires = [
        "expiresIn",
        "expires_in",
        "refreshExpiresIn",
        "refresh_expires_in",
    ]
    .iter()
    .find_map(|key| json_i64(source.get(*key)))
    .unwrap_or(86_400);
    Some((access.to_string(), refresh, expires))
}

/// A number Bambu sends as a JSON number or as a string. `expires_in` on the
/// web sign-in message is a string; `expiresIn` on the API is a number.
pub fn json_i64(value: Option<&serde_json::Value>) -> Option<i64> {
    match value? {
        serde_json::Value::Number(number) => number
            .as_i64()
            .or_else(|| number.as_f64().map(|n| n as i64)),
        serde_json::Value::String(text) => text.trim().parse().ok(),
        _ => None,
    }
}

/// `expiresIn` is a duration in seconds (a year, in Studio's captures). The
/// web page also sends `expires_in`. A value that is already a unix time
/// (after 2001) is kept as a deadline so it is not added to "now" a second time.
pub fn expiry_deadline(raw: Option<i64>, now: i64) -> i64 {
    match raw {
        Some(value) if value >= 1_000_000_000 => value,
        Some(value) if value > 0 => now.saturating_add(value),
        _ => now.saturating_add(86_400),
    }
}

pub fn account_from_profile(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let object = value.as_object()?;
    let nested = object.get("data").and_then(|item| item.as_object());
    let source = nested.unwrap_or(object);
    for key in ["account", "email", "name"] {
        if let Some(text) = source.get(key).and_then(|item| item.as_str()) {
            if !text.trim().is_empty() {
                return Some(text.trim().to_string());
            }
        }
    }
    None
}

pub fn login_with_code(account: &str, code: &str, tfa_key: &str) -> Call {
    let mut body = serde_json::json!({ "account": account, "code": code });
    // The key ties the code to the attempt that asked for it. A verifyCode
    // answer that did not carry one must not send an empty field.
    if !tfa_key.is_empty() {
        body["tfaKey"] = serde_json::json!(tfa_key);
    }
    json(
        "POST /v1/user-service/user/login (code)",
        "POST",
        "/v1/user-service/user/login",
        body,
    )
}

/// Authenticator step. `loginType: tfa` comes back with a `tfaKey`; the code
/// the person reads from the app is `tfaCode` on the same login route.
pub fn login_with_authenticator(account: &str, code: &str, tfa_key: &str) -> Call {
    json(
        "POST /v1/user-service/user/login (authenticator)",
        "POST",
        "/v1/user-service/user/login",
        serde_json::json!({ "account": account, "tfaKey": tfa_key, "tfaCode": code }),
    )
}

/// The refresh body. The access token does not go in here: Bambu's gateway
/// refuses the call with 401 unless it is also sent as `Authorization: Bearer`.
/// [`refresh_request`] is the call the session makes.
pub fn refresh(refresh_token: &str) -> Call {
    json(
        "POST /v1/user-service/user/refreshtoken",
        "POST",
        "/v1/user-service/user/refreshtoken",
        serde_json::json!({ "refreshToken": refresh_token }),
    )
}

/// Studio's refresh, from the networking-plugin captures: the access token in
/// `Authorization`, and `{"refreshToken": ...}` in the body. The header is the
/// access token, not the refresh token. Omitting it is what produces
/// `401 The client must authenticate itself to get the requested response.`
pub fn refresh_request(host: &str, access_token: &str, refresh_token: &str) -> HttpRequest {
    refresh(refresh_token).into_request(host, Some(access_token))
}

pub fn profile() -> Call {
    Call {
        name: "GET /v1/iot-service/api/user/profile",
        method: "GET",
        path: "/v1/iot-service/api/user/profile",
        body: Body::None,
    }
}

// ---------------------------------------------------------------- devices

/// The bound-device list. `GET /v1/iot-service/api/user/device/list` is not a
/// route: Bambu answers 404. Bambu Studio, OrcaSlicer, and ha-bambulab all
/// call `GET /v1/iot-service/api/user/bind` (ha-bambulab `BambuUrl.BIND`,
/// OpenBambuAPI "GET /v1/iot-service/api/user/bind").
pub fn devices() -> Call {
    Call {
        name: "GET /v1/iot-service/api/user/bind",
        method: "GET",
        path: "/v1/iot-service/api/user/bind",
        body: Body::None,
    }
}

/// Recent print tasks. ha-bambulab `BambuUrl.TASKS` and OpenBambuAPI both use
/// `GET /v1/user-service/my/tasks`. `limit` keeps the page small. Creating a
/// task is still [`create_task`], which posts the file.
pub fn tasks() -> Call {
    Call {
        name: "GET /v1/user-service/my/tasks",
        method: "GET",
        path: "/v1/user-service/my/tasks?limit=20",
        body: Body::None,
    }
}

/// `China` / `CN` is `api.bambulab.cn`. Anything else, including an empty
/// region, is the global cloud. The two clouds do not share tokens.
/// ha-bambulab swaps `.com` for `.cn` when the region is exactly `China`.
pub fn host_for_region(region: &str) -> &'static str {
    let region = region.trim();
    if region.eq_ignore_ascii_case("cn")
        || region.eq_ignore_ascii_case("china")
        || region.eq_ignore_ascii_case("zh-cn")
    {
        CHINA_HOST
    } else {
        GLOBAL_HOST
    }
}

/// One printer's state as the cloud sees it. The fields Bambu leaves out when a
/// machine is offline are the reason everything here is optional.
///
/// `dev_access_code` is the printer's LAN password. [`Debug`] says whether it
/// is set and never the value.
#[derive(Clone, Default, Deserialize)]
pub struct CloudDevice {
    #[serde(default)]
    pub dev_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub dev_model_name: String,
    #[serde(default)]
    pub dev_product_name: String,
    #[serde(default)]
    pub online: bool,
    #[serde(default)]
    pub print_status: Option<String>,
    #[serde(default)]
    pub mc_print_stage: Option<String>,
    #[serde(default, deserialize_with = "optional_id")]
    pub task_id: Option<String>,
    /// Newer bind answers name the current job `print_job` (OpenBambuAPI,
    /// August 2026). It matches `id` in [`tasks`].
    #[serde(default, deserialize_with = "optional_id")]
    pub print_job: Option<String>,
    #[serde(default)]
    pub mc_percent: Option<i64>,
    #[serde(default)]
    pub mc_remaining_time: Option<i64>,
    #[serde(default, deserialize_with = "optional_f64")]
    pub nozzle_diameter: Option<f64>,
    #[serde(default)]
    pub dev_access_code: String,
}

impl std::fmt::Debug for CloudDevice {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CloudDevice")
            .field("dev_id", &self.dev_id)
            .field("name", &self.name)
            .field("dev_model_name", &self.dev_model_name)
            .field("dev_product_name", &self.dev_product_name)
            .field("online", &self.online)
            .field("print_status", &self.print_status)
            .field("print_job", &self.print_job)
            .field("nozzle_diameter", &self.nozzle_diameter)
            .field(
                "dev_access_code",
                &if self.dev_access_code.is_empty() {
                    "empty"
                } else {
                    "set"
                },
            )
            .finish()
    }
}

impl CloudDevice {
    /// A line a person can read: the machine's name, or its model when Bambu
    /// has not given it one.
    pub fn label(&self) -> String {
        if !self.name.trim().is_empty() {
            self.name.clone()
        } else if !self.dev_product_name.trim().is_empty() {
            self.dev_product_name.clone()
        } else {
            self.dev_id.clone()
        }
    }

    /// The current job, from `print_job` when the bind list has it, otherwise
    /// the older `task_id`.
    pub fn job_id(&self) -> Option<String> {
        self.print_job
            .clone()
            .filter(|id| !id.is_empty())
            .or_else(|| self.task_id.clone().filter(|id| !id.is_empty()))
    }
}

fn optional_id<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<String>, D::Error> {
    let value = Option::<serde_json::Value>::deserialize(deserializer)?;
    Ok(match value {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::String(text)) if text.trim().is_empty() => None,
        Some(serde_json::Value::String(text)) => Some(text),
        Some(serde_json::Value::Number(number)) => Some(number.to_string()),
        _ => None,
    })
}

fn optional_f64<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<f64>, D::Error> {
    let value = Option::<serde_json::Value>::deserialize(deserializer)?;
    Ok(match value {
        Some(serde_json::Value::Number(number)) => number.as_f64(),
        Some(serde_json::Value::String(text)) => text.trim().parse().ok(),
        _ => None,
    })
}

/// One row of `GET /v1/user-service/my/tasks`. `status` 2 is finished and 3 is
/// failed or aborted (OpenBambuAPI, observed August 2026).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudTask {
    #[serde(default, deserialize_with = "optional_id")]
    pub id: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub device_id: String,
    #[serde(default)]
    pub status: Option<serde_json::Value>,
}

impl CloudTask {
    pub fn id(&self) -> Option<String> {
        self.id.clone().filter(|id| !id.is_empty())
    }

    pub fn state(&self) -> String {
        match &self.status {
            Some(serde_json::Value::Number(number)) if number.as_i64() == Some(2) => {
                "finished".into()
            }
            Some(serde_json::Value::Number(number)) if number.as_i64() == Some(3) => {
                "failed".into()
            }
            Some(serde_json::Value::Number(number)) => format!("status {number}"),
            Some(serde_json::Value::String(text)) if !text.trim().is_empty() => text.clone(),
            _ => "unknown".into(),
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct TaskList {
    #[serde(default)]
    pub hits: Vec<CloudTask>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct DeviceList {
    #[serde(default)]
    pub devices: Vec<CloudDevice>,
}

/// Create a print task: one multipart body, a JSON `task` part and the file.
/// The file goes up as `plate.gcode` whatever its name on disk, because the
/// cloud keys the task on the part's filename and not on anything in the body.
pub fn create_task(dev_id: &str, task_name: &str, file_name: &str, file: &[u8]) -> Call {
    create_task_with(dev_id, task_name, file_name, file, &serde_json::json!({}))
}

/// The same task as [`create_task`], plus the print fields a sliced 3MF send
/// carries: the tray map and Studio's calibration switches. An empty object
/// leaves the body identical to [`create_task`].
pub fn create_task_with(
    dev_id: &str,
    task_name: &str,
    file_name: &str,
    file: &[u8],
    extra: &serde_json::Value,
) -> Call {
    let boundary = format!("----shale{:x}", super::now_unix());
    let mut task = serde_json::json!({
        "dev_id": dev_id,
        "task_name": task_name,
        "project_id": "0",
        "mode": "cloud_file",
    });
    if let (Some(task), Some(extra)) = (task.as_object_mut(), extra.as_object()) {
        for (key, value) in extra {
            task.insert(key.clone(), value.clone());
        }
    }
    let mut bytes = Vec::new();
    let mut part = |name: &str, filename: Option<&str>, content_type: &str, body: &[u8]| {
        bytes.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        match filename {
            Some(filename) => bytes.extend_from_slice(
                format!(
                    "Content-Disposition: form-data; name=\"{name}\"; filename=\"{filename}\"\r\nContent-Type: {content_type}\r\n\r\n"
                )
                .as_bytes(),
            ),
            None => bytes.extend_from_slice(
                format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes(),
            ),
        }
        bytes.extend_from_slice(body);
        bytes.extend_from_slice(b"\r\n");
    };
    part(
        "task",
        None,
        "application/json",
        task.to_string().as_bytes(),
    );
    part("file", Some(file_name), "application/octet-stream", file);
    bytes.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());

    Call {
        name: "POST /v1/iot-service/api/user/task",
        method: "POST",
        path: "/v1/iot-service/api/user/task",
        body: Body::Multipart { boundary, bytes },
    }
}

// ---------------------------------------------------------------- answers

/// The answer to a sign-in. Bambu says `loginType: verifyCode` when it wants a
/// code, and hands back tokens otherwise; the same struct reads both, because
/// the fields are optional in both cases.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginAnswer {
    #[serde(default)]
    pub login_type: Option<String>,
    #[serde(default)]
    pub access_token: Option<String>,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default, alias = "expires_in", deserialize_with = "flexible_i64")]
    pub expires_in: Option<i64>,
    #[serde(
        default,
        alias = "refresh_expires_in",
        deserialize_with = "flexible_i64"
    )]
    pub refresh_expires_in: Option<i64>,
    #[serde(default)]
    pub tfa_key: Option<String>,
    #[serde(default)]
    pub access_method: Option<String>,
}

/// Which code Bambu asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodeKind {
    /// `loginType: verifyCode` — a code sent to the email address.
    Email,
    /// `loginType: tfa` — a code from an authenticator, tied to `tfaKey`.
    Authenticator,
}

/// Tokens a sign-in or a refresh actually issued.
pub struct Issued<'a> {
    pub access: &'a str,
    pub refresh: &'a str,
    /// False when Bambu did not send a refresh token. The access token is then
    /// used until it is refused; there is nothing to refresh with.
    pub refresh_usable: bool,
}

impl LoginAnswer {
    /// Bambu sometimes answers 200 with a complaint in the body; this is where
    /// that becomes an error instead of a silent empty token.
    pub fn tokens(&self) -> Option<(&str, &str)> {
        let issued = self.session()?;
        issued
            .refresh_usable
            .then_some((issued.access, issued.refresh))
    }

    /// An access token is enough to be signed in. A missing refresh token is
    /// recorded as not usable, rather than failing the sign-in.
    pub fn session(&self) -> Option<Issued<'_>> {
        let access = self
            .access_token
            .as_deref()
            .filter(|token| !token.is_empty())?;
        match self
            .refresh_token
            .as_deref()
            .filter(|token| !token.is_empty())
        {
            Some(refresh) => Some(Issued {
                access,
                refresh,
                refresh_usable: true,
            }),
            None => Some(Issued {
                access,
                refresh: access,
                refresh_usable: false,
            }),
        }
    }

    pub fn wants_code(&self) -> bool {
        self.code_request().is_some()
    }

    /// `verifyCode` is the email code. `tfa` is the authenticator, and it
    /// carries `tfaKey`. A body that already holds an access token is a
    /// finished sign-in, even if a leftover `loginType` is set.
    pub fn code_request(&self) -> Option<(CodeKind, String)> {
        if self
            .access_token
            .as_deref()
            .is_some_and(|token| !token.is_empty())
        {
            return None;
        }
        let kind = match self.login_type.as_deref() {
            Some("verifyCode") => CodeKind::Email,
            Some("tfa") => CodeKind::Authenticator,
            _ => return None,
        };
        Some((kind, self.tfa_key.clone().unwrap_or_default()))
    }
}

fn flexible_i64<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<i64>, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(json_i64(Some(&value)))
}

/// A display name from a login or profile object. Tokens are not names.
pub fn account_from_value(value: &serde_json::Value) -> Option<String> {
    let object = value.as_object()?;
    let nested = object.get("data").and_then(|item| item.as_object());
    let source = nested.unwrap_or(object);
    label_from(source).or_else(|| {
        source
            .get("user")
            .and_then(|item| item.as_object())
            .and_then(label_from)
    })
}

fn label_from(source: &serde_json::Map<String, serde_json::Value>) -> Option<String> {
    for key in ["account", "email", "name"] {
        let Some(text) = source.get(key).and_then(|item| item.as_str()) else {
            continue;
        };
        let text = text.trim();
        if text.is_empty() || text.len() > 200 {
            continue;
        }
        // A token is long and has no @. A name or an email is not.
        if text.len() > 80 && !text.contains('@') {
            continue;
        }
        return Some(text.to_string());
    }
    None
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct TaskCreated {
    #[serde(default)]
    pub id: Option<serde_json::Value>,
}

impl TaskCreated {
    pub fn id(&self) -> Option<String> {
        match self.id.as_ref()? {
            serde_json::Value::Number(number) => Some(number.to_string()),
            serde_json::Value::String(text) if !text.is_empty() => Some(text.clone()),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_login_call_names_itself_and_carries_the_password_only_in_the_body() {
        let call = login("a@b.c", "hunter2");
        let request = call.into_request(GLOBAL_HOST, None);
        assert_eq!(request.method, "POST");
        assert_eq!(
            request.url,
            "https://api.bambulab.com/v1/user-service/user/login"
        );
        assert!(request.name.contains("/login"));
        let body = String::from_utf8(request.body.unwrap()).unwrap();
        assert!(body.contains("hunter2"));
        assert!(!request.url.contains("hunter2"));
        assert!(request
            .headers
            .iter()
            .all(|(name, _)| name != "Authorization"));
    }

    #[test]
    fn a_code_answer_is_read_as_wanting_a_code() {
        let answer: LoginAnswer = serde_json::from_str(
            r#"{"loginType":"verifyCode","tfaKey":"abc","accessToken":"","refreshToken":""}"#,
        )
        .unwrap();
        assert!(answer.wants_code());
        assert!(answer.tokens().is_none());
    }

    #[test]
    fn a_token_answer_is_read_as_tokens() {
        let answer: LoginAnswer =
            serde_json::from_str(r#"{"accessToken":"a","refreshToken":"r","expiresIn":86400}"#)
                .unwrap();
        assert!(!answer.wants_code());
        assert_eq!(answer.tokens(), Some(("a", "r")));
    }

    #[test]
    fn china_is_the_cn_host_and_anything_else_is_global() {
        assert_eq!(host_for_region("CN"), CHINA_HOST);
        assert_eq!(host_for_region("China"), CHINA_HOST);
        assert_eq!(host_for_region("zh-CN"), CHINA_HOST);
        assert_eq!(host_for_region("Global"), GLOBAL_HOST);
        assert_eq!(host_for_region(""), GLOBAL_HOST);
    }

    #[test]
    fn a_bind_fixture_keeps_the_access_code_out_of_debug() {
        let list: DeviceList = serde_json::from_str(
            r#"{"devices":[{"dev_id":"01","name":"Shed","online":true,"print_status":"SUCCESS","dev_product_name":"A1","dev_access_code":"ACCESS-CODE-SECRET","nozzle_diameter":"0.4","print_job":"4821"}]}"#,
        )
        .unwrap();
        let device = &list.devices[0];
        assert_eq!(device.nozzle_diameter, Some(0.4));
        assert_eq!(device.job_id().as_deref(), Some("4821"));
        let printed = format!("{device:?}");
        assert!(!printed.contains("ACCESS-CODE-SECRET"), "{printed}");
        let call = devices();
        assert_eq!(call.path, "/v1/iot-service/api/user/bind");
        assert_eq!(tasks().path, "/v1/user-service/my/tasks?limit=20");
    }

    #[test]
    fn a_device_without_a_name_falls_back_to_its_model_then_its_id() {
        let mut device = CloudDevice {
            dev_id: "01".into(),
            ..Default::default()
        };
        assert_eq!(device.label(), "01");
        device.dev_product_name = "A1".into();
        assert_eq!(device.label(), "A1");
        device.name = "workshop".into();
        assert_eq!(device.label(), "workshop");
    }

    #[test]
    fn a_task_body_carries_the_file_and_the_device() {
        let call = create_task("01P00", "cube", "plate.gcode", b"G28\n");
        let request = call.into_request(GLOBAL_HOST, Some("token"));
        assert_eq!(
            request.url,
            "https://api.bambulab.com/v1/iot-service/api/user/task"
        );
        assert!(request
            .headers
            .iter()
            .any(|(n, v)| n == "Authorization" && v == "Bearer token"));
        let body = String::from_utf8(request.body.unwrap()).unwrap();
        assert!(body.contains("\"dev_id\":\"01P00\""));
        assert!(body.contains("filename=\"plate.gcode\""));
        assert!(body.contains("G28\n"));
    }

    #[test]
    fn a_ticket_exchange_keeps_the_ticket_out_of_the_call_name() {
        let ticket = "ticket-secret-value";
        let request = ticket_exchange_request(GLOBAL_HOST, ticket);
        assert_eq!(request.name, "POST /v1/user-service/user/ticket");
        assert!(request.url.contains(ticket));
        assert!(!request.name.contains(ticket));
        let body =
            br#"{"accessToken":"access-secret","refreshToken":"refresh-secret","expiresIn":3600}"#;
        let (access, refresh, expires) = tokens_from_ticket_body(body).unwrap();
        assert_eq!(access, "access-secret");
        assert_eq!(refresh, "refresh-secret");
        assert_eq!(expires, 3600);
        let wrapped = br#"{"code":0,"data":{"accessToken":"access-secret","refreshToken":"refresh-secret","expiresIn":"120"}}"#;
        assert_eq!(tokens_from_ticket_body(wrapped).unwrap().2, 120);
        let profile = br#"{"data":{"account":"a@b.c","name":"Ada"}}"#;
        assert_eq!(account_from_profile(profile).as_deref(), Some("a@b.c"));
        let body = request.body.unwrap();
        let text = String::from_utf8(body).unwrap();
        assert!(text.contains(ticket));
        assert!(!request.name.contains(ticket));
    }

    #[test]
    fn a_refresh_carries_the_access_token_and_keeps_it_out_of_the_url() {
        let request = refresh_request(GLOBAL_HOST, "access-secret", "refresh-secret");
        assert_eq!(
            request.url,
            "https://api.bambulab.com/v1/user-service/user/refreshtoken"
        );
        assert!(request
            .headers
            .iter()
            .any(|(name, value)| { name == "Authorization" && value == "Bearer access-secret" }));
        let printed = format!("{request:?}");
        let body = String::from_utf8(request.body.unwrap()).unwrap();
        assert!(body.contains("\"refreshToken\":\"refresh-secret\""));
        assert!(!request.url.contains("access-secret"));
        assert!(!request.url.contains("refresh-secret"));
        assert!(!printed.contains("access-secret"), "{printed}");
        assert!(!printed.contains("refresh-secret"), "{printed}");
    }

    #[test]
    fn the_web_sign_in_expiry_is_read_from_expires_in() {
        let body = br#"{"command":"user_login","data":{"token":"access-secret","refresh_token":"refresh-secret","expires_in":"31536000","user":{"account":"a@b.c","name":"Ada"}}}"#;
        let value: serde_json::Value = serde_json::from_slice(body).unwrap();
        let (access, refresh, expires) = tokens_from_value(&value).unwrap();
        assert_eq!(access, "access-secret");
        assert_eq!(refresh, "refresh-secret");
        assert_eq!(expires, 31_536_000);
        assert_eq!(account_from_value(&value).as_deref(), Some("a@b.c"));
        let missing = br#"{"accessToken":"only-access"}"#;
        let (access, refresh, _) =
            tokens_from_value(&serde_json::from_slice::<serde_json::Value>(missing).unwrap())
                .unwrap();
        assert_eq!(access, "only-access");
        assert!(refresh.is_empty());
    }

    #[test]
    fn an_authenticator_answer_asks_for_a_code_and_a_token_answer_does_not() {
        let tfa: LoginAnswer =
            serde_json::from_str(r#"{"loginType":"tfa","tfaKey":"key-9"}"#).unwrap();
        assert_eq!(
            tfa.code_request(),
            Some((CodeKind::Authenticator, "key-9".into()))
        );
        let email: LoginAnswer =
            serde_json::from_str(r#"{"loginType":"verifyCode","expires_in":"120"}"#).unwrap();
        assert_eq!(email.expires_in, Some(120));
        assert!(email.wants_code());
        let done: LoginAnswer = serde_json::from_str(
            r#"{"loginType":"verifyCode","accessToken":"a","expiresIn":3600}"#,
        )
        .unwrap();
        assert!(!done.wants_code());
        assert!(!done.session().unwrap().refresh_usable);
        assert_eq!(expiry_deadline(Some(3600), 1_700_000_000), 1_700_003_600);
        assert_eq!(
            expiry_deadline(Some(1_800_000_000), 1_700_000_000),
            1_800_000_000
        );
    }

    #[test]
    fn the_authenticator_call_sends_tfa_code_and_not_the_email_field() {
        let call = login_with_authenticator("a@b.c", "654321", "key-9");
        let request = call.into_request(GLOBAL_HOST, None);
        let body = String::from_utf8(request.body.unwrap()).unwrap();
        assert!(body.contains("\"tfaCode\":\"654321\""));
        assert!(body.contains("\"tfaKey\":\"key-9\""));
        assert!(!body.contains("\"code\""));
        assert!(request
            .headers
            .iter()
            .all(|(name, _)| name != "Authorization"));
    }
}
