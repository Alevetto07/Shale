//! The cloud, answered by a script instead of by Bambu.
//!
//! Nothing here touches the network: [`Script`] is a [`Transport`] that hands
//! back prepared answers and keeps the requests it was given, so the tests can
//! assert both what came out and what went in. The last test in the file is the
//! exception and the only one that opens a socket — a loopback server, to prove
//! the real client speaks HTTP.

use std::sync::{Arc, Mutex};

use shale_host::cloud::http::Response;
use shale_host::cloud::{
    api, devices, Cloud, CloudError, CodeKind, HttpRequest, HttpTransport, MemoryStore,
    SecretStore, SignIn, Transport,
};

/// Answers in order, and remembers what it was asked.
#[derive(Default)]
struct Script {
    answers: Mutex<Vec<Response>>,
    seen: Mutex<Vec<HttpRequest>>,
}

impl Script {
    fn new(answers: Vec<Response>) -> Arc<Self> {
        Arc::new(Self {
            answers: Mutex::new(answers),
            seen: Mutex::new(Vec::new()),
        })
    }

    fn seen(&self) -> Vec<HttpRequest> {
        self.seen.lock().unwrap().clone()
    }
}

impl Transport for Script {
    fn send(&self, request: HttpRequest) -> Result<Response, String> {
        self.seen.lock().unwrap().push(request);
        let mut answers = self.answers.lock().unwrap();
        if answers.is_empty() {
            return Err("the script ran out of answers".into());
        }
        Ok(answers.remove(0))
    }
}

fn answer(status: u16, json: &str) -> Response {
    Response::from_parts(status, json.as_bytes().to_vec())
}

fn cloud(script: Arc<Script>, store: Arc<MemoryStore>) -> Cloud<Script> {
    let mut cloud = Cloud::new(api::GLOBAL_HOST, script, store);
    cloud.load();
    cloud
}

#[test]
fn a_password_sign_in_keeps_the_tokens_and_who_they_belong_to() {
    let script = Script::new(vec![answer(
        200,
        r#"{"accessToken":"a1","refreshToken":"r1","expiresIn":86400}"#,
    )]);
    let store = Arc::new(MemoryStore::default());
    let mut cloud = cloud(script.clone(), store.clone());

    assert_eq!(cloud.sign_in("a@b.c", "pw").unwrap(), SignIn::SignedIn);
    assert!(cloud.signed_in());
    assert_eq!(cloud.account(), Some("a@b.c"));

    // What went out: one POST, the password in the body, nothing in the URL.
    let seen = script.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].method, "POST");
    assert_eq!(
        seen[0].url,
        "https://api.bambulab.com/v1/user-service/user/login"
    );
    let sent = String::from_utf8(seen[0].body.clone().unwrap()).unwrap();
    assert!(sent.contains("\"account\":\"a@b.c\""));
    assert!(sent.contains("\"password\":\"pw\""));

    // What stayed behind: the tokens, in the store, not in a log line.
    assert_eq!(store.get("cloud.access").unwrap().as_deref(), Some("a1"));
    assert_eq!(store.get("cloud.refresh").unwrap().as_deref(), Some("r1"));
    assert_eq!(
        store.get("cloud.account").unwrap().as_deref(),
        Some("a@b.c")
    );
}

#[test]
fn a_second_run_finds_the_account_without_asking_again() {
    let script = Script::new(vec![]);
    let store = Arc::new(MemoryStore::default());
    store.set("cloud.access", "a1").unwrap();
    store.set("cloud.refresh", "r1").unwrap();
    store
        .set(
            "cloud.expires",
            &(shale_host::cloud::now_unix() + 3600).to_string(),
        )
        .unwrap();
    store.set("cloud.account", "a@b.c").unwrap();

    let mut cloud = cloud(script.clone(), store);
    cloud.load();
    assert!(cloud.signed_in());
    assert_eq!(cloud.account(), Some("a@b.c"));
    assert!(script.seen().is_empty());
}

