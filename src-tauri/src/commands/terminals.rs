//! The terminal emulator "Open in Terminal" starts on Linux, and how: there
//! is no one way to hand a terminal a folder or a command, so each one's
//! is a row of `TERMINALS`. See
//! docs/decisions/2026-12-04-linux-launch-env-terminals.md.

use std::process::Command;

/// How a terminal takes the folder to start in. Every terminal is also
/// started in that folder, which is all a one-window-per-process terminal
/// needs; one that hands its window to a running instance needs telling.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Folder {
    /// The process's folder only.
    Inherit,
    /// `<flag> DIR`
    Flag(&'static str),
    /// `<flag>=DIR`
    FlagEq(&'static str),
}

/// How a terminal takes a program to run instead of the shell.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Run {
    /// `PROGRAM ARGS…` after its own options.
    Bare,
    /// `<flag> PROGRAM ARGS…`: `--`, `-e` or `-x`.
    After(&'static str),
}

/// One terminal emulator.
#[derive(Debug, PartialEq)]
pub(crate) struct Terminal {
    /// The program's name on `PATH`, which is also its id in Preferences.
    pub id: &'static str,
    pub label: &'static str,
    /// Arguments that come first, whatever else is asked.
    lead: &'static [&'static str],
    folder: Folder,
    run: Run,
    /// The desktops (`XDG_CURRENT_DESKTOP` names, lowercased) it's the
    /// terminal of.
    desktops: &'static [&'static str],
}

const fn term(
    id: &'static str,
    label: &'static str,
    lead: &'static [&'static str],
    folder: Folder,
    run: Run,
    desktops: &'static [&'static str],
) -> Terminal {
    Terminal { id, label, lead, folder, run, desktops }
}

/// xdg-terminal-exec starts the terminal the user or the desktop set as
/// the default (Ubuntu 25.04+, Fedora, Arch; GLib uses it for
/// `Terminal=true` entries): the command follows it bare, and the terminal
/// it starts takes the folder from the process.
const XDG_TERMINAL_EXEC: Terminal =
    term("xdg-terminal-exec", "the system's default terminal", &[], Folder::Inherit, Run::Bare, &[]);

/// Debian's alternative: whichever terminal it points at, policy says it
/// takes `-e PROGRAM ARGS…`.
const X_TERMINAL_EMULATOR: Terminal =
    term("x-terminal-emulator", "the system's default terminal", &[], Folder::Inherit, Run::After("-e"), &[]);

/// A terminal that isn't in the table (a `$TERMINAL` of the user's own):
/// `-e` is the nearest thing to a convention.
const UNKNOWN: Terminal = term("", "", &[], Folder::Inherit, Run::After("-e"), &[]);

/// The terminals glasshouse knows how to start. Within a desktop, and
/// among the rest, the first one installed wins.
pub(crate) const TERMINALS: &[Terminal] = &[
    term("ptyxis", "Ptyxis", &["--new-window"], Folder::FlagEq("--working-directory"), Run::After("--"), &["gnome"]),
    term("kgx", "GNOME Console", &[], Folder::FlagEq("--working-directory"), Run::After("-e"), &["gnome"]),
    term(
        "gnome-terminal",
        "GNOME Terminal",
        &[],
        Folder::FlagEq("--working-directory"),
        Run::After("--"),
        &["gnome", "unity", "x-cinnamon", "budgie"],
    ),
    term("konsole", "Konsole", &[], Folder::Flag("--workdir"), Run::After("-e"), &["kde"]),
    term("xfce4-terminal", "Xfce Terminal", &[], Folder::FlagEq("--working-directory"), Run::After("-x"), &["xfce"]),
    term("mate-terminal", "MATE Terminal", &[], Folder::FlagEq("--working-directory"), Run::After("-x"), &["mate"]),
    term("qterminal", "QTerminal", &[], Folder::Flag("--workdir"), Run::After("-e"), &["lxqt"]),
    term("lxterminal", "LXTerminal", &[], Folder::FlagEq("--working-directory"), Run::After("-e"), &["lxde"]),
    term("cosmic-term", "COSMIC Terminal", &[], Folder::Inherit, Run::After("-e"), &["cosmic"]),
    term(
        "io.elementary.terminal",
        "elementary Terminal",
        &[],
        Folder::FlagEq("--working-directory"),
        Run::After("-x"),
        &["pantheon"],
    ),
    term("deepin-terminal", "Deepin Terminal", &[], Folder::Flag("-w"), Run::After("-e"), &["deepin", "dde"]),
    term("kitty", "kitty", &[], Folder::Flag("--directory"), Run::Bare, &[]),
    term("alacritty", "Alacritty", &[], Folder::Flag("--working-directory"), Run::After("-e"), &[]),
    term("foot", "foot", &[], Folder::Flag("--working-directory"), Run::Bare, &[]),
    term("wezterm", "WezTerm", &["start"], Folder::Flag("--cwd"), Run::After("--"), &[]),
    term("ghostty", "Ghostty", &[], Folder::FlagEq("--working-directory"), Run::After("-e"), &[]),
    term("tilix", "Tilix", &[], Folder::FlagEq("--working-directory"), Run::After("-e"), &[]),
    term("terminator", "Terminator", &[], Folder::FlagEq("--working-directory"), Run::After("-x"), &[]),
    term("urxvt", "rxvt-unicode", &[], Folder::Flag("-cd"), Run::After("-e"), &[]),
    term("st", "st", &[], Folder::Inherit, Run::After("-e"), &[]),
    term("xterm", "xterm", &[], Folder::Inherit, Run::After("-e"), &[]),
];

