//! The two things a person does for every signature, outside the browser: confirm in an OS window that shows what
//! the host recomputed (origin, payee, amount, currency, the terms hash), then type the PIN into pinentry. Nothing the
//! page sends reaches a dialog except through those fields, each cleaned of control, bidi and zero-width characters
//! and cut to length; programs are started by absolute path with a fixed argument list and a small environment, never
//! through a shell.

use crate::config::{Confirm, DialogKind};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use zeroize::{Zeroize, Zeroizing};

/// Characters that could disguise text: C0/C1 controls (except our own newlines), bidi overrides and isolates,
/// zero-width characters, the BOM.
fn is_disguise(c: char) -> bool {
    let u = c as u32;
    u < 0x20 || (0x7f..=0x9f).contains(&u) || (0x200b..=0x200f).contains(&u) || (0x202a..=0x202e).contains(&u)
        || (0x2066..=0x2069).contains(&u) || u == 0xfeff || u == 0x061c
}

/// A field as a dialog may show it: disguising characters removed, at most `max` characters.
pub fn clean(s: &str, max: usize) -> String {
    let t: String = s.chars().filter(|c| !is_disguise(*c)).collect();
    if t.chars().count() > max {
        format!("{}…", t.chars().take(max).collect::<String>())
    } else {
        t
    }
}

/// The hash in groups of eight, as the approval page and the phone show it.
pub fn grouped(hex: &str) -> String {
    hex.as_bytes().chunks(8).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join(" ")
}

fn has_display() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty()) || std::env::var_os("DISPLAY").is_some_and(|v| !v.is_empty())
}

/// The environment a dialog gets: what a desktop dialog needs to find the session, nothing else.
fn dialog_command(program: &Path) -> Command {
    let mut c = Command::new(program);
    c.env_clear();
    for k in ["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "HOME", "LANG", "LC_ALL", "TERM"] {
        if let Some(v) = std::env::var_os(k) {
            c.env(k, v);
        }
    }
    c.env("PATH", "/usr/bin:/bin");
    c
}

#[derive(Debug, PartialEq, Eq)]
pub enum Answer {
    Yes,
    No,
}

fn tty_confirm(text: &str, word: &str) -> Result<Answer, String> {
    let mut tty = std::fs::OpenOptions::new().read(true).write(true).open("/dev/tty").map_err(|_| "no display and no terminal: nothing can be confirmed, so nothing is signed")?;
    writeln!(tty, "\n{text}\n\nType {word} and Enter to go ahead, anything else to refuse: ").map_err(|e| e.to_string())?;
    let mut line = String::new();
    BufReader::new(tty.try_clone().map_err(|e| e.to_string())?).read_line(&mut line).map_err(|e| e.to_string())?;
    Ok(if line.trim() == word { Answer::Yes } else { Answer::No })
}

/// Asks the person; Yes only on an explicit "Sign"/"Create". A dialog that fails or times out is a No.
pub fn confirm(cfg: &Confirm, title: &str, text: &str, ok_label: &str) -> Result<Answer, String> {
    let kind = match cfg.kind {
        DialogKind::Auto if !has_display() => DialogKind::Tty,
        DialogKind::Auto => {
            if cfg.program.file_name().is_some_and(|n| n == "kdialog") {
                DialogKind::Kdialog
            } else {
                DialogKind::Zenity
            }
        }
        k => k,
    };
    if kind == DialogKind::Tty {
        return tty_confirm(text, &ok_label.to_uppercase());
    }
    let mut c = dialog_command(&cfg.program);
    match kind {
        DialogKind::Kdialog => {
            c.args(["--title", title, "--yes-label", ok_label, "--no-label", "Refuse", "--warningyesno", text]);
        }
        _ => {
            c.args(["--question", "--no-markup", "--no-wrap", "--timeout=120", "--width=560", "--title", title, "--ok-label", ok_label, "--cancel-label", "Refuse", "--text", text]);
        }
    }
    let status = c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map_err(|e| format!("the confirmation window could not start ({e}): nothing is signed"))?;
    Ok(if status.code() == Some(0) { Answer::Yes } else { Answer::No })
}