#[test]
fn a_code_request_is_an_answer_and_not_a_failure() {
    let script = Script::new(vec![answer(
        200,
        r#"{"loginType":"verifyCode","tfaKey":"key-1","accessToken":"","refreshToken":""}"#,
    )]);
    let store = Arc::new(MemoryStore::default());
    let mut cloud = cloud(script, store);

    let outcome = cloud.sign_in("a@b.c", "pw").unwrap();
    assert_eq!(
        outcome,
        SignIn::NeedsCode {
            tfa_key: "key-1".into(),
            kind: CodeKind::Email,
        }
    );
    assert!(!cloud.signed_in());
}

#[test]
fn the_code_completes_the_same_sign_in() {
    let script = Script::new(vec![answer(
        200,
        r#"{"accessToken":"a2","refreshToken":"r2","expiresIn":3600}"#,
    )]);
    let store = Arc::new(MemoryStore::default());
    let mut cloud = cloud(script.clone(), store.clone());

    assert_eq!(
        cloud
            .submit_code("a@b.c", "key-1", "123456", CodeKind::Email)
            .unwrap(),
        SignIn::SignedIn
    );
    let sent = String::from_utf8(script.seen()[0].body.clone().unwrap()).unwrap();
    assert!(sent.contains("\"code\":\"123456\""));
    assert!(sent.contains("\"tfaKey\":\"key-1\""));
    assert_eq!(store.get("cloud.access").unwrap().as_deref(), Some("a2"));
}

