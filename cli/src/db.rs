// DB connections for agents: each user's Oracle or PostgreSQL targets, kept in the kitdeck config dir
// without passwords; the password lives in the OS credential store (macOS Keychain, Windows
// Credential Manager). Each connection is registered in Claude Code and Codex as the MCP server
// "kitdeck-db-<name>", which runs "kitdeck db run <name>": that reads the password and starts
// kitdeck's Node MCP server (db-mcp/, embedded here and installed by "kitdeck db setup").
use serde_json::{json, Value};
use std::io::{BufRead, IsTerminal, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const SERVER_JS: &str = include_str!("../../db-mcp/server.js");
const PACKAGE_JSON: &str = include_str!("../../db-mcp/package.json");
const PACKAGE_LOCK: &str = include_str!("../../db-mcp/package-lock.json");
const SERVICE: &str = "kitdeck-db";
const PREFIX: &str = "kitdeck-db-";

const HELP: &str = "kitdeck db - DB connections for Claude Code and Codex (Oracle 12c+, PostgreSQL)

Usage: kitdeck db setup                 install the MCP server (needs Node 18.12+)
       kitdeck db add [<name>] [options] add a connection (asks for what is missing; the password is never echoed)
       kitdeck db list                  connections as JSON (no passwords)
       kitdeck db test <name>           connect once and print the server version
       kitdeck db rm <name>             unregister, forget the password, remove
       kitdeck db run <name>            the MCP server command Claude Code and Codex start

add options:
  --kind oracle|postgres  --host <host>  --port <port>  --database <service or db name>  --user <user>
  --write           let agents run INSERT/UPDATE/DELETE/DDL here (default: read-only)
  --ssl             PostgreSQL over TLS
  --password-stdin  read the password from the first line of stdin
  --no-test         save without trying to connect
";

fn home() -> PathBuf {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn config_dir() -> PathBuf {
    if cfg!(windows) {
        if let Some(a) = std::env::var_os("APPDATA") {
            return PathBuf::from(a).join("kitdeck");
        }
    }
    match std::env::var_os("XDG_CONFIG_HOME") {
        Some(x) if !x.is_empty() => PathBuf::from(x).join("kitdeck"),
        _ => home().join(".config/kitdeck"),
    }
}

fn server_dir() -> PathBuf {
    if cfg!(windows) {
        if let Some(a) = std::env::var_os("LOCALAPPDATA") {
            return PathBuf::from(a).join("kitdeck").join("db-mcp");
        }
    }
    home().join(".local/share/kitdeck/db-mcp")
}

fn store_path() -> PathBuf {
    config_dir().join("connections.json")
}

fn fail(msg: &str) -> ! {
    eprintln!("kitdeck db: {msg}");
    std::process::exit(2)
}

pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 32
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

fn load() -> Vec<Value> {
    std::fs::read_to_string(store_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.get("connections").and_then(Value::as_array).cloned())
        .unwrap_or_default()
}

fn save(list: &[Value]) {
    let path = store_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let text = serde_json::to_string_pretty(&json!({ "connections": list })).expect("serializes");
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, text + "\n")
        .and_then(|_| std::fs::rename(&tmp, &path))
        .is_err()
    {
        fail(&format!("cannot write {}", path.display()));
    }
}

fn find(name: &str) -> Value {
    load()
        .into_iter()
        .find(|c| c["name"] == name)
        .unwrap_or_else(|| fail(&format!("no connection named {name} (kitdeck db list)")))
}

// ---------- password (the only code that touches the credential store) ----------

fn entry(name: &str) -> keyring::Entry {
    keyring::Entry::new(SERVICE, name).unwrap_or_else(|e| fail(&format!("credential store: {e}")))
}
fn secret_set(name: &str, password: &str) {
    if let Err(e) = entry(name).set_password(password) {
        fail(&format!(
            "cannot save the password in the credential store: {e}"
        ));
    }
}
fn secret_get(name: &str) -> Option<String> {
    entry(name).get_password().ok()
}
fn secret_delete(name: &str) {
    let _ = entry(name).delete_credential();
}

// ---------- programs ----------

/// A program on PATH or in the usual install folders; on Windows also its .exe or .cmd.
fn which(name: &str, extra: &[PathBuf]) -> Option<PathBuf> {
    let exts: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd", ".bat", ""]
    } else {
        &[""]
    };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    dirs.extend(extra.iter().cloned());
    for d in dirs {
        for e in exts {
            let p = d.join(format!("{name}{e}"));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn tool_dirs() -> Vec<PathBuf> {
    let h = home();
    let mut v = vec![
        h.join(".local/bin"),
        h.join(".claude/local"),
        h.join(".npm-global/bin"),
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ];
    if let Some(a) = std::env::var_os("APPDATA") {
        v.push(PathBuf::from(a).join("npm"));
    }
    if let Some(p) = std::env::var_os("ProgramFiles") {
        v.push(PathBuf::from(p).join("nodejs"));
    }
    // nvm: the newest installed Node (GUI apps often start without nvm's PATH).
    if let Ok(rd) = std::fs::read_dir(h.join(".nvm/versions/node")) {
        let mut vs: Vec<PathBuf> = rd.flatten().map(|e| e.path().join("bin")).collect();
        vs.sort_by_key(|p| node_version_key(p));
        v.extend(vs.into_iter().rev());
    }
    v
}

fn node_version_key(bin: &Path) -> Vec<u32> {
    bin.parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .map(|n| {
            n.trim_start_matches('v')
                .split('.')
                .filter_map(|x| x.parse().ok())
                .collect()
        })
        .unwrap_or_default()
}

/// A Command for a program found by which(); a Windows .cmd/.bat runs through cmd /c.
fn command(prog: &Path) -> Command {
    let ext = prog
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if cfg!(windows) && (ext == "cmd" || ext == "bat") {
        let mut c = Command::new("cmd");
        c.arg("/d").arg("/c").arg(prog);
        c
    } else {
        Command::new(prog)
    }
}

/// The node setup used (recorded in node-path), else one found now.
fn node() -> Option<PathBuf> {
    if let Ok(p) = std::fs::read_to_string(server_dir().join("node-path")) {
        let p = PathBuf::from(p.trim());
        if p.is_file() {
            return Some(p);
        }
    }
    which("node", &tool_dirs())
}

fn node_major(node: &Path) -> Option<(u32, u32)> {
    let out = Command::new(node).arg("--version").output().ok()?;
    let v = String::from_utf8_lossy(&out.stdout);
    let mut it = v
        .trim()
        .trim_start_matches('v')
        .split('.')
        .map(|x| x.parse::<u32>().ok());
    Some((it.next()??, it.next()??))
}

fn server_installed() -> bool {
    let d = server_dir();
    d.join("server.js").is_file()
        && d.join("node_modules/pg").is_dir()
        && d.join("node_modules/oracledb").is_dir()
        && std::fs::read_to_string(d.join("server.js")).is_ok_and(|s| s == SERVER_JS)
}

// ---------- commands ----------

pub fn main(args: Vec<String>) {
    let mut it = args.into_iter();
    match it.next().as_deref() {
        Some("setup") => setup(),
        Some("add") => add(it.collect()),
        Some("list") => list(),
        Some("test") => test(&it.next().unwrap_or_else(|| fail("test needs a name"))),
        Some("rm") | Some("remove") => rm(&it.next().unwrap_or_else(|| fail("rm needs a name"))),
        Some("run") => run(&it.next().unwrap_or_else(|| fail("run needs a name"))),
        Some("-h") | Some("--help") | None => print!("{HELP}"),
        Some(other) => fail(&format!("unknown command {other} (kitdeck db --help)")),
    }
}

fn setup() {
    let node = which("node", &tool_dirs())
        .unwrap_or_else(|| fail("Node.js 18.12 or later is needed: https://nodejs.org (then run kitdeck db setup again)"));
    match node_major(&node) {
        Some((maj, min)) if maj > 18 || (maj == 18 && min >= 12) => {}
        Some((maj, min)) => fail(&format!(
            "Node {maj}.{min} at {} is too old; 18.12 or later is needed",
            node.display()
        )),
        None => fail(&format!("cannot run {}", node.display())),
    }
    let npm_dir: Vec<PathBuf> = node
        .parent()
        .map(|p| vec![p.to_path_buf()])
        .unwrap_or_default();
    let npm = which("npm", &npm_dir).unwrap_or_else(|| fail("npm was not found next to node"));
    let d = server_dir();
    if std::fs::create_dir_all(&d).is_err() {
        fail(&format!("cannot create {}", d.display()));
    }
    for (f, text) in [
        ("server.js", SERVER_JS),
        ("package.json", PACKAGE_JSON),
        ("package-lock.json", PACKAGE_LOCK),
    ] {
        if std::fs::write(d.join(f), text).is_err() {
            fail(&format!("cannot write {}", d.join(f).display()));
        }
    }
    let _ = std::fs::write(d.join("node-path"), node.to_string_lossy().as_bytes());
    // The drivers need no install scripts (oracledb runs in Thin mode). npm is a node script, so
    // this node goes first on PATH (an nvm node is often not on a GUI app's PATH).
    let mut path: Vec<PathBuf> = npm_dir.clone();
    if let Some(p) = std::env::var_os("PATH") {
        path.extend(std::env::split_paths(&p));
    }
    let ok = command(&npm)
        .env("PATH", std::env::join_paths(path).unwrap_or_default())
        .args([
            "ci",
            "--omit=dev",
            "--ignore-scripts",
            "--no-audit",
            "--no-fund",
            "--loglevel=error",
        ])
        .current_dir(&d)
        .status()
        .is_ok_and(|s| s.success());
    if !ok {
        fail(&format!("npm ci failed in {}", d.display()));
    }
    println!(
        "db MCP server installed in {} (node {})",
        d.display(),
        node.display()
    );
}

fn prompt(label: &str, default: Option<&str>) -> String {
    let mut out = std::io::stderr();
    match default {
        Some(d) => write!(out, "{label} [{d}]: "),
        None => write!(out, "{label}: "),
    }
    .ok();
    out.flush().ok();
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line).ok();
    let v = line.trim().to_string();
    if v.is_empty() {
        default.map(str::to_string).unwrap_or_default()
    } else {
        v
    }
}

fn add(args: Vec<String>) {
    let mut name: Option<String> = None;
    let (mut kind, mut host, mut port, mut database, mut user) = (None, None, None, None, None);
    let (mut write, mut ssl, mut pw_stdin, mut no_test) = (false, false, false, false);
    let mut it = args.into_iter();
    while let Some(a) = it.next() {
        let mut val = |flag: &str| {
            it.next()
                .unwrap_or_else(|| fail(&format!("{flag} needs a value")))
        };
        match a.as_str() {
            "--kind" => kind = Some(val("--kind")),
            "--host" => host = Some(val("--host")),
            "--port" => port = Some(val("--port")),
            "--database" => database = Some(val("--database")),
            "--user" => user = Some(val("--user")),
            "--write" => write = true,
            "--ssl" => ssl = true,
            "--password-stdin" => pw_stdin = true,
            "--no-test" => no_test = true,
            "--password" => fail("the password is not taken on the command line; it is asked for, or use --password-stdin"),
            s if s.starts_with('-') => fail(&format!("unknown option {s}")),
            s if name.is_none() => name = Some(s.to_string()),
            s => fail(&format!("unexpected argument {s}")),
        }
    }
    let tty = std::io::stdin().is_terminal();
    let ask = |v: Option<String>, label: &str, default: Option<&str>| -> String {
        match v {
            Some(v) => v,
            None if tty => prompt(label, default),
            None => default
                .map(str::to_string)
                .unwrap_or_else(|| fail(&format!("{label} is missing"))),
        }
    };
    let name = ask(name, "Name (a-z 0-9 - _)", None);
    if !valid_name(&name) {
        fail("the name takes lowercase letters, digits, - and _ (up to 32)");
    }
    let kind = ask(kind, "Kind (oracle/postgres)", Some("oracle"));
    let kind = match kind.as_str() {
        "oracle" | "ora" => "oracle",
        "postgres" | "postgresql" | "pg" => "postgres",
        _ => fail("kind is oracle or postgres"),
    };
    let host = ask(host, "Host", None);
    let port = ask(
        port,
        "Port",
        Some(if kind == "oracle" { "1521" } else { "5432" }),
    );
    let port: u16 = port.parse().unwrap_or_else(|_| fail("port is a number"));
    let database = ask(
        database,
        if kind == "oracle" {
            "Service name"
        } else {
            "Database"
        },
        None,
    );
    let user = ask(user, "User", None);
    if host.is_empty() || database.is_empty() || user.is_empty() {
        fail("host, database and user are needed");
    }
    if tty && !write && !pw_stdin {
        let w = prompt("Allow agents to write here? (y/N)", Some("n"));
        write = matches!(w.as_str(), "y" | "Y" | "yes");
    }
    let password = if pw_stdin {
        let mut line = String::new();
        std::io::stdin().lock().read_line(&mut line).ok();
        line.trim_end_matches(['\r', '\n']).to_string()
    } else if tty {
        rpassword::prompt_password("Password (not shown): ")
            .unwrap_or_else(|_| fail("cannot read the password"))
    } else {
        fail("no terminal to ask the password; use --password-stdin")
    };
    let conn = json!({ "name": name, "kind": kind, "host": host, "port": port, "database": database,
        "user": user, "write": write, "ssl": ssl && kind == "postgres" });
    if !no_test {
        if !server_installed() {
            fail("the MCP server is not installed: run kitdeck db setup (or add --no-test)");
        }
        match check(&conn, &password) {
            Ok(v) => eprintln!("connected: {v}"),
            Err(e) => fail(&format!("connection failed, nothing saved: {e}")),
        }
    }
    secret_set(&name, &password);
    let mut list: Vec<Value> = load()
        .into_iter()
        .filter(|c| c["name"] != name.as_str())
        .collect();
    list.push(conn);
    list.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    save(&list);
    let reg = register(&name);
    println!(
        "{}",
        json!({ "added": name, "write": write, "registered": reg })
    );
}

/// Runs the server's --check with the connection; Ok(version) or Err(message).
fn check(conn: &Value, password: &str) -> Result<String, String> {
    let node = node().ok_or("node was not found (kitdeck db setup)")?;
    let out = Command::new(node)
        .arg(server_dir().join("server.js"))
        .arg("--check")
        .env("KITDECK_DB_CONFIG", conn.to_string())
        .env("KITDECK_DB_PASSWORD", password)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    let v: Value = serde_json::from_slice(&out.stdout)
        .map_err(|_| String::from_utf8_lossy(&out.stderr).trim().to_string())?;
    if v["ok"] == true {
        Ok(v["version"].as_str().unwrap_or("ok").to_string())
    } else {
        Err(v["error"].as_str().unwrap_or("unknown error").to_string())
    }
}

fn test(name: &str) {
    let conn = find(name);
    let pw = secret_get(name)
        .unwrap_or_else(|| fail(&format!("no password saved for {name}; add it again")));
    match check(&conn, &pw) {
        Ok(v) => println!("{}", json!({ "ok": true, "version": v })),
        Err(e) => {
            println!("{}", json!({ "ok": false, "error": e }));
            std::process::exit(1);
        }
    }
}

fn agents() -> [(&'static str, Option<PathBuf>); 2] {
    let dirs = tool_dirs();
    [
        ("claude", which("claude", &dirs)),
        ("codex", which("codex", &dirs)),
    ]
}

/// Registers kitdeck-db-<name> in Claude Code (user scope) and Codex; {claude, codex}: true, false or "not installed".
fn register(name: &str) -> Value {
    let me = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("kitdeck"));
    let server = format!("{PREFIX}{name}");
    let mut out = serde_json::Map::new();
    for (agent, prog) in agents() {
        let Some(prog) = prog else {
            out.insert(agent.into(), json!("not installed"));
            continue;
        };
        unregister_one(agent, &prog, &server);
        let mut c = command(&prog);
        c.args(["mcp", "add"]);
        if agent == "claude" {
            c.args(["-s", "user"]);
        }
        c.arg(&server).arg("--").arg(&me).args(["db", "run", name]);
        let ok = c
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success());
        out.insert(agent.into(), json!(ok));
    }
    Value::Object(out)
}

fn unregister_one(agent: &str, prog: &Path, server: &str) {
    let mut c = command(prog);
    c.args(["mcp", "remove"]);
    if agent == "claude" {
        c.args(["-s", "user"]);
    }
    let _ = c
        .arg(server)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// Whether kitdeck-db-<name> is in Claude Code's user config and in Codex's config, read from their files.
fn registered(name: &str) -> Value {
    let server = format!("{PREFIX}{name}");
    let claude = std::fs::read_to_string(home().join(".claude.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .is_some_and(|v| v.pointer(&format!("/mcpServers/{server}")).is_some());
    let codex_home = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".codex"));
    let codex = std::fs::read_to_string(codex_home.join("config.toml")).is_ok_and(|s| {
        s.lines().any(|l| {
            let l = l.trim();
            l == format!("[mcp_servers.{server}]") || l == format!("[mcp_servers.\"{server}\"]")
        })
    });
    json!({ "claude": claude, "codex": codex })
}

fn list() {
    let conns: Vec<Value> = load()
        .into_iter()
        .map(|mut c| {
            let name = c["name"].as_str().unwrap_or("").to_string();
            c["password_saved"] = json!(secret_get(&name).is_some());
            c["registered"] = registered(&name);
            c["server"] = json!(format!("{PREFIX}{name}"));
            c
        })
        .collect();
    let node = node();
    let out = json!({
        "connections": conns,
        "server": { "installed": server_installed(), "dir": server_dir(), "node": node },
        "store": store_path(),
    });
    println!(
        "{}",
        serde_json::to_string_pretty(&out).expect("serializes")
    );
}

fn rm(name: &str) {
    let list = load();
    if !list.iter().any(|c| c["name"] == name) {
        fail(&format!("no connection named {name}"));
    }
    let server = format!("{PREFIX}{name}");
    for (agent, prog) in agents() {
        if let Some(p) = prog {
            unregister_one(agent, &p, &server);
        }
    }
    secret_delete(name);
    save(
        &list
            .into_iter()
            .filter(|c| c["name"] != name)
            .collect::<Vec<_>>(),
    );
    println!("{}", json!({ "removed": name }));
}

/// The MCP server command: stdio passes straight through to the Node server.
fn run(name: &str) {
    let conn = find(name);
    let pw = secret_get(name).unwrap_or_else(|| {
        fail(&format!(
            "no password saved for {name}; run kitdeck db add {name} again"
        ))
    });
    if !server_installed() {
        fail("the MCP server is not installed or is from another kitdeck version: run kitdeck db setup");
    }
    let node = node().unwrap_or_else(|| fail("node was not found: run kitdeck db setup"));
    let status = Command::new(node)
        .arg(server_dir().join("server.js"))
        .env("KITDECK_DB_CONFIG", conn.to_string())
        .env("KITDECK_DB_PASSWORD", pw)
        .status()
        .unwrap_or_else(|e| fail(&format!("cannot start node: {e}")));
    std::process::exit(status.code().unwrap_or(1));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert!(valid_name("wms-dev_1"));
        assert!(!valid_name(""));
        assert!(!valid_name("WMS"));
        assert!(!valid_name("a b"));
        assert!(!valid_name("../x"));
        assert!(!valid_name(&"a".repeat(33)));
    }

    #[test]
    fn embedded_server_matches_package() {
        let pkg: Value = serde_json::from_str(PACKAGE_JSON).unwrap();
        assert_eq!(pkg["version"], env!("CARGO_PKG_VERSION"));
        assert!(SERVER_JS.contains("kitdeck-db"));
        assert!(PACKAGE_LOCK.contains("\"oracledb\""));
    }

    #[test]
    fn nvm_versions_sort_numerically() {
        let a = node_version_key(Path::new("/x/v9.1.0/bin"));
        let b = node_version_key(Path::new("/x/v24.22.1/bin"));
        assert!(a < b);
    }
}
