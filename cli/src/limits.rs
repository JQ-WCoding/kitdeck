// Plan limits for the kitdeck status bar: Codex's from its own app server (account/rateLimits/read),
// Claude Code's from the rate_limits object it passes to a status line command, cached by --statusline.
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn cache_path() -> Option<PathBuf> {
    home().map(|h| h.join(".local/state/kitdeck/limits/claude.json"))
}

/// Claude Code's rate_limits windows as { five_hour: {used, resets_at}, seven_day: ... }; windows whose reset passed are dropped.
pub fn claude_windows(rate_limits: &Value, at: u64) -> Value {
    let mut out = serde_json::Map::new();
    if let Some(map) = rate_limits.as_object() {
        for (name, w) in map {
            let Some(used) = w.get("used_percentage").and_then(Value::as_f64) else {
                continue;
            };
            let resets = w.get("resets_at").and_then(Value::as_u64);
            if resets.is_some_and(|r| r <= at) {
                continue;
            }
            out.insert(name.clone(), json!({ "used": used, "resets_at": resets }));
        }
    }
    Value::Object(out)
}

/// Codex's limits as [{ id, name, model, primary, secondary }] from an account/rateLimits/read result.
pub fn codex_limits(result: &Value) -> Value {
    let window = |w: &Value| -> Value {
        if w.is_null() {
            return Value::Null;
        }
        json!({
            "used": w.get("usedPercent").and_then(Value::as_f64),
            "window_mins": w.get("windowDurationMins").and_then(Value::as_u64),
            "resets_at": w.get("resetsAt").and_then(Value::as_u64),
        })
    };
    let one = |s: &Value| -> Value {
        json!({
            "id": s.get("limitId").cloned().unwrap_or(Value::Null),
            "name": s.get("limitName").cloned().unwrap_or(Value::Null),
            "model": s.get("normalModelSlug").cloned().unwrap_or(Value::Null),
            "primary": window(s.get("primary").unwrap_or(&Value::Null)),
            "secondary": window(s.get("secondary").unwrap_or(&Value::Null)),
        })
    };
    let mut list: Vec<Value> = match result.get("rateLimitsByLimitId").and_then(Value::as_object) {
        Some(m) if !m.is_empty() => m.values().map(one).collect(),
        _ => result.get("rateLimits").map(one).into_iter().collect(),
    };
    // The general "codex" limit first, then model-specific ones by id.
    list.sort_by_key(|l| {
        let id = l["id"].as_str().unwrap_or("").to_string();
        (id != "codex", id)
    });
    let plan = result
        .pointer("/rateLimits/planType")
        .cloned()
        .unwrap_or(Value::Null);
    json!({ "plan": plan, "limits": list })
}

fn find_codex() -> Option<PathBuf> {
    let exe = if cfg!(windows) { "codex.exe" } else { "codex" };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    if let Some(h) = home() {
        dirs.push(h.join(".local/bin"));
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/usr/local/bin"));
    dirs.into_iter().map(|d| d.join(exe)).find(|p| p.is_file())
}

/// Asks a short-lived codex app-server for the account's limits; None when codex is missing, signed out or slow.
fn read_codex() -> Option<Value> {
    let codex = find_codex()?;
    let mut child = Command::new(codex)
        .arg("app-server")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdin = child.stdin.take()?;
    let stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel::<Value>();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                if v.get("id").is_some() && tx.send(v).is_err() {
                    break;
                }
            }
        }
    });
    let deadline = std::time::Instant::now() + Duration::from_secs(15);
    let wait = |id: u64| -> Option<Value> {
        loop {
            let left = deadline.checked_duration_since(std::time::Instant::now())?;
            let v = rx.recv_timeout(left).ok()?;
            if v["id"].as_u64() == Some(id) {
                return Some(v);
            }
        }
    };
    let send = |stdin: &mut std::process::ChildStdin, v: Value| writeln!(stdin, "{v}").ok();
    let version = env!("CARGO_PKG_VERSION");
    let result = (|| {
        send(
            &mut stdin,
            json!({"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "kitdeck", "version": version}}}),
        )?;
        wait(1)?.get("result")?;
        send(&mut stdin, json!({"method": "initialized"}))?;
        send(
            &mut stdin,
            json!({"id": 2, "method": "account/rateLimits/read", "params": null}),
        )?;
        wait(2)?.get("result").cloned()
    })();
    let _ = child.kill();
    let _ = child.wait();
    result.map(|r| codex_limits(&r))
}

fn read_claude() -> Option<Value> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(cache_path()?).ok()?).ok()?;
    let windows = claude_windows(v.get("rate_limits")?, now());
    Some(json!({ "windows": windows, "updated_at": v.get("at").cloned().unwrap_or(Value::Null) }))
}

