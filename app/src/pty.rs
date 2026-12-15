//! Terminal sessions for the dock: the user's login shell in a project folder, wired to xterm.js.
//! kitdeck itself still writes nothing to repos; a session runs only what the user types (or the
//! "claude" command the user asked to start).

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Ptys {
    next: AtomicU32,
    map: Mutex<HashMap<u32, Session>>,
}

impl Ptys {
    pub fn kill_all(&self) {
        if let Ok(mut map) = self.map.lock() {
            for (_, mut s) in map.drain() {
                let _ = s.child.kill();
            }
        }
    }
}

#[derive(Serialize, Clone)]
pub struct PtyEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    exit: Option<bool>,
}

fn shell() -> CommandBuilder {
    #[cfg(windows)]
    {
        let mut c = CommandBuilder::new("powershell.exe");
        c.arg("-NoLogo");
        c
    }
    #[cfg(not(windows))]
    {
        let sh = std::env::var("SHELL")
            .ok()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "/bin/zsh".into());
        let mut c = CommandBuilder::new(sh);
        // Login shell: an app opened from the Dock has a bare PATH; the profile adds node, claude, etc.
        c.arg("-l");
        c
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(2),
        cols: cols.max(10),
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// Splits off a trailing incomplete UTF-8 sequence so a multibyte character cut by a read boundary
/// (Korean text, box drawing) is sent whole with the next chunk.
pub fn take_utf8(buf: &mut Vec<u8>) -> String {
    let cut = match std::str::from_utf8(buf) {
        Ok(_) => buf.len(),
        Err(e) if e.error_len().is_none() => e.valid_up_to(),
        Err(_) => buf.len(),
    };
    let rest = buf.split_off(cut);
    let text = String::from_utf8_lossy(buf).into_owned();
    *buf = rest;
    text
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn pty_open(
    app: AppHandle,
    cwd: String,
    cmd: Option<String>,
    session: Option<String>,
    cols: u16,
    rows: u16,
    on_event: Channel<PtyEvent>,
    ptys: State<'_, Ptys>,
) -> Result<u32, String> {
    if !std::path::Path::new(&cwd).is_dir() {
        return Err(format!("not a folder: {cwd}"));
    }
    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| e.to_string())?;
    let mut c = shell();
    c.cwd(&cwd);
    c.env("TERM", "xterm-256color");
    c.env("COLORTERM", "truecolor");
    c.env("TERM_PROGRAM", "kitdeck");
    // devkit's kitdeck hook writes this session's skill / agent / waiting state to <dir>/<session>.json
    if let (Some(sid), Some(dir)) = (session.filter(|s| valid_session(s)), status_dir(&app)) {
        c.env("KITDECK_SESSION", sid);
        c.env("KITDECK_STATUS_DIR", dir);
    }
    if std::env::var("LANG").map_or(true, |l| l.is_empty()) {
        c.env("LANG", "en_US.UTF-8");
    }
    let child = pair.slave.spawn_command(c).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    if let Some(cmd) = cmd.filter(|c| !c.trim().is_empty()) {
        // Typed into the shell (so the profile's PATH applies); the shell exits with it, closing the tab.
        let _ = writer.write_all(format!("{cmd}; exit\r").as_bytes());
    }
    let id = ptys.next.fetch_add(1, Ordering::Relaxed) + 1;
    std::thread::spawn(move || {
        let mut chunk = [0u8; 8192];
        let mut pending = Vec::new();
        loop {
            match reader.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    pending.extend_from_slice(&chunk[..n]);
                    let text = take_utf8(&mut pending);
                    if !text.is_empty()
                        && on_event
                            .send(PtyEvent {
                                data: Some(text),
                                exit: None,
                            })
                            .is_err()
                    {
                        break;
                    }
                }
            }
        }
        let _ = on_event.send(PtyEvent {
            data: None,
            exit: Some(true),
        });
    });
    ptys.map.lock().map_err(|e| e.to_string())?.insert(
        id,
        Session {
            master: pair.master,
            writer,
            child,
        },
    );
    Ok(id)
}

#[tauri::command]
pub fn pty_write(id: u32, data: String, ptys: State<'_, Ptys>) -> Result<(), String> {
    let mut map = ptys.map.lock().map_err(|e| e.to_string())?;
    let s = map.get_mut(&id).ok_or("session closed")?;
    s.writer
        .write_all(data.as_bytes())
        .and_then(|_| s.writer.flush())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(id: u32, cols: u16, rows: u16, ptys: State<'_, Ptys>) -> Result<(), String> {
    let map = ptys.map.lock().map_err(|e| e.to_string())?;
    let s = map.get(&id).ok_or("session closed")?;
    s.master.resize(size(cols, rows)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_close(id: u32, ptys: State<'_, Ptys>) -> Result<(), String> {
    if let Some(mut s) = ptys.map.lock().map_err(|e| e.to_string())?.remove(&id) {
        let _ = s.child.kill();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::take_utf8;

    #[test]
    fn keeps_a_cut_multibyte_char_for_the_next_chunk() {
        let bytes = "가나".as_bytes();
        let mut buf = bytes[..4].to_vec(); // 가 (3 bytes) + first byte of 나
        assert_eq!(take_utf8(&mut buf), "가");
        assert_eq!(buf.len(), 1);
        buf.extend_from_slice(&bytes[4..]);
        assert_eq!(take_utf8(&mut buf), "나");
        assert!(buf.is_empty());
    }
}

fn valid_session(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 80
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        && !s.starts_with('.')
}

/// Where devkit's hook leaves session status files (the app's own data folder, never a repo).
pub fn status_dir(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("sessions"))
}

/// Status files from earlier runs belong to sessions that no longer exist.
pub fn clear_status(app: &AppHandle) {
    if let Some(d) = status_dir(app) {
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::create_dir_all(&d);
    }
}

/// Every session's status, keyed by the id kitdeck gave it.
#[tauri::command]
pub fn session_status(app: AppHandle) -> HashMap<String, serde_json::Value> {
    let mut out = HashMap::new();
    let Some(dir) = status_dir(&app) else {
        return out;
    };
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Some(id) = name.strip_suffix(".json") else {
            continue;
        };
        if !valid_session(id) {
            continue;
        }
        if let Some(v) = std::fs::read(e.path())
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
        {
            out.insert(id.to_string(), v);
        }
    }
    out
}

#[tauri::command]
pub fn session_forget(app: AppHandle, session: String) {
    if let (true, Some(d)) = (valid_session(&session), status_dir(&app)) {
        let _ = std::fs::remove_file(d.join(format!("{session}.json")));
    }
}
