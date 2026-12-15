mod scan;
mod ui;

use std::path::PathBuf;

const HELP: &str = "kitdeck - read-only deck for the current repo's devkit state

Usage: kitdeck [-C <path>] [--json]

  -C, --path <path>  repo to show (default: the current directory)
      --json         print one snapshot as JSON (schema kitdeck/1) and exit
  -h, --help         this help
  -V, --version      version

Keys: Tab/1-4 tabs · j/k move · J/K or PgDn/PgUp scroll · / filter · f stage filter · r refresh · q quit
UI language: Korean when KITDECK_LANG or LANG starts with ko, else English.
";

fn main() {
    let mut json = false;
    let mut path: Option<PathBuf> = None;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--json" => json = true,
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
    let start = match path {
        Some(p) => p,
        None => std::env::current_dir().unwrap_or_else(|e| {
            fail(&format!("cannot read the current directory: {e}"));
        }),
    };
    if !start.is_dir() {
        fail(&format!("not a directory: {}", start.display()));
    }
    let mut scanner = scan::Scanner::new(&start);
    let snap = scanner.scan(true);
    if json {
        println!(
            "{}",
            serde_json::to_string_pretty(&snap).expect("snapshot serializes")
        );
        return;
    }
    if let Err(e) = ui::run(scanner, snap) {
        fail(&e.to_string());
    }
}

fn fail(msg: &str) -> ! {
    eprintln!("kitdeck: {msg}\n\n{HELP}");
    std::process::exit(2);
}
