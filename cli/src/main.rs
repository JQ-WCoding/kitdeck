use std::path::PathBuf;

const HELP: &str = "kitdeck - print a repo's devkit state as JSON (schema kitdeck/1)

Usage: kitdeck [--json] [-C <path>]

  -C, --path <path>  repo to read (default: the current directory; a worktree resolves to its main checkout)
      --json         accepted for clarity; JSON is the only output
  -h, --help         this help
  -V, --version      version

The desktop app (kitdeck.app / kitdeck.exe) shows the same state with a project sidebar.
";

fn main() {
    let mut path: Option<PathBuf> = None;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--json" => {}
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
        None => std::env::current_dir()
            .unwrap_or_else(|e| fail(&format!("cannot read the current directory: {e}"))),
    };
    if !start.is_dir() {
        fail(&format!("not a directory: {}", start.display()));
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
