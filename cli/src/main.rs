use std::path::PathBuf;

mod db;
mod limits;

const HELP: &str = "kitdeck - print a repo's devkit state as JSON (schema kitdeck/1)

Usage: kitdeck [--json] [-C <path>]
       kitdeck --plugin
       kitdeck --limits
       kitdeck --statusline
       kitdeck db <setup|add|list|test|rm|run> ...  (kitdeck db --help)
       kitdeck -C <repo> --archive <task id>...
       kitdeck -C <repo> --purge-archive

  -C, --path <path>  repo to read (default: the current directory; a worktree resolves to its main checkout)
      --json         accepted for clarity; JSON is the only output
      --plugin       the installed devkit plugin (version, skills) as JSON, or null
      --limits       plan limits as JSON: Claude Code's (cached by --statusline) and Codex's (asked from codex app-server)
      --statusline   a Claude Code statusLine command: caches its rate_limits for --limits and prints the model and 5H/7D use
  db                 DB connections (Oracle, PostgreSQL) as MCP servers for Claude Code and Codex
      --archive <id> move .devkit/work/<id> to .devkit/archive/<id> (repeatable); prints how many moved
      --purge-archive  delete .devkit/archive (the archived task folders); prints how many were there
  -h, --help         this help
  -V, --version      version

kitdeck's Herdr mods (herdr/ in its repo) show the same state beside the terminal.
";

fn main() {
    let mut path: Option<PathBuf> = None;
    let mut plugin = false;
    let mut archive: Vec<String> = Vec::new();
    let mut purge = false;
    if std::env::args().nth(1).as_deref() == Some("db") {
        db::main(std::env::args().skip(2).collect());
        return;
    }
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--json" => {}
            "--plugin" => plugin = true,
            "--limits" => {
                limits::print_limits();
                return;
            }
            "--statusline" => {
                limits::statusline();
                return;
            }
            "--purge-archive" => purge = true,
            "--archive" => match args.next() {
                Some(id) => archive.push(id),
                None => fail("--archive needs a task id"),
            },
            "-C" | "--path" => match args.next() {
                Some(p) => path = Some(PathBuf::from(p)),
                None => fail("-C needs a path"),
            },
            "-h" | "--help" => {
                print!("{HELP}");
                return;
            }
            "-V" | "--version" => {
                println!("kitdeck {}", env!("CARGO_PKG_VERSION"));
                return;
            }
            other => fail(&format!("unknown argument {other}")),
        }
    }
    if plugin {
        println!(
            "{}",
            serde_json::to_string_pretty(&kitdeck_core::devkit_plugin())
                .expect("plugin serializes")
        );
        return;
    }
    let start = match path {
        Some(p) => p,
        None => std::env::current_dir()
            .unwrap_or_else(|e| fail(&format!("cannot read the current directory: {e}"))),
    };
    if !start.is_dir() {
        fail(&format!("not a directory: {}", start.display()));
    }
    if purge {
        let root = kitdeck_core::Scanner::new(&start).scan(false).repo.root;
        match kitdeck_core::purge_archive(std::path::Path::new(&root)) {
            Ok(n) => println!("{n}"),
            Err(e) => fail(&e),
        }
        return;
    }
    if !archive.is_empty() {
        let root = kitdeck_core::Scanner::new(&start).scan(false).repo.root;
        for id in &archive {
            if let Err(e) = kitdeck_core::archive_task(std::path::Path::new(&root), id) {
                eprintln!("kitdeck: {e}");
                std::process::exit(1);
            }
        }
        println!("{}", archive.len());
        return;
    }
    let snap = kitdeck_core::Scanner::new(&start).scan(true);
    println!(
        "{}",
        serde_json::to_string_pretty(&snap).expect("snapshot serializes")
    );
}

fn fail(msg: &str) -> ! {
    eprintln!("kitdeck: {msg}\n\n{HELP}");
    std::process::exit(2);
}
