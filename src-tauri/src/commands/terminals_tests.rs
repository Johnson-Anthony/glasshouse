//! The arguments each terminal emulator gets, and which one is picked.

use super::*;

const CWD: &str = "/home/me/my project";

fn strings(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

fn row(id: &str) -> Picked {
    Picked::of(known(id).unwrap_or_else(|| panic!("{id} isn't in the table")))
}

/// A terminal's id, then its arguments for each case in `FORMS`.
type Form = (&'static str, &'static [&'static str], &'static [&'static str], &'static [&'static str]);

/// Every row's arguments for: a window in `CWD`; `ssh -p 22 host` with no
/// folder; both. One line per row, so a new or changed row needs its own.
const FORMS: &[Form] = &[
    (
        "xdg-terminal-exec",
        &[],
        &["ssh", "-p", "22", "host"],
        &["ssh", "-p", "22", "host"],
    ),
    (
        "x-terminal-emulator",
        &[],
        &["-e", "ssh", "-p", "22", "host"],
        &["-e", "ssh", "-p", "22", "host"],
    ),
    (
        "ptyxis",
        &["--new-window", "--working-directory=/home/me/my project"],
        &["--new-window", "--", "ssh", "-p", "22", "host"],
        &["--new-window", "--working-directory=/home/me/my project", "--", "ssh", "-p", "22", "host"],
    ),
    (
        "kgx",
        &["--working-directory=/home/me/my project"],
        &["-e", "ssh", "-p", "22", "host"],
        &["--working-directory=/home/me/my project", "-e", "ssh", "-p", "22", "host"],
    ),
    (
        "gnome-terminal",
        &["--working-directory=/home/me/my project"],
        &["--", "ssh", "-p", "22", "host"],
        &["--working-directory=/home/me/my project", "--", "ssh", "-p", "22", "host"],
    ),
    (
        "konsole",
        &["--workdir", CWD],
        &["-e", "ssh", "-p", "22", "host"],
        &["--workdir", CWD, "-e", "ssh", "-p", "22", "host"],
    ),
    (
        "xfce4-terminal",
        &["--working-directory=/home/me/my project"],
        &["-x", "ssh", "-p", "22", "host"],
        &["--working-directory=/home/me/my project", "-x", "ssh", "-p", "22", "host"],
    ),
    (
        "mate-terminal",
        &["--working-directory=/home/me/my project"],
        &["-x", "ssh", "-p", "22", "host"],
        &["--working-directory=/home/me/my project", "-x", "ssh", "-p", "22", "host"],
    ),
    (
        "qterminal",
        &["--workdir", CWD],
        &["-e", "ssh", "-p", "22", "host"],
        &["--workdir", CWD, "-e", "ssh", "-p", "22", "host"],
    ),
    (
        "lxterminal",
        &["--working-directory=/home/me/my project"],
        &["-e", "ssh", "-p", "22", "host"],
        &["--working-directory=/home/me/my project", "-e", "ssh", "-p", "22", "host"],
    ),
    (
        "cosmic-term",
        &[],
        &["-e", "ssh", "-p", "22", "host"],
        &["-e", "ssh", "-p", "22", "host"],
    ),
    (
        "io.elementary.terminal",
        &["--working-directory=/home/me/my project"],
        &["-x", "ssh", "-p", "22", "host"],
        &["--working-directory=/home/me/my project", "-x", "ssh", "-p", "22", "host"],
    ),
    (
        "deepin-terminal",
        &["-w", CWD],
        &["-e", "ssh", "-p", "22", "host"],
        &["-w", CWD, "-e", "ssh", "-p", "22", "host"],
    ),
    (
        "kitty",
        &["--directory", CWD],
        &["ssh", "-p", "22", "host"],
        &["--directory", CWD, "ssh", "-p", "22", "host"],
    ),
    (
        "alacritty",
        &["--working-directory", CWD],
        &["-e", "ssh", "-p", "22", "host"],
        &["--working-directory", CWD, "-e", "ssh", "-p", "22", "host"],
    ),
    (
        "foot",
        &["--working-directory", CWD],
        &["ssh", "-p", "22", "host"],
        &["--working-directory", CWD, "ssh", "-p", "22", "host"],
    ),
    (
        "wezterm",
        &["start", "--cwd", CWD],
        &["start", "--", "ssh", "-p", "22", "host"],
        &["start", "--cwd", CWD, "--", "ssh", "-p", "22", "host"],
    ),
    (
        "ghostty",
        &["--working-directory=/home/me/my project"],
        &["-e", "ssh", "-p", "22", "host"],
        &["--working-directory=/home/me/my project", "-e", "ssh", "-p", "22", "host"],
    ),
    (
        "tilix",
        &["--working-directory=/home/me/my project"],
        &["-e", "ssh", "-p", "22", "host"],
        &["--working-directory=/home/me/my project", "-e", "ssh", "-p", "22", "host"],
    ),
    (
        "terminator",
        &["--working-directory=/home/me/my project"],
        &["-x", "ssh", "-p", "22", "host"],
        &["--working-directory=/home/me/my project", "-x", "ssh", "-p", "22", "host"],
    ),
    (
        "urxvt",
        &["-cd", CWD],
        &["-e", "ssh", "-p", "22", "host"],
        &["-cd", CWD, "-e", "ssh", "-p", "22", "host"],
    ),
    ("st", &[], &["-e", "ssh", "-p", "22", "host"], &["-e", "ssh", "-p", "22", "host"]),
    ("xterm", &[], &["-e", "ssh", "-p", "22", "host"], &["-e", "ssh", "-p", "22", "host"]),
];

#[test]
fn every_terminal_has_its_own_argument_form() {
    let ssh_args = strings(&["-p", "22", "host"]);
    let run = Some(("ssh", ssh_args.as_slice()));
    for (id, folder, command, both) in FORMS {
        let t = row(id);
        assert_eq!(t.args(CWD, None), strings(folder), "{id}: a window in a folder");
        assert_eq!(t.args("", run), strings(command), "{id}: a command");
        assert_eq!(t.args(CWD, run), strings(both), "{id}: a command in a folder");
    }
    // No folder and no command: only what always comes first.
    assert_eq!(row("kitty").args("", None), Vec::<String>::new());
    assert_eq!(row("wezterm").args("", None), ["start"]);
    assert_eq!(row("ptyxis").args("", None), ["--new-window"]);
}

#[test]
fn every_row_of_the_table_is_tested_and_named_once() {
    let tested: Vec<&str> = FORMS.iter().map(|f| f.0).collect();
    for t in TERMINALS {
        assert!(tested.contains(&t.id), "{} has no line in FORMS", t.id);
        assert_eq!(TERMINALS.iter().filter(|o| o.id == t.id).count(), 1, "{} is in the table twice", t.id);
        assert!(!t.label.is_empty() && !t.id.contains('/'), "{}", t.id);
    }
    assert_eq!(tested.len(), TERMINALS.len() + 2, "FORMS has a line for a terminal that isn't in the table");
}

#[test]
fn a_terminal_not_in_the_table_takes_the_folder_from_the_process() {
    // `sh` stands in for a terminal that isn't in the table: it gets no
    // folder argument, only the process's folder (`command` sets it).
    let var = Session { terminal_var: Some("sh"), desktops: &[], installed: &|p| p == "sh" };
    let picked = pick("", &var).unwrap();
    assert_eq!(picked.args(CWD, None), Vec::<String>::new());
    assert_eq!(picked.label(), "sh");
}

fn session<'a>(terminal_var: Option<&'a str>, desktops: &'a [String], installed: &'a dyn Fn(&str) -> bool) -> Session<'a> {
    Session { terminal_var, desktops, installed }
}

#[test]
fn automatic_takes_them_in_order() {
    let gnome = strings(&["ubuntu", "gnome"]);
    let all = |_: &str| true;
    // 1. xdg-terminal-exec, whatever else is there.
    assert_eq!(pick("", &session(Some("kitty"), &gnome, &all)).unwrap().program, "xdg-terminal-exec");
    // 2. $TERMINAL.
    let no_xte = |p: &str| p != "xdg-terminal-exec";
    assert_eq!(pick("", &session(Some("alacritty"), &gnome, &no_xte)).unwrap().program, "alacritty");
    // 3. The desktop's own, the first of its rows that's installed.
    assert_eq!(pick("", &session(None, &gnome, &no_xte)).unwrap().program, "ptyxis");
    let old_gnome = |p: &str| ["gnome-terminal", "kitty", "x-terminal-emulator", "konsole"].contains(&p);
    assert_eq!(pick("", &session(None, &gnome, &old_gnome)).unwrap().program, "gnome-terminal");
    let kde = strings(&["kde"]);
    assert_eq!(pick("", &session(None, &kde, &old_gnome)).unwrap().program, "konsole");
    // A blank $TERMINAL is no $TERMINAL.
    assert_eq!(pick("", &session(Some("  "), &kde, &old_gnome)).unwrap().program, "konsole");
    // 4. x-terminal-emulator, on a desktop with no terminal of its own here.
    let sway = strings(&["sway"]);
    assert_eq!(pick("", &session(None, &sway, &old_gnome)).unwrap().program, "x-terminal-emulator");
    // 5. The rest, in the table's order.
    let some = |p: &str| ["xterm", "foot", "kitty"].contains(&p);
    assert_eq!(pick("", &session(None, &sway, &some)).unwrap().program, "kitty");
    let none = |_: &str| false;
    let err = pick("", &session(None, &sway, &none)).unwrap_err();
    assert!(err.contains("No terminal emulator was found"), "{err}");
}

#[test]
fn the_preferences_choice_comes_first_and_must_be_installed() {
    let gnome = strings(&["gnome"]);
    let all = |_: &str| true;
    assert_eq!(pick("foot", &session(Some("kitty"), &gnome, &all)).unwrap().program, "foot");
    let no_foot = |p: &str| p != "foot";
    let err = pick("foot", &session(Some("kitty"), &gnome, &no_foot)).unwrap_err();
    assert!(err.contains("foot") && err.contains("isn't installed any more"), "{err}");
    let err = pick("rm", &session(None, &gnome, &all)).unwrap_err();
    assert!(err.contains("isn't a terminal glasshouse knows"), "{err}");
}

#[test]
fn terminal_var_is_split_into_words() {
    let no_xte = |p: &str| p != "xdg-terminal-exec";
    let of = |var: &'static str| pick("", &session(Some(var), &[], &no_xte)).unwrap();
    let ssh_args = strings(&["host"]);
    let run = Some(("ssh", ssh_args.as_slice()));

    // Its arguments go before the folder and the command.
    let kitty = of("kitty --single-instance -o 'font_size=12'");
    assert_eq!(kitty.program, "kitty");
    assert_eq!(kitty.args(CWD, run), ["--single-instance", "-o", "font_size=12", "--directory", CWD, "ssh", "host"]);
    // A path is matched by its file name.
    let by_path = of("/opt/kitty/bin/kitty");
    assert_eq!((by_path.program.as_str(), by_path.args(CWD, None)), ("/opt/kitty/bin/kitty", strings(&["--directory", CWD])));
    assert_eq!(by_path.label(), "kitty");
    // What the row adds anyway isn't said twice.
    assert_eq!(of("wezterm start").args(CWD, run), ["start", "--cwd", CWD, "--", "ssh", "host"]);
    assert_eq!(of("xterm -e").args("", run), ["-e", "ssh", "host"]);
    assert_eq!(of("xterm -e").args("", None), Vec::<String>::new());
    // One that isn't in the table: its folder is the process's, a command
    // goes after -e.
    let own = of("\"my term\" --flag");
    assert_eq!(own.program, "my term");
    assert_eq!(own.args(CWD, run), ["--flag", "-e", "ssh", "host"]);
    assert_eq!(own.label(), "my term");
}

#[test]
fn a_terminal_var_that_cannot_run_says_so() {
    let gnome = strings(&["gnome"]);
    // gnome-terminal is there, but the user asked for something else.
    let has = |p: &str| p == "gnome-terminal";
    let err = pick("", &session(Some("footclient --server"), &gnome, &has)).unwrap_err();
    assert!(err.contains("$TERMINAL is “footclient --server”"), "{err}");
    assert!(err.contains("footclient isn't a program on PATH"), "{err}");
    assert!(err.contains("Preferences"), "{err}");
    let err = pick("", &session(Some("kitty 'unclosed"), &gnome, &has)).unwrap_err();
    assert!(err.contains("has a quote that never closes"), "{err}");
    // The choice in Preferences gets around it.
    assert_eq!(pick("gnome-terminal", &session(Some("footclient"), &gnome, &has)).unwrap().program, "gnome-terminal");
}

#[test]
fn words_split_as_a_shell_would() {
    assert_eq!(split_words("a  b\tc").unwrap(), ["a", "b", "c"]);
    assert_eq!(split_words("'a b' \"c d\" e\\ f").unwrap(), ["a b", "c d", "e f"]);
    assert_eq!(split_words("a\"b c\"d ''").unwrap(), ["ab cd", ""]);
    assert_eq!(split_words("'it''s' \"q\\\"q\"").unwrap(), ["its", "q\"q"]);
    assert!(split_words("   ").is_err());
    assert!(split_words("a \\").is_err());
    assert!(split_words("'' x").is_err(), "an empty program");
}
