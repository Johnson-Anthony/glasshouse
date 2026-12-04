//! The locale the user's formats follow, for the page's `Intl` formatters
//! (src/locale.ts): dates, numbers and the order names sort in. The
//! webview's own default is its display language, which is often English on
//! a system whose formats are another country's.
//! - Linux: the POSIX variables, read the way `setlocale` reads them.
//! - Windows: the regional format (`GetUserDefaultLocaleName`), not the
//!   display language.
//!
//! Each is a BCP 47 tag, or nothing when no locale is set; the page then
//! keeps ISO dates. See docs/decisions/2026-11-23-locale-and-names-formats.md.

use serde::Serialize;

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct SystemLocale {
    /// Dates and times.
    pub time: Option<String>,
    /// Numbers, so sizes and counts.
    pub numeric: Option<String>,
    /// The order names sort in.
    pub collate: Option<String>,
}

#[tauri::command]
pub fn system_locale() -> SystemLocale {
    read()
}

#[cfg(not(windows))]
fn read() -> SystemLocale {
    from_env(|name| std::env::var(name).ok())
}

#[cfg(windows)]
fn read() -> SystemLocale {
    use windows::Win32::Globalization::GetUserDefaultLocaleName;
    // LOCALE_NAME_MAX_LENGTH: 85 UTF-16 units, the ending null included.
    let mut buf = [0u16; 85];
    // SAFETY: the buffer is ours and the call is told its length.
    let len = unsafe { GetUserDefaultLocaleName(&mut buf) };
    // The length counts the ending null; 0 is a failure.
    let name = match usize::try_from(len) {
        Ok(n) if n > 1 => String::from_utf16_lossy(&buf[..n - 1]),
        _ => String::new(),
    };
    let tag = tag_from_windows(&name);
    SystemLocale {
        time: tag.clone(),
        numeric: tag.clone(),
        collate: tag,
    }
}

/// Each category's locale as `setlocale` picks it: `LC_ALL` if it's set and
/// not empty, else the category's own variable, else `LANG`. The first of
/// those decides; when it names no locale ("C", "POSIX") there is none.
#[cfg(any(not(windows), test))]
fn from_env(get: impl Fn(&str) -> Option<String>) -> SystemLocale {
    let category = |name: &str| -> Option<String> {
        ["LC_ALL", name, "LANG"]
            .into_iter()
            .filter_map(&get)
            .find(|v| !v.is_empty())
            .and_then(|v| bcp47_from_posix(&v))
    };
    SystemLocale {
        time: category("LC_TIME"),
        numeric: category("LC_NUMERIC"),
        collate: category("LC_COLLATE"),
    }
}

/// A POSIX locale name, `language[_TERRITORY][.codeset][@modifier]`, as a
/// BCP 47 tag: `de_DE.UTF-8@euro` is `de-DE`. `None` for "C", "POSIX" and
/// anything else that doesn't start with a language code.
/// - The codeset goes: the page's strings are Unicode whatever it says.
/// - A modifier that names a script becomes the script (`sr_RS@latin` is
///   `sr-Latn-RS`), `@valencia` the variant; any other (`@euro`) goes.
/// - A territory that isn't two letters or three digits goes.
#[cfg(any(not(windows), test))]
fn bcp47_from_posix(value: &str) -> Option<String> {
    // One locale name, not glibc's "LC_CTYPE=…;LC_TIME=…" list of them.
    let plain = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b'@');
    if !value.bytes().all(plain) {
        return None;
    }
    let (rest, modifier) = match value.split_once('@') {
        Some((rest, modifier)) => (rest, modifier.to_ascii_lowercase()),
        None => (value, String::new()),
    };
    let rest = rest.split('.').next().unwrap_or("");
    let (language, territory) = rest.split_once('_').unwrap_or((rest, ""));
    if !(2..=3).contains(&language.len()) || !language.bytes().all(|b| b.is_ascii_alphabetic()) {
        return None;
    }
    let mut tag = language.to_ascii_lowercase();
    let script = match modifier.as_str() {
        "latin" => Some("Latn"),
        "cyrillic" => Some("Cyrl"),
        "devanagari" => Some("Deva"),
        _ => None,
    };
    if let Some(script) = script {
        tag.push('-');
        tag.push_str(script);
    }
    let letters = territory.len() == 2 && territory.bytes().all(|b| b.is_ascii_alphabetic());
    let digits = territory.len() == 3 && territory.bytes().all(|b| b.is_ascii_digit());
    if letters || digits {
        tag.push('-');
        tag.push_str(&territory.to_ascii_uppercase());
    }
    if modifier == "valencia" {
        tag.push_str("-valencia");
    }
    Some(tag)
}