/// The table's row for a program, by its file name.
fn known(program: &str) -> Option<&'static Terminal> {
    let name = std::path::Path::new(program).file_name()?.to_str()?;
    [&XDG_TERMINAL_EXEC, &X_TERMINAL_EMULATOR].into_iter().chain(TERMINALS).find(|t| t.id == name)
}

/// A terminal to start: the program, the words `$TERMINAL` had after it,
/// and how it takes its arguments.
#[derive(Debug, PartialEq)]
pub(crate) struct Picked {
    pub program: String,
    extra: Vec<String>,
    how: &'static Terminal,
}

impl Picked {
    fn of(t: &'static Terminal) -> Self {
        Picked { program: t.id.to_string(), extra: Vec::new(), how: t }
    }

    /// What to call it in Preferences.
    pub fn label(&self) -> String {
        match self.how.label {
            "" => self.program.clone(),
            label => label.to_string(),
        }
    }

    /// The arguments that open it in `cwd` ("" for none), running `run`
    /// (a program and its arguments) instead of the shell.
    pub fn args(&self, cwd: &str, run: Option<(&str, &[String])>) -> Vec<String> {
        let mut args: Vec<String> = Vec::new();
        // `$TERMINAL`'s own words, without the ones this adds anyway
        // (`wezterm start`, `xterm -e`).
        let mut extra = self.extra.as_slice();
        if !self.how.lead.is_empty() && extra.len() >= self.how.lead.len() && extra.iter().zip(self.how.lead).all(|(a, b)| a == b)
        {
            extra = &extra[self.how.lead.len()..];
        }
        if let (Run::After(flag), Some(last)) = (self.how.run, extra.last()) {
            if last == flag {
                extra = &extra[..extra.len() - 1];
            }
        }
        args.extend(self.how.lead.iter().map(|s| s.to_string()));
        args.extend(extra.iter().cloned());
        if !cwd.is_empty() {
            match self.how.folder {
                Folder::Inherit => {}
                Folder::Flag(flag) => args.extend([flag.to_string(), cwd.to_string()]),
                Folder::FlagEq(flag) => args.push(format!("{flag}={cwd}")),
            }
        }
        if let Some((program, its_args)) = run {
            if let Run::After(flag) = self.how.run {
                args.push(flag.to_string());
            }
            args.push(program.to_string());
            args.extend(its_args.iter().cloned());
        }
        args
    }
}

/// What picking a terminal looks at.
pub(crate) struct Session<'a> {
    /// `$TERMINAL`.
    pub terminal_var: Option<&'a str>,
    /// `XDG_CURRENT_DESKTOP`, lowercased, in order.
    pub desktops: &'a [String],
    /// Whether a program is on `PATH` (or, with a `/`, is an executable).
    pub installed: &'a dyn Fn(&str) -> bool,
}