/// Assuan percent-escaping for a parameter we send (%, CR, LF).
fn assuan_escape(s: &str) -> String {
    let mut o = String::new();
    for c in s.chars() {
        match c {
            '%' => o.push_str("%25"),
            '\r' => o.push_str("%0D"),
            '\n' => o.push_str("%0A"),
            c => o.push(c),
        }
    }
    o
}

fn assuan_unescape(s: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    let mut o = Zeroizing::new(Vec::with_capacity(s.len()));
    let mut i = 0;
    while i < s.len() {
        if s[i] == b'%' {
            let h = s.get(i + 1..i + 3).ok_or("bad escape from pinentry")?;
            let v = u8::from_str_radix(std::str::from_utf8(h).map_err(|_| "bad escape")?, 16).map_err(|_| "bad escape from pinentry")?;
            o.push(v);
            i += 3;
        } else {
            o.push(s[i]);
            i += 1;
        }
    }
    Ok(o)
}

/// One GETPIN through pinentry (GnuPG's Assuan protocol). None when the person cancels.
pub fn get_pin(program: &Path, title: &str, description: &str, prompt: &str) -> Result<Option<Zeroizing<String>>, String> {
    let mut c = dialog_command(program);
    if !has_display() {
        c.args(["--ttyname", "/dev/tty"]);
    }
    let mut child = c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| format!("pinentry could not start ({e})"))?;
    let mut stdin = child.stdin.take().ok_or("pinentry stdin")?;
    let mut out = BufReader::new(child.stdout.take().ok_or("pinentry stdout")?);
    let mut line: Vec<u8> = Vec::new();
    let read_line = |out: &mut BufReader<std::process::ChildStdout>, line: &mut Vec<u8>| -> Result<(), String> {
        line.zeroize();
        line.clear();
        let n = out.by_ref().take(4096).read_until(b'\n', line).map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("pinentry closed".into());
        }
        while line.last().is_some_and(|b| *b == b'\n' || *b == b'\r') {
            line.pop();
        }
        Ok(())
    };
    read_line(&mut out, &mut line)?;
    if !line.starts_with(b"OK") {
        return Err("pinentry did not greet".into());
    }
    let cmds = [
        format!("SETTITLE {}", assuan_escape(title)),
        format!("SETDESC {}", assuan_escape(description)),
        format!("SETPROMPT {}", assuan_escape(prompt)),
        "SETTIMEOUT 120".to_string(),
    ];
    for cmd in cmds {
        writeln!(stdin, "{cmd}").map_err(|e| e.to_string())?;
        read_line(&mut out, &mut line)?;
        if !line.starts_with(b"OK") {
            return Err("pinentry refused a command".into());
        }
    }
    writeln!(stdin, "GETPIN").map_err(|e| e.to_string())?;
    let mut pin: Option<Zeroizing<String>> = None;
    loop {
        read_line(&mut out, &mut line)?;
        if let Some(d) = line.strip_prefix(b"D ") {
            let raw = assuan_unescape(d)?;
            let s = std::str::from_utf8(&raw).map_err(|_| "the PIN is not UTF-8")?;
            pin = Some(Zeroizing::new(s.to_string()));
        } else if line.starts_with(b"OK") {
            break;
        } else if line.starts_with(b"ERR") {
            pin = None;
            break;
        } else if line.starts_with(b"S ") || line.starts_with(b"#") || line.starts_with(b"INQUIRE") {
            continue;
        } else {
            break;
        }
    }
    line.zeroize();
    let _ = writeln!(stdin, "BYE");
    drop(stdin);
    let _ = child.wait();
    Ok(pin.filter(|p| !p.is_empty()))
}