/// A Windows locale name as a BCP 47 tag. The name can end in a sort order
/// (`es-ES_tradnl`, `de-DE_phoneb`), which isn't part of a tag.
#[cfg(any(windows, test))]
fn tag_from_windows(name: &str) -> Option<String> {
    let tag = name.split('_').next().unwrap_or("");
    (!tag.is_empty()).then(|| tag.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env(vars: &[(&str, &str)]) -> SystemLocale {
        let map: HashMap<String, String> = vars
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        from_env(|name| map.get(name).cloned())
    }

    fn all(tag: Option<&str>) -> SystemLocale {
        let tag = tag.map(str::to_string);
        SystemLocale {
            time: tag.clone(),
            numeric: tag.clone(),
            collate: tag,
        }
    }

    #[test]
    fn posix_names_become_tags() {
        for (posix, tag) in [
            ("de_DE.UTF-8@euro", "de-DE"),
            ("en_US.UTF-8", "en-US"),
            ("en_US", "en-US"),
            ("fr", "fr"),
            ("zh_CN.GB18030", "zh-CN"),
            ("en_DK.utf8", "en-DK"),
            ("es_419.UTF-8", "es-419"),
            ("nds_DE", "nds-DE"),
            ("EN_us.UTF-8", "en-US"),
            ("sr_RS@latin", "sr-Latn-RS"),
            ("uz_UZ.UTF-8@cyrillic", "uz-Cyrl-UZ"),
            ("ks_IN@devanagari", "ks-Deva-IN"),
            ("ca_ES.UTF-8@valencia", "ca-ES-valencia"),
            ("aa_ER@saaho", "aa-ER"),
            // A territory that isn't one is dropped, not passed on.
            ("en_USA.UTF-8", "en"),
        ] {
            assert_eq!(bcp47_from_posix(posix).as_deref(), Some(tag), "{posix}");
        }
    }

    #[test]
    fn names_that_are_no_locale_give_none() {
        for posix in [
            "C",
            "POSIX",
            "C.UTF-8",
            "",
            "x",
            "english",
            "12_US",
            "LC_CTYPE=en_US.UTF-8;LC_TIME=de_DE.UTF-8",
        ] {
            assert_eq!(bcp47_from_posix(posix), None, "{posix:?}");
        }
    }

    #[test]
    fn lang_alone_sets_every_category() {
        assert_eq!(env(&[("LANG", "en_US.UTF-8")]), all(Some("en-US")));
    }

    #[test]
    fn a_category_variable_beats_lang() {
        let got = env(&[
            ("LANG", "en_US.UTF-8"),
            ("LC_TIME", "de_DE.UTF-8"),
            ("LC_NUMERIC", "fr_FR.UTF-8"),
        ]);
        assert_eq!(got.time.as_deref(), Some("de-DE"));
        assert_eq!(got.numeric.as_deref(), Some("fr-FR"));
        assert_eq!(got.collate.as_deref(), Some("en-US"));
    }

    #[test]
    fn lc_all_beats_everything() {
        let got = env(&[
            ("LC_ALL", "sv_SE.UTF-8"),
            ("LANG", "en_US.UTF-8"),
            ("LC_TIME", "de_DE.UTF-8"),
        ]);
        assert_eq!(got, all(Some("sv-SE")));
    }

    #[test]
    fn an_empty_variable_is_an_unset_one() {
        let got = env(&[("LC_ALL", ""), ("LC_TIME", ""), ("LANG", "nb_NO.UTF-8")]);
        assert_eq!(got, all(Some("nb-NO")));
    }

    #[test]
    fn no_locale_is_none() {
        assert_eq!(env(&[]), all(None));
        assert_eq!(env(&[("LANG", "C")]), all(None));
        assert_eq!(env(&[("LANG", "C.UTF-8")]), all(None));
        // The variable that decides is the first one set: LC_ALL=C is "no
        // locale" even with LANG set, and LC_TIME=C leaves the rest alone.
        assert_eq!(env(&[("LC_ALL", "C"), ("LANG", "de_DE.UTF-8")]), all(None));
        let got = env(&[("LC_TIME", "POSIX"), ("LANG", "de_DE.UTF-8")]);
        assert_eq!(got.time, None);
        assert_eq!(got.numeric.as_deref(), Some("de-DE"));
    }

    #[test]
    fn windows_names_lose_their_sort_order() {
        assert_eq!(tag_from_windows("de-DE").as_deref(), Some("de-DE"));
        assert_eq!(tag_from_windows("es-ES_tradnl").as_deref(), Some("es-ES"));
        assert_eq!(tag_from_windows("sr-Latn-RS").as_deref(), Some("sr-Latn-RS"));
        assert_eq!(tag_from_windows(""), None);
    }
}