/// The terminal to start. `choice` is the id picked in Preferences, or ""
/// for automatic, which takes the first of:
/// 1. xdg-terminal-exec, which knows the default the user or desktop set;
/// 2. `$TERMINAL`, which may carry arguments (`kitty --single-instance`).
///    One that names no program on `PATH` is an error, not skipped: the
///    user set it and would otherwise get some other terminal with no word
///    why;
/// 3. the terminal of the desktop in `XDG_CURRENT_DESKTOP`;
/// 4. x-terminal-emulator (Debian's alternative);
/// 5. the rest of the table, in its order.
pub(crate) fn pick(choice: &str, session: &Session) -> Result<Picked, String> {
    let has = session.installed;
    if !choice.is_empty() {
        let t = known(choice).ok_or_else(|| format!("“{choice}” isn't a terminal glasshouse knows. Pick another in Preferences → terminal."))?;
        if !has(t.id) {
            return Err(format!("{} ({}) isn't installed any more. Pick another terminal in Preferences → terminal.", t.label, t.id));
        }
        return Ok(Picked::of(t));
    }
    if has(XDG_TERMINAL_EXEC.id) {
        return Ok(Picked::of(&XDG_TERMINAL_EXEC));
    }
    if let Some(var) = session.terminal_var.filter(|v| !v.trim().is_empty()) {
        let fix = "Fix $TERMINAL, or pick a terminal in Preferences → terminal.";
        let mut words = split_words(var).map_err(|e| format!("$TERMINAL is “{var}”, which {e}. {fix}"))?;
        let program = words.remove(0);
        if !has(&program) {
            return Err(format!("$TERMINAL is “{var}”, but {program} isn't a program on PATH. {fix}"));
        }
        let how = known(&program).unwrap_or(&UNKNOWN);
        return Ok(Picked { program, extra: words, how });
    }
    let of_desktop = session.desktops.iter().flat_map(|d| TERMINALS.iter().filter(move |t| t.desktops.contains(&d.as_str())));
    of_desktop
        .chain([&X_TERMINAL_EMULATOR])
        .chain(TERMINALS)
        .find(|t| has(t.id))
        .map(Picked::of)
        .ok_or_else(|| "No terminal emulator was found. Install one, or set $TERMINAL to the one you use.".to_string())
}

/// `$TERMINAL` as words, the way a shell would split it: spaces separate,
/// quotes and backslashes keep. At least one word, or an error that
/// finishes "which …".
fn split_words(text: &str) -> Result<Vec<String>, &'static str> {
    let mut words = Vec::new();
    let mut word = String::new();
    let mut in_word = false;
    let mut quote: Option<char> = None;
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some('"'), '\\') | (None, '\\') => match chars.next() {
                Some(next) => {
                    word.push(next);
                    in_word = true;
                }
                None => return Err("ends with a backslash"),
            },
            (Some(_), c) => word.push(c),
            (None, '"' | '\'') => {
                quote = Some(c);
                in_word = true;
            }
            (None, c) if c.is_whitespace() => {
                if in_word {
                    words.push(std::mem::take(&mut word));
                    in_word = false;
                }
            }
            (None, c) => {
                word.push(c);
                in_word = true;
            }
        }
    }
    if quote.is_some() {
        return Err("has a quote that never closes");
    }
    if in_word {
        words.push(word);
    }
    if words.is_empty() || words[0].is_empty() {
        return Err("names no program");
    }
    Ok(words)
}

/// Whether `program` can be started: a name on `PATH`, or a path to an
/// executable file.
fn installed(program: &str) -> bool {
    which::which(program).is_ok()
}

fn desktops() -> Vec<String> {
    std::env::var("XDG_CURRENT_DESKTOP")
        .unwrap_or_default()
        .split(':')
        .filter(|d| !d.is_empty())
        .map(str::to_ascii_lowercase)
        .collect()
}

fn pick_here(choice: &str) -> Result<Picked, String> {
    let var = std::env::var("TERMINAL").ok();
    pick(choice, &Session { terminal_var: var.as_deref(), desktops: &desktops(), installed: &installed })
}

/// The command that opens a terminal window in `cwd`, running `run` if
/// given. `choice` as in `pick`.
pub(crate) fn command(choice: &str, cwd: &str, run: Option<(&str, &[String])>) -> Result<Command, String> {
    let picked = pick_here(choice)?;
    let mut cmd = crate::child_env::app_command(&picked.program, false);
    cmd.args(picked.args(cwd, run));
    if !cwd.is_empty() {
        cmd.current_dir(cwd);
    }
    Ok(cmd)
}

/// What Preferences → terminal offers: the table's terminals that are
/// installed, and what automatic starts now.
pub(crate) fn list() -> super::launch::ExternalTerminals {
    use super::launch::ExternalTerminals;
    let installed = TERMINALS.iter().filter(|t| installed(t.id)).map(|t| (t.id.to_string(), t.label.to_string())).collect();
    match pick_here("") {
        Ok(p) => ExternalTerminals { installed, automatic: Some(p.label()), problem: None },
        Err(e) => ExternalTerminals { installed, automatic: None, problem: Some(e) },
    }
}

#[cfg(test)]
#[path = "terminals_tests.rs"]
mod tests;