/// --limits: { claude: {windows, updated_at} | null, codex: {plan, limits} | null }
pub fn print_limits() {
    let codex = std::thread::spawn(read_codex);
    let claude = read_claude();
    let codex = codex.join().ok().flatten();
    println!("{}", json!({ "claude": claude, "codex": codex }));
}

/// --statusline: a Claude Code status line command. Caches rate_limits for --limits and prints a short line.
pub fn statusline() {
    let mut input = String::new();
    let _ = std::io::stdin().read_to_string(&mut input);
    let v: Value = serde_json::from_str(&input).unwrap_or(Value::Null);
    let at = now();
    if let (Some(rl), Some(path)) = (v.get("rate_limits"), cache_path()) {
        // A session idle since before a reset has no live window left; it must not wipe what a newer session cached.
        if claude_windows(rl, at)
            .as_object()
            .is_some_and(|w| !w.is_empty())
        {
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let tmp = path.with_extension("json.tmp");
            if std::fs::write(&tmp, json!({ "rate_limits": rl, "at": at }).to_string()).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    }
    let model = v
        .pointer("/model/display_name")
        .and_then(Value::as_str)
        .unwrap_or("Claude");
    let mut line = model.to_string();
    let windows = claude_windows(v.get("rate_limits").unwrap_or(&Value::Null), at);
    for (key, label) in [("five_hour", "5H"), ("seven_day", "7D")] {
        if let Some(used) = windows
            .pointer(&format!("/{key}/used"))
            .and_then(Value::as_f64)
        {
            line.push_str(&format!(" · {label} {}%", used.round()));
        }
    }
    println!("{line}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_windows_keeps_live_windows() {
        let rl = json!({
            "five_hour": {"used_percentage": 23.5, "resets_at": 2000},
            "seven_day": {"used_percentage": 41, "resets_at": 500},
            "spend_limit": {"resets_at": 3000}
        });
        let w = claude_windows(&rl, 1000);
        assert_eq!(w["five_hour"]["used"], 23.5);
        assert_eq!(w["five_hour"]["resets_at"], 2000);
        assert!(w.get("seven_day").is_none(), "reset passed");
        assert!(w.get("spend_limit").is_none(), "no percentage");
    }

    #[test]
    fn codex_limits_lists_each_limit_codex_first() {
        let r = json!({
            "rateLimits": {"limitId": "codex", "planType": "pro", "primary": {"usedPercent": 14, "windowDurationMins": 10080, "resetsAt": 9}, "secondary": null},
            "rateLimitsByLimitId": {
                "spark": {"limitId": "spark", "normalModelSlug": "gpt-spark", "primary": {"usedPercent": 3}, "secondary": null},
                "codex": {"limitId": "codex", "primary": {"usedPercent": 14, "windowDurationMins": 10080, "resetsAt": 9}, "secondary": {"usedPercent": 50, "windowDurationMins": 300}}
            }
        });
        let c = codex_limits(&r);
        assert_eq!(c["plan"], "pro");
        assert_eq!(c["limits"][0]["id"], "codex");
        assert_eq!(c["limits"][0]["primary"]["used"], 14.0);
        assert_eq!(c["limits"][0]["secondary"]["window_mins"], 300);
        assert_eq!(c["limits"][1]["model"], "gpt-spark");
        assert!(c["limits"][1]["secondary"].is_null());
    }

    #[test]
    fn codex_limits_falls_back_to_the_single_snapshot() {
        let r = json!({"rateLimits": {"limitId": "codex", "primary": {"usedPercent": 1}}});
        assert_eq!(codex_limits(&r)["limits"].as_array().unwrap().len(), 1);
    }
}