#[test]
fn a_wrong_code_says_which_call_refused_it_and_what_bambu_said() {
    let script = Script::new(vec![answer(400, r#"{"error":"the code is wrong"}"#)]);
    let store = Arc::new(MemoryStore::default());
    let mut cloud = cloud(script, store);

    let err = cloud
        .submit_code("a@b.c", "key-1", "000000", CodeKind::Email)
        .unwrap_err();
    match &err {
        CloudError::Status {
            call,
            status,
            message,
        } => {
            assert_eq!(*status, 400);
            assert!(call.contains("/login"), "{call}");
            assert_eq!(message, "the code is wrong");
        }
        other => panic!("{other:?}"),
    }
    assert!(!cloud.signed_in());
}

#[test]
fn an_expired_token_is_refreshed_before_it_is_used() {
    let script = Script::new(vec![
        answer(
            200,
            r#"{"accessToken":"a3","refreshToken":"r3","expiresIn":7200}"#,
        ),
        answer(200, r#"{"devices":[]}"#),
    ]);
    let store = Arc::new(MemoryStore::default());
    store.set("cloud.access", "old").unwrap();
    store.set("cloud.refresh", "r1").unwrap();
    store.set("cloud.expires", "1").unwrap(); // 1970
    store.set("cloud.account", "a@b.c").unwrap();

    let mut cloud = cloud(script.clone(), store.clone());
    cloud.load();
    assert!(cloud.devices().unwrap().is_empty());

    let seen = script.seen();
    assert_eq!(
        seen[0].url,
        "https://api.bambulab.com/v1/user-service/user/refreshtoken"
    );
    assert!(
        seen[0]
            .headers
            .iter()
            .any(|(name, value)| { name == "Authorization" && value == "Bearer old" }),
        "the refresh call must carry the access token, not omit it: {:?}",
        seen[0]
            .headers
            .iter()
            .map(|(name, _)| name)
            .collect::<Vec<_>>()
    );
    let refresh_body = String::from_utf8(seen[0].body.clone().unwrap()).unwrap();
    assert!(refresh_body.contains("\"refreshToken\":\"r1\""));
    assert!(
        !format!("{:?}", seen[0]).contains("old"),
        "the access token was logged"
    );
    assert_eq!(
        seen[1].url,
        "https://api.bambulab.com/v1/iot-service/api/user/bind"
    );
    assert!(seen[1]
        .headers
        .iter()
        .any(|(name, value)| name == "Authorization" && value == "Bearer a3"));
    let printed = format!("{:?}", seen[1]);
    assert!(!printed.contains("a3"), "the token was logged: {printed}");
    assert!(printed.contains("[redacted]"), "{printed}");
    assert_eq!(store.get("cloud.access").unwrap().as_deref(), Some("a3"));
}

#[test]
fn a_device_list_arrives_sorted_with_the_machines_that_can_print_first() {
    let script = Script::new(vec![
        answer(
            200,
            r#"{"accessToken":"a","refreshToken":"r","expiresIn":3600}"#,
        ),
        answer(
            200,
            r#"{"devices":[
                {"dev_id":"01","name":"beta","online":true,"print_status":"RUNNING","mc_percent":12},
                {"dev_id":"02","name":"alpha","online":true,"print_status":"IDLE"},
                {"dev_id":"03","name":"gone","online":false}
            ]}"#,
        ),
    ]);
    let store = Arc::new(MemoryStore::default());
    let mut cloud = cloud(script, store);
    cloud.sign_in("a@b.c", "pw").unwrap();

    let list = cloud.devices().unwrap();
    let rows = devices::rows(&list);
    assert_eq!(rows[0].label, "alpha");
    assert!(rows[0].state.may_print());
    assert_eq!(rows[1].state.line(), "printing, 12%");
    assert_eq!(rows[2].state, devices::State::Offline);
}

#[test]
fn sending_a_print_needs_a_printer_and_a_file() {
    let script = Script::new(vec![]);
    let store = Arc::new(MemoryStore::default());
    let mut cloud = cloud(script, store);

    assert!(matches!(
        cloud.send_print("", "cube", b"G28\n").unwrap_err(),
        CloudError::Refused(_)
    ));
    assert!(matches!(
        cloud.send_print("01", "cube", b"").unwrap_err(),
        CloudError::Refused(_)
    ));
}

#[test]
fn a_sent_print_returns_the_task_the_cloud_made() {
    let script = Script::new(vec![
        answer(
            200,
            r#"{"accessToken":"a","refreshToken":"r","expiresIn":3600}"#,
        ),
        answer(200, r#"{"id":12345}"#),
    ]);
    let store = Arc::new(MemoryStore::default());
    let mut cloud = cloud(script.clone(), store);
    cloud.sign_in("a@b.c", "pw").unwrap();

    let id = cloud.send_print("01P00", "cube", b"G28\n").unwrap();
    assert_eq!(id, "12345");

    let seen = script.seen();
    let upload = &seen[1];
    assert_eq!(
        upload.url,
        "https://api.bambulab.com/v1/iot-service/api/user/task"
    );
    assert!(upload
        .headers
        .iter()
        .any(|(name, value)| name == "Content-Type" && value.starts_with("multipart/form-data")));
    let body = String::from_utf8(upload.body.clone().unwrap()).unwrap();
    assert!(body.contains("name=\"task\""));
    assert!(body.contains("\"dev_id\":\"01P00\""));
    assert!(body.contains("name=\"file\"; filename=\"plate.gcode\""));
}

/// A recorded bind answer, shaped like ha-bambulab's `get_device_list` note
/// and OpenBambuAPI's `GET /v1/iot-service/api/user/bind`. The access code is
/// fake. Nothing in this test opens a socket.
const BIND_FIXTURE: &str = r#"{
  "message": "success",
  "code": null,
  "error": null,
  "devices": [
    {
      "dev_id": "01P00A000000001",
      "name": "Shed A1",
      "online": true,
      "print_status": "SUCCESS",
      "dev_model_name": "N2S",
      "dev_product_name": "A1",
      "dev_access_code": "ACCESS-CODE-SECRET",
      "nozzle_diameter": 0.4,
      "print_job": 4821
    }
  ]
}"#;

const TASKS_FIXTURE: &str = r#"{
  "total": 1,
  "hits": [
    {
      "id": 4821,
      "title": "cube",
      "status": 2,
      "deviceId": "01P00A000000001",
      "mode": "cloud_file"
    }
  ]
}"#;

#[test]
fn a_recorded_bind_list_is_read_without_calling_the_old_route() {
    let script = Script::new(vec![
        answer(
            200,
            r#"{"accessToken":"access-secret-token","refreshToken":"refresh-secret-token","expiresIn":3600}"#,
        ),
        answer(200, BIND_FIXTURE),
        answer(200, TASKS_FIXTURE),
    ]);
    let store = Arc::new(MemoryStore::default());
    let mut cloud = cloud(script.clone(), store);
    cloud.sign_in("a@b.c", "pw").unwrap();

    let devices = cloud.devices().unwrap();
    assert_eq!(devices.len(), 1);
    assert_eq!(devices[0].name, "Shed A1");
    assert_eq!(devices[0].dev_product_name, "A1");
    assert!(devices[0].online);
    assert_eq!(devices[0].print_status.as_deref(), Some("SUCCESS"));
    assert_eq!(devices[0].nozzle_diameter, Some(0.4));
    assert_eq!(devices[0].job_id().as_deref(), Some("4821"));
    assert!(devices::State::of(&devices[0]).may_print());
    let printed = format!("{:?}", devices[0]);
    assert!(!printed.contains("ACCESS-CODE-SECRET"), "{printed}");
    assert!(printed.contains("set"), "{printed}");

    let tasks = cloud.tasks().unwrap();
    assert_eq!(tasks.len(), 1);
    assert_eq!(tasks[0].id().as_deref(), Some("4821"));
    assert_eq!(tasks[0].title, "cube");
    assert_eq!(tasks[0].state(), "finished");

    let seen = script.seen();
    assert_eq!(
        seen[1].url,
        "https://api.bambulab.com/v1/iot-service/api/user/bind"
    );
    assert!(
        !seen
            .iter()
            .any(|request| request.url.contains("device/list")),
        "the removed route was called: {seen:?}"
    );
    assert_eq!(
        seen[2].url,
        "https://api.bambulab.com/v1/user-service/my/tasks?limit=20"
    );
    let logged = format!("{:?}", seen[1]);
    assert!(
        !logged.contains("access-secret-token"),
        "the access token was logged: {logged}"
    );
}

#[test]
fn a_china_account_uses_the_china_host_and_a_later_run_remembers_it() {
    let script = Script::new(vec![
        answer(
            200,
            r#"{"accessToken":"a","refreshToken":"r","expiresIn":3600}"#,
        ),
        answer(200, BIND_FIXTURE),
    ]);
    let store = Arc::new(MemoryStore::default());
    let mut session = cloud(script.clone(), store.clone());
    session.set_region("CN").unwrap();
    session.sign_in("a@b.c", "pw").unwrap();
    assert_eq!(session.devices().unwrap().len(), 1);
    assert!(script.seen()[0].url.starts_with("https://api.bambulab.cn/"));
    assert_eq!(
        script.seen()[1].url,
        "https://api.bambulab.cn/v1/iot-service/api/user/bind"
    );

    let again = Script::new(vec![]);
    let mut restored = cloud(again, store);
    restored.load();
    assert_eq!(restored.host(), api::CHINA_HOST);
    assert!(restored.signed_in());
}

#[test]
fn a_missing_route_is_not_shown_as_the_raw_404_body() {
    let script = Script::new(vec![answer(
        404,
        r#"{"error_msg":"404 Route Not Found","dev_access_code":"ACCESS-CODE-SECRET"}"#,
    )]);
    let store = Arc::new(MemoryStore::default());
    store.set("cloud.access", "access-secret-token").unwrap();
    store.set("cloud.refresh", "refresh-secret-token").unwrap();
    store
        .set(
            "cloud.expires",
            &(shale_host::cloud::now_unix() + 3600).to_string(),
        )
        .unwrap();
    let mut cloud = cloud(script, store);
    cloud.load();

    let err = cloud.devices().unwrap_err();
    let text = err.to_string();
    assert!(text.contains("did not recognise"), "{text}");
    assert!(!text.contains("Route Not Found"), "{text}");
    assert!(!text.contains("error_msg"), "{text}");
    assert!(!text.contains("ACCESS-CODE-SECRET"), "{text}");
    assert!(!text.contains("access-secret-token"), "{text}");
    assert!(
        !format!("{err:?}").contains("ACCESS-CODE-SECRET"),
        "{err:?}"
    );
}

#[test]
fn being_signed_out_is_said_plainly() {
    let script = Script::new(vec![]);
    let store = Arc::new(MemoryStore::default());
    let mut cloud = cloud(script, store);
    assert_eq!(cloud.devices().unwrap_err(), CloudError::SignedOut);
}

#[test]
fn no_error_carries_a_token() {
    let script = Script::new(vec![answer(500, r#"{"error":"internal"}"#)]);
    let store = Arc::new(MemoryStore::default());
    store.set("cloud.access", "SECRET-ACCESS").unwrap();
    store.set("cloud.refresh", "SECRET-REFRESH").unwrap();
    store
        .set(
            "cloud.expires",
            &(shale_host::cloud::now_unix() + 3600).to_string(),
        )
        .unwrap();
    let mut cloud = cloud(script, store);
    cloud.load();

    let text = cloud.devices().unwrap_err().to_string();
    assert!(!text.contains("SECRET-ACCESS"), "{text}");
    assert!(!text.contains("SECRET-REFRESH"), "{text}");
    assert!(text.contains("500"), "{text}");
}

/// The one test with a socket: a loopback server that answers HTTP/1.1 with
/// chunked encoding, to prove the client parses what a real one sends.
#[test]
fn the_real_client_speaks_http_to_a_loopback_server() {
    use std::io::{Read, Write};
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = std::thread::spawn(move || {
        for _ in 0..2 {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = [0u8; 2048];
            let read = stream.read(&mut buffer).unwrap_or(0);
            let request = String::from_utf8_lossy(&buffer[..read]).to_string();
            let body = if request.contains("Content-Length: 2") {
                "4\r\n{\"a\"\r\n3\r\n:1}\r\n0\r\n\r\n".to_string()
            } else {
                r#"{"devices":[]}"#.to_string()
            };
            let head = if body.starts_with("4\r\n") {
                "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n"
                    .to_string()
            } else {
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                )
            };
            let _ = stream.write_all(format!("{head}{body}").as_bytes());
        }
    });

    let transport = HttpTransport;
    let first = transport
        .send(HttpRequest {
            name: "GET /devices",
            method: "GET",
            url: format!("http://127.0.0.1:{port}/devices"),
            headers: vec![("Accept".into(), "application/json".into())],
            body: None,
        })
        .unwrap();
    assert_eq!(first.status, 200);
    assert_eq!(
        first.json().unwrap()["devices"].as_array().unwrap().len(),
        0
    );

    let second = transport
        .send(HttpRequest {
            name: "POST /echo",
            method: "POST",
            url: format!("http://127.0.0.1:{port}/echo"),
            headers: vec![("Content-Type".into(), "application/json".into())],
            body: Some(b"{}".to_vec()),
        })
        .unwrap();
    assert_eq!(second.json().unwrap()["a"], 1);
    server.join().unwrap();
}

/// One mocked Bambu API for the whole sign-in story: password, email code,
/// authenticator, a live token, an expired token, a refresh that answers 401,
/// the printer list, an empty list, a closed port, and sign-out then sign-in.
/// The China host is checked on the same story with the script transport,
/// because pointing the loopback client at `api.bambulab.cn` would leave the mock.
#[test]
fn the_cloud_flow_covers_sign_in_codes_refresh_and_sign_out() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let base = format!("http://127.0.0.1:{port}");
    let seen = Arc::new(Mutex::new(Vec::<Seen>::new()));
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let server_seen = Arc::clone(&seen);
    let server_stop = Arc::clone(&stop);
    let server = std::thread::spawn(move || serve_cloud(listener, server_seen, server_stop));
    let _stop_on_drop = StopFlag(Arc::clone(&stop));

    let store = Arc::new(MemoryStore::default());
    let mut session = Cloud::new(&base, Arc::new(HttpTransport), store.clone());

    // Password, then the printer list, with no refresh while the token is live.
    assert_eq!(session.sign_in("a@b.c", "pw").unwrap(), SignIn::SignedIn);
    assert_eq!(session.devices().unwrap().len(), 1);
    assert_eq!(session.devices().unwrap()[0].name, "Shed A1");
    assert!(
        seen.lock()
            .unwrap()
            .iter()
            .all(|hit| hit.path != "/v1/user-service/user/refreshtoken"),
        "a fresh token must not be refreshed"
    );

    session.sign_out().unwrap();
    assert!(!session.signed_in());
    assert!(store.get("cloud.access").unwrap().is_none());
    assert_eq!(session.sign_in("a@b.c", "pw").unwrap(), SignIn::SignedIn);
    assert!(session.signed_in());

    // Email verification code.
    session.sign_out().unwrap();
    assert_eq!(
        session.sign_in("a@b.c", "code").unwrap(),
        SignIn::NeedsCode {
            tfa_key: "key-1".into(),
            kind: CodeKind::Email,
        }
    );
    session.send_code("a@b.c").unwrap();
    assert_eq!(
        session
            .submit_code("a@b.c", "key-1", "123456", CodeKind::Email)
            .unwrap(),
        SignIn::SignedIn
    );

    // Authenticator.
    session.sign_out().unwrap();
    assert_eq!(
        session.sign_in("a@b.c", "tfa").unwrap(),
        SignIn::NeedsCode {
            tfa_key: "tfa-key".into(),
            kind: CodeKind::Authenticator,
        }
    );
    assert_eq!(
        session
            .submit_code("a@b.c", "tfa-key", "654321", CodeKind::Authenticator)
            .unwrap(),
        SignIn::SignedIn
    );

    // Empty printer list.
    session.sign_out().unwrap();
    assert_eq!(session.sign_in("a@b.c", "empty").unwrap(), SignIn::SignedIn);
    assert!(session.devices().unwrap().is_empty());

    // Expired locally, refresh refused, access token still good.
    session.sign_out().unwrap();
    store.set("cloud.access", "access-ok").unwrap();
    store.set("cloud.refresh", "dead").unwrap();
    store.set("cloud.expires", "1").unwrap();
    store.set("cloud.account", "a@b.c").unwrap();
    let mut expired = Cloud::new(&base, Arc::new(HttpTransport), store.clone());
    expired.load();
    let before = seen.lock().unwrap().len();
    assert_eq!(expired.devices().unwrap().len(), 1);
    {
        let hits = seen.lock().unwrap();
        let refresh: Vec<_> = hits[before..]
            .iter()
            .filter(|hit| hit.path == "/v1/user-service/user/refreshtoken")
            .collect();
        assert_eq!(refresh.len(), 1);
        assert!(
            refresh[0].authorized,
            "refresh without the access token is the 401"
        );
    }
    let again = seen.lock().unwrap().len();
    assert_eq!(expired.devices().unwrap().len(), 1);
    assert!(
        seen.lock().unwrap()[again..]
            .iter()
            .all(|hit| hit.path != "/v1/user-service/user/refreshtoken"),
        "a refused refresh is not asked again"
    );
    assert!(expired.signed_in());

    // Expired, refresh refused, access token refused: clear the session.
    store.set("cloud.access", "access-stale").unwrap();
    store.set("cloud.refresh", "dead").unwrap();
    store.set("cloud.expires", "1").unwrap();
    store.set("cloud.account", "a@b.c").unwrap();
    store.set("cloud.refresh_ok", "1").unwrap();
    let mut stale = Cloud::new(&base, Arc::new(HttpTransport), store.clone());
    stale.load();
    let err = stale.devices().unwrap_err();
    assert_eq!(err, CloudError::NeedsSignIn);
    let text = err.to_string();
    assert!(text.contains("Sign in again"), "{text}");
    assert!(!text.contains("access-stale"), "{text}");
    assert!(!text.contains("dead"), "{text}");
    assert!(!stale.signed_in());
    assert!(store.get("cloud.access").unwrap().is_none());
    assert!(store.get("cloud.refresh").unwrap().is_none());

    // The network is down. The session stays, and the error names the call.
    store.set("cloud.access", "access-ok").unwrap();
    store.set("cloud.refresh", "refresh-ok").unwrap();
    store
        .set(
            "cloud.expires",
            &(shale_host::cloud::now_unix() + 3600).to_string(),
        )
        .unwrap();
    store.set("cloud.account", "a@b.c").unwrap();
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let closed_port = closed.local_addr().unwrap().port();
    drop(closed);
    let mut offline = Cloud::new(
        &format!("http://127.0.0.1:{closed_port}"),
        Arc::new(HttpTransport),
        store.clone(),
    );
    offline.load();
    let err = offline.devices().unwrap_err();
    assert!(matches!(err, CloudError::Unreachable { .. }), "{err}");
    assert!(offline.signed_in());
    assert!(!err.to_string().contains("access-ok"), "{err}");

    // China is a different host, and it does not keep the global tokens.
    let script = Script::new(vec![answer(
        200,
        r#"{"accessToken":"a","refreshToken":"r","expiresIn":3600}"#,
    )]);
    let cn_store = Arc::new(MemoryStore::default());
    let mut china = cloud(script.clone(), cn_store);
    china.set_region("China").unwrap();
    assert_eq!(china.sign_in("a@b.c", "pw").unwrap(), SignIn::SignedIn);
    assert!(script.seen()[0].url.starts_with("https://api.bambulab.cn/"));
    china.sign_out().unwrap();
    assert!(!china.signed_in());

    stop.store(true, std::sync::atomic::Ordering::SeqCst);
    server.join().unwrap();
}

struct StopFlag(Arc<std::sync::atomic::AtomicBool>);

impl Drop for StopFlag {
    fn drop(&mut self) {
        self.0.store(true, std::sync::atomic::Ordering::SeqCst);
    }
}

#[derive(Clone)]
struct Seen {
    path: String,
    authorized: bool,
}

fn serve_cloud(
    listener: std::net::TcpListener,
    seen: Arc<Mutex<Vec<Seen>>>,
    stop: Arc<std::sync::atomic::AtomicBool>,
) {
    listener.set_nonblocking(true).unwrap();
    while !stop.load(std::sync::atomic::Ordering::SeqCst) {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(2)));
                let mut raw = Vec::new();
                let mut buf = [0u8; 4096];
                loop {
                    match std::io::Read::read(&mut stream, &mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            raw.extend_from_slice(&buf[..n]);
                            if raw.windows(4).any(|window| window == b"\r\n\r\n") {
                                let header_end =
                                    raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
                                let head = String::from_utf8_lossy(&raw[..header_end]).to_string();
                                let length = head
                                    .lines()
                                    .find_map(|line| {
                                        let (name, value) = line.split_once(':')?;
                                        name.eq_ignore_ascii_case("content-length")
                                            .then(|| value.trim().parse::<usize>().ok())
                                            .flatten()
                                    })
                                    .unwrap_or(0);
                                if raw.len() >= header_end + 4 + length {
                                    break;
                                }
                            }
                        }
                    }
                }
                if raw.is_empty() {
                    continue;
                }
                let text = String::from_utf8_lossy(&raw).to_string();
                let line = text.lines().next().unwrap_or("");
                let mut parts = line.split_whitespace();
                let method = parts.next().unwrap_or("").to_string();
                let path = parts
                    .next()
                    .unwrap_or("/")
                    .split('?')
                    .next()
                    .unwrap_or("/")
                    .to_string();
                let authorized = text.lines().any(|header| {
                    header
                        .to_ascii_lowercase()
                        .starts_with("authorization: bearer ")
                        && header.trim().len() > "authorization: bearer ".len()
                });
                let head = text.split("\r\n\r\n").next().unwrap_or("");
                let body = text.split("\r\n\r\n").nth(1).unwrap_or("");
                let bearer = bearer_kind(head);
                seen.lock().unwrap().push(Seen {
                    path: path.clone(),
                    authorized,
                });
                let (status, payload) = cloud_answer(&method, &path, authorized, bearer, body);
                let bytes = payload.into_bytes();
                let response = format!(
                    "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    bytes.len()
                );
                let _ = std::io::Write::write_all(&mut stream, response.as_bytes());
                let _ = std::io::Write::write_all(&mut stream, &bytes);
            }
            Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            Err(_) => break,
        }
    }
}

