#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! kitdeck desktop app. kitdeck itself never writes to repos: it reads files and runs read-only git
//! through kitdeck-core, and writes only its own project list in the app config folder. The terminal
//! dock (pty.rs) runs the user's shell, so what happens there is up to the user.

mod pty;

use kitdeck_core::{Scanner, Snapshot};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

const GIT_EVERY: Duration = Duration::from_secs(15);

#[derive(Default)]
struct Deck {
    /// One scanner per project path (keeps the per-task cache) and when git was last read.
    scanners: Mutex<HashMap<String, (Scanner, Option<Instant>)>>,
}

#[derive(Serialize, Deserialize, Clone)]
struct Project {
    path: String,
}

#[tauri::command]
async fn scan(path: String, git: bool, deck: State<'_, Deck>) -> Result<Snapshot, String> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err(format!("not a folder: {path}"));
    }
    let mut map = deck.scanners.lock().map_err(|e| e.to_string())?;
    let entry = map.entry(path).or_insert_with(|| (Scanner::new(&p), None));
    let with_git = git || entry.1.is_none_or(|t| t.elapsed() >= GIT_EVERY);
    if with_git {
        entry.1 = Some(Instant::now());
    }
    Ok(entry.0.scan(with_git))
}

/// A file under one of the projects: whole text (capped) or, for logs, the last lines.
#[tauri::command]
async fn read_text(root: String, path: String, tail: Option<usize>) -> Result<String, String> {
    let (r, p) = (Path::new(&root), Path::new(&path));
    if !kitdeck_core::within(r, p) {
        return Err("outside the project".into());
    }
    Ok(match tail {
        Some(n) => kitdeck_core::tail(p, n),
        None => kitdeck_core::read_text(p),
    })
}

#[tauri::command]
async fn devkit_plugin() -> Option<kitdeck_core::Plugin> {
    kitdeck_core::devkit_plugin()
}

/// Reads one devkit skill's SKILL.md by name (names come from devkit_plugin; nothing else is reachable).
#[tauri::command]
async fn read_skill(name: String) -> Result<String, String> {
    let p = kitdeck_core::devkit_plugin().ok_or("devkit plugin not installed")?;
    let s = p
        .skills
        .iter()
        .find(|s| s.name == name)
        .ok_or("no such skill")?;
    Ok(kitdeck_core::read_text(Path::new(&s.path)))
}

/// Moves finished tasks out of .devkit/work (see kitdeck_core::archive_task). Returns how many moved.
#[tauri::command]
async fn archive_tasks(root: String, ids: Vec<String>) -> Result<usize, String> {
    let r = Path::new(&root);
    let mut n = 0;
    for id in &ids {
        kitdeck_core::archive_task(r, id)?;
        n += 1;
    }
    Ok(n)
}

fn projects_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("projects.json"))
}

#[tauri::command]
fn load_projects(app: AppHandle) -> Vec<Project> {
    projects_file(&app)
        .ok()
        .and_then(|f| fs::read(f).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

#[tauri::command]
fn save_projects(app: AppHandle, projects: Vec<Project>) -> Result<(), String> {
    let f = projects_file(&app)?;
    if let Some(d) = f.parent() {
        fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    fs::write(
        &f,
        serde_json::to_vec_pretty(&projects).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}

/// Folder picker; resolves a worktree or subfolder to its main checkout so one repo is one entry.
#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    let picked = app.dialog().file().blocking_pick_folder()?;
    let p = picked.into_path().ok()?;
    Some(project_root(&p))
}

#[tauri::command]
fn resolve_root(path: String) -> String {
    project_root(Path::new(&path))
}

fn project_root(p: &Path) -> String {
    Scanner::new(p).root().to_string_lossy().into_owned()
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Deck::default())
        .manage(pty::Ptys::default())
        .invoke_handler(tauri::generate_handler![
            scan,
            read_text,
            load_projects,
            save_projects,
            pick_folder,
            resolve_root,
            pty::pty_open,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_close,
            pty::session_status,
            pty::session_forget,
            devkit_plugin,
            read_skill,
            archive_tasks
        ])
        .setup(|app| {
            pty::clear_status(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("kitdeck failed to start");
    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            // No orphaned shells or claude sessions after the window closes.
            handle.state::<pty::Ptys>().kill_all();
        }
    });
}