fn bearer_kind(head: &str) -> &'static str {
    let Some(line) = head
        .lines()
        .find(|line| line.to_ascii_lowercase().starts_with("authorization:"))
    else {
        return "none";
    };
    if line.contains("access-stale") {
        "stale"
    } else if line.contains("access-empty") {
        "empty"
    } else if line.to_ascii_lowercase().contains("bearer ") {
        "other"
    } else {
        "none"
    }
}

fn cloud_answer(
    method: &str,
    path: &str,
    authorized: bool,
    bearer: &str,
    body: &str,
) -> (u16, String) {
    let refused =
        r#"{"message":"The client must authenticate itself to get the requested response."}"#;
    let tokens = |access: &str, refresh: &str| {
        format!(r#"{{"accessToken":"{access}","refreshToken":"{refresh}","expiresIn":86400}}"#)
    };
    let printer =
        r#"{"devices":[{"dev_id":"01","name":"Shed A1","online":true,"print_status":"IDLE"}]}"#;
    match (method, path) {
        ("POST", "/v1/user-service/user/login") => {
            if body.contains("\"tfaCode\"") {
                return if body.contains("654321") {
                    (200, tokens("access-tfa", "refresh-tfa"))
                } else {
                    (400, r#"{"error":"the code is wrong"}"#.into())
                };
            }
            if body.contains("\"code\":") {
                return if body.contains("123456") {
                    (200, tokens("access-code", "refresh-code"))
                } else {
                    (400, r#"{"error":"the code is wrong"}"#.into())
                };
            }
            if body.contains("\"password\":\"code\"") {
                return (200, r#"{"loginType":"verifyCode","tfaKey":"key-1"}"#.into());
            }
            if body.contains("\"password\":\"tfa\"") {
                return (200, r#"{"loginType":"tfa","tfaKey":"tfa-key"}"#.into());
            }
            if body.contains("\"password\":\"empty\"") {
                return (200, tokens("access-empty", "refresh-empty"));
            }
            (200, tokens("access-ok", "refresh-ok"))
        }
        ("POST", "/v1/user-service/user/sendemail/code") => (200, "{}".into()),
        ("POST", "/v1/user-service/user/refreshtoken") => {
            if !authorized || body.contains("\"refreshToken\":\"dead\"") {
                (401, refused.into())
            } else {
                (200, tokens("access-new", "refresh-new"))
            }
        }
        ("GET", "/v1/iot-service/api/user/bind") => match bearer {
            "none" | "stale" => (401, refused.into()),
            "empty" => (200, r#"{"devices":[]}"#.into()),
            _ => (200, printer.into()),
        },
        _ => (404, r#"{"error":"no route"}"#.into()),
    }
}
