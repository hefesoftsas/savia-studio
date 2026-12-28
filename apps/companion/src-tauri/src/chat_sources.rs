//! On-demand discovery of user-installed instructions. Only fixed layouts are searched.
use serde::Serialize;
#[cfg(windows)]
use std::fs;
use std::{
    collections::hash_map::DefaultHasher,
    env,
    fs::{File, Metadata},
    hash::{Hash, Hasher},
    io::Read,
    path::{Component, Path, PathBuf},
    time::UNIX_EPOCH,
};

const MAX_FILE: u64 = 128 * 1024;
const MAX_ENTRIES: usize = 2048;
const MAX_RESULTS: usize = 512;
const MAX_GROUP_DEPTH: usize = 4;

#[derive(Clone, Copy, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
enum Source {
    Codex,
    Opencode,
    Shared,
}

#[derive(Clone, Copy, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Skill,
    Agent,
}

#[derive(Serialize)]
pub struct LocalEntry {
    id: String,
    name: String,
    source: Source,
    kind: Kind,
    bytes: u64,
    resources: bool,
}

#[derive(Serialize)]
pub struct LocalSources {
    entries: Vec<LocalEntry>,
    skipped: usize,
}

struct Layout {
    root: PathBuf,
    directory: PathBuf,
    source: Source,
    kind: Kind,
    extension: &'static str,
}

struct Candidate {
    entry: LocalEntry,
    root: PathBuf,
    relative: PathBuf,
    stamp: Stamp,
}

#[derive(PartialEq, Eq, Hash)]
struct Stamp {
    len: u64,
    modified: Option<(u64, u32)>,
    identity: (u64, u64, i64, i64),
}

fn stamp(meta: &Metadata) -> Stamp {
    #[cfg(unix)]
    let identity = {
        use std::os::unix::fs::MetadataExt;
        (meta.dev(), meta.ino(), meta.ctime(), meta.ctime_nsec())
    };
    #[cfg(not(unix))]
    let identity = (0, 0, 0, 0);
    Stamp {
        len: meta.len(),
        modified: meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| (d.as_secs(), d.subsec_nanos())),
        identity,
    }
}

fn layouts(
    home: &Path,
    codex: Option<PathBuf>,
    config: Option<PathBuf>,
    opencode: Option<PathBuf>,
) -> Vec<Layout> {
    let mut out = Vec::new();
    let mut add = |root: &Path, directory: &str, source, kind, extension: &'static str| {
        if root.is_absolute() {
            out.push(Layout {
                root: root.to_owned(),
                directory: directory.into(),
                source,
                kind,
                extension,
            });
        }
    };
    let codex = codex.unwrap_or_else(|| home.join(".codex"));
    for dir in ["skills", "skill"] {
        add(&codex, dir, Source::Codex, Kind::Skill, "");
        add(&home.join(".agents"), dir, Source::Shared, Kind::Skill, "");
    }
    for dir in ["agents", "agent"] {
        add(&codex, dir, Source::Codex, Kind::Agent, "toml");
    }
    let config = config.unwrap_or_else(|| home.join(".config"));
    for dir in ["skills", "skill"] {
        add(
            &config,
            &format!("opencode/{dir}"),
            Source::Opencode,
            Kind::Skill,
            "",
        );
    }
    for dir in ["agents", "agent"] {
        add(
            &config,
            &format!("opencode/{dir}"),
            Source::Opencode,
            Kind::Agent,
            "md",
        );
    }
    if let Some(root) = opencode {
        for dir in ["skills", "skill"] {
            add(&root, dir, Source::Opencode, Kind::Skill, "");
        }
        for dir in ["agents", "agent"] {
            add(&root, dir, Source::Opencode, Kind::Agent, "md");
        }
    }
    out
}

fn absolute_env(name: &str) -> Option<PathBuf> {
    env::var_os(name)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
}

fn user_layouts() -> Vec<Layout> {
    let home = absolute_env("HOME").or_else(|| absolute_env("USERPROFILE"));
    match home {
        Some(home) => layouts(
            &home,
            absolute_env("CODEX_HOME"),
            absolute_env("XDG_CONFIG_HOME"),
            absolute_env("OPENCODE_CONFIG_DIR"),
        ),
        None => Vec::new(),
    }
}

// Names are used only as single path components. Reject hidden and credential-like names.
fn safe_name(name: &str) -> bool {
    if name.is_empty()
        || name.len() > 80
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "config"
            | "settings"
            | "env"
            | "environment"
            | "keys"
            | "services"
            | "auth"
            | "secret"
            | "secrets"
            | "credential"
            | "credentials"
            | "password"
            | "passwd"
            | "token"
            | "apikey"
            | "api-key"
            | "api_key"
            | "private-key"
            | "private_key"
    ) || ["sk-", "ghp_", "github_pat_", "xoxb-", "xoxp-", "akia"]
        .iter()
        .any(|prefix| lower.starts_with(prefix))
    {
        return false;
    }
    ![
        "-token",
        "_token",
        "-secret",
        "_secret",
        "-password",
        "_password",
        "-credentials",
        "_credentials",
        "-api-key",
        "_api_key",
    ]
    .iter()
    .any(|suffix| lower.ends_with(suffix))
}

fn relative_parts(path: &Path) -> Option<Vec<&std::ffi::OsStr>> {
    path.components()
        .map(|c| match c {
            Component::Normal(s) if !s.to_string_lossy().starts_with('.') => Some(s),
            _ => None,
        })
        .collect()
}

// Open every component relative to the trusted root. The root itself may be a
// user-configured symlink (notably ~/.codex); descendants may never be symlinks.
#[cfg(unix)]
fn open_relative(root: &Path, relative: &Path, directory: bool) -> std::io::Result<File> {
    use rustix::fs::{openat, Mode, OFlags};
    use std::io::{Error, ErrorKind};
    let parts = relative_parts(relative).ok_or_else(|| Error::from(ErrorKind::InvalidInput))?;
    if parts.is_empty() {
        return Err(Error::from(ErrorKind::InvalidInput));
    }
    let mut file = File::open(root)?;
    if !file.metadata()?.is_dir() {
        return Err(Error::from(ErrorKind::InvalidInput));
    }
    for (index, part) in parts.iter().enumerate() {
        let mut flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC;
        if index + 1 < parts.len() || directory {
            flags |= OFlags::DIRECTORY;
        }
        file = File::from(openat(&file, *part, flags, Mode::empty()).map_err(Error::from)?);
    }
    Ok(file)
}

#[cfg(windows)]
fn open_relative(root: &Path, relative: &Path, directory: bool) -> std::io::Result<File> {
    use std::io::{Error, ErrorKind};
    use std::{
        fs::OpenOptions,
        os::windows::fs::{MetadataExt, OpenOptionsExt},
    };
    let parts = relative_parts(relative).ok_or_else(|| Error::from(ErrorKind::InvalidInput))?;
    if parts.is_empty() {
        return Err(Error::from(ErrorKind::InvalidInput));
    }
    let mut path = root.to_owned();
    let mut opened = None;
    for (index, part) in parts.iter().enumerate() {
        path.push(part);
        // Open the reparse point itself and allow directory handles.
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(0x02000000 | 0x00200000)
            .open(&path)?;
        let meta = file.metadata()?;
        if meta.file_attributes() & 0x400 != 0 || meta.file_type().is_symlink() {
            return Err(Error::from(ErrorKind::PermissionDenied));
        }
        if meta.is_dir() != (index + 1 < parts.len() || directory) {
            return Err(Error::from(ErrorKind::InvalidInput));
        }
        opened = Some(file);
    }
    opened.ok_or_else(|| Error::from(ErrorKind::InvalidInput))
}

fn candidate(layout: &Layout, name: &str, relative: PathBuf) -> Option<Candidate> {
    let file = open_relative(&layout.root, &relative, false).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_FILE {
        return None;
    }
    // A hard link could otherwise expose a file outside the allowed layout.
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.nlink() != 1 {
            return None;
        }
    }
    let stamp = stamp(&meta);
    let resources = layout.kind == Kind::Skill
        && relative.file_name().is_some_and(|name| name == "SKILL.md")
        && ["scripts", "references", "assets"].iter().any(|dir| {
            open_relative(
                &layout.root,
                &relative.parent().unwrap_or(Path::new("")).join(dir),
                true,
            )
            .and_then(|f| f.metadata())
            .is_ok_and(|m| m.is_dir())
        });
    let mut hash = DefaultHasher::new();
    layout.root.hash(&mut hash);
    relative.hash(&mut hash);
    layout.source.hash(&mut hash);
    layout.kind.hash(&mut hash);
    stamp.hash(&mut hash);
    Some(Candidate {
        entry: LocalEntry {
            id: format!("local-{:016x}", hash.finish()),
            name: name.into(),
            source: layout.source,
            kind: layout.kind,
            bytes: meta.len(),
            resources,
        },
        root: layout.root.clone(),
        relative,
        stamp,
    })
}

#[derive(Default)]
struct Scan {
    found: Vec<Candidate>,
    skipped: usize,
    visited: usize,
}

impl Scan {
    fn full(&self) -> bool {
        self.visited >= MAX_ENTRIES || self.found.len() >= MAX_RESULTS
    }

    fn names(&mut self, root: &Path, relative: &Path) -> Vec<std::ffi::OsString> {
        let Ok(dir) = open_relative(root, relative, true) else {
            return Vec::new();
        };
        // On Unix, enumerate the same directory handle opened without following links.
        #[cfg(unix)]
        let entries = {
            use std::os::unix::ffi::OsStrExt;
            let Ok(entries) = rustix::fs::Dir::read_from(&dir) else {
                self.skipped += 1;
                return Vec::new();
            };
            entries.map(|entry| {
                entry.map(|e| std::ffi::OsStr::from_bytes(e.file_name().to_bytes()).to_owned())
            })
        };
        #[cfg(windows)]
        let entries = {
            let Ok(entries) = fs::read_dir(root.join(relative)) else {
                self.skipped += 1;
                return Vec::new();
            };
            entries.map(|entry| entry.map(|e| e.file_name()))
        };
        let mut names = Vec::new();
        for entry in entries {
            if self.full() {
                self.skipped += 1;
                break;
            }
            let name = match entry {
                Ok(name) => name,
                Err(_) => {
                    self.visited += 1;
                    self.skipped += 1;
                    continue;
                }
            };
            if name == "." || name == ".." {
                continue;
            }
            self.visited += 1;
            names.push(name);
        }
        names.sort();
        names
    }

    fn add(&mut self, layout: &Layout, name: &str, relative: PathBuf) {
        if self.found.len() >= MAX_RESULTS {
            self.skipped += 1;
            return;
        }
        match candidate(layout, name, relative) {
            Some(c)
                if !self
                    .found
                    .iter()
                    .any(|f| f.root == c.root && f.relative == c.relative) =>
            {
                self.found.push(c);
            }
            _ => self.skipped += 1,
        }
    }
}

fn markdown_stem<'a>(name: &'a str, extension: &str) -> Option<&'a str> {
    let path = Path::new(name);
    path.extension()
        .and_then(|e| e.to_str())
        .filter(|e| *e == extension)?;
    path.file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| safe_name(s))
}

fn scan_opencode(layout: &Layout, directory: &Path, groups: &[String], scan: &mut Scan) {
    for name in scan.names(&layout.root, directory) {
        if scan.found.len() >= MAX_RESULTS {
            scan.skipped += 1;
            break;
        }
        let Some(name) = name.to_str() else {
            scan.skipped += 1;
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        let relative = directory.join(name);
        // OpenCode also accepts Markdown skills directly in the skills root.
        if layout.kind == Kind::Agent || groups.is_empty() {
            if let Some(stem) = markdown_stem(name, "md") {
                let label = if layout.kind == Kind::Agent && !groups.is_empty() {
                    format!("{}/{stem}", groups.join("/"))
                } else {
                    stem.to_owned()
                };
                scan.add(layout, &label, relative);
                continue;
            }
        }
        if !safe_name(name)
            || ["scripts", "references", "assets"]
                .iter()
                .any(|s| name.eq_ignore_ascii_case(s))
        {
            scan.skipped += 1;
            continue;
        }
        if open_relative(&layout.root, &relative, true).is_err() {
            scan.skipped += 1;
            continue;
        }
        if layout.kind == Kind::Skill {
            let skill = relative.join("SKILL.md");
            match open_relative(&layout.root, &skill, false) {
                Ok(_) => {
                    scan.add(layout, name, skill);
                    continue;
                }
                // An unreadable or linked SKILL.md also marks a skill directory.
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                    scan.skipped += 1;
                    continue;
                }
                Err(_) => {}
            }
        }
        if groups.len() + 1 < MAX_GROUP_DEPTH
            || layout.kind == Kind::Agent && groups.len() + 1 == MAX_GROUP_DEPTH
        {
            let mut next = groups.to_vec();
            next.push(name.to_owned());
            scan_opencode(layout, &relative, &next, scan);
        }
    }
}

fn scan(layouts: &[Layout]) -> (Vec<Candidate>, usize) {
    let mut scan = Scan::default();
    for layout in layouts {
        if scan.full() {
            scan.skipped += 1;
            break;
        }
        if layout.source == Source::Opencode {
            scan_opencode(layout, &layout.directory, &[], &mut scan);
            continue;
        }
        for name in scan.names(&layout.root, &layout.directory) {
            if scan.found.len() >= MAX_RESULTS {
                scan.skipped += 1;
                break;
            }
            let Some(name) = name.to_str() else {
                scan.skipped += 1;
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            let stem = if layout.kind == Kind::Skill {
                safe_name(name).then_some(name)
            } else {
                markdown_stem(name, layout.extension)
            };
            let Some(stem) = stem else {
                scan.skipped += 1;
                continue;
            };
            let mut relative = layout.directory.join(name);
            if layout.kind == Kind::Skill {
                relative.push("SKILL.md");
            }
            scan.add(layout, stem, relative);
        }
    }
    scan.found.sort_by(|a, b| a.entry.id.cmp(&b.entry.id));
    (scan.found, scan.skipped)
}

fn read_selected(layouts: &[Layout], id: &str) -> Result<String, String> {
    if id.len() != 22
        || !id.starts_with("local-")
        || !id[6..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("CHAT_LOCAL_CHANGED".into());
    }
    let (found, _) = scan(layouts);
    let mut matches = found.into_iter().filter(|c| c.entry.id == id);
    let selected = matches.next().ok_or("CHAT_LOCAL_CHANGED")?;
    if matches.next().is_some() {
        return Err("CHAT_LOCAL_CHANGED".into());
    }
    let file = open_relative(&selected.root, &selected.relative, false)
        .map_err(|_| "CHAT_LOCAL_CHANGED")?;
    let meta = file.metadata().map_err(|_| "CHAT_LOCAL_UNAVAILABLE")?;
    if !meta.is_file() || stamp(&meta) != selected.stamp {
        return Err("CHAT_LOCAL_CHANGED".into());
    }
    let mut data = Vec::new();
    let mut reader = file.take(MAX_FILE + 1);
    reader
        .read_to_end(&mut data)
        .map_err(|_| "CHAT_LOCAL_UNAVAILABLE")?;
    let file = reader.into_inner();
    if stamp(&file.metadata().map_err(|_| "CHAT_LOCAL_UNAVAILABLE")?) != selected.stamp {
        return Err("CHAT_LOCAL_CHANGED".into());
    }
    if data.len() as u64 != meta.len() || data.len() as u64 > MAX_FILE {
        return Err("CHAT_LOCAL_CHANGED".into());
    }
    let text = String::from_utf8(data).map_err(|_| "CHAT_LOCAL_UNAVAILABLE")?;
    if text.trim().is_empty() {
        return Err("CHAT_LOCAL_UNAVAILABLE".into());
    }
    Ok(text)
}

#[tauri::command]
pub async fn chat_local_sources() -> Result<LocalSources, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let (found, skipped) = scan(&user_layouts());
        LocalSources {
            entries: found.into_iter().map(|c| c.entry).collect(),
            skipped,
        }
    })
    .await
    .map_err(|_| "CHAT_LOCAL_UNAVAILABLE".to_owned())
}

#[tauri::command]
pub async fn chat_local_read(id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_selected(&user_layouts(), &id))
        .await
        .map_err(|_| "CHAT_LOCAL_UNAVAILABLE".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    fn put(path: &Path, data: &[u8]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, data).unwrap();
    }

    fn test_layouts(home: &Path) -> Vec<Layout> {
        layouts(home, None, None, None)
    }

    #[test]
    fn discovers_only_fixed_user_layouts_and_marks_resources() {
        let tmp = tempdir().unwrap();
        let home = tmp.path();
        put(
            &home.join(".codex/skills/review/SKILL.md"),
            b"Review instructions",
        );
        fs::create_dir_all(home.join(".codex/skills/review/references")).unwrap();
        put(
            &home.join(".agents/skill/shared/SKILL.md"),
            b"Shared instructions",
        );
        put(
            &home.join(".codex/agents/planner.toml"),
            b"name = 'planner'",
        );
        put(
            &home.join(".config/opencode/agent/helper.md"),
            b"Helper instructions",
        );
        put(
            &home.join(".config/opencode/skills/example/SKILL.md"),
            b"Example",
        );
        for path in [
            ".codex/config.toml",
            ".codex/auth.json",
            ".codex/agents/credentials.toml",
            ".codex/agents/api-key.toml",
            ".codex/agents/.hidden.toml",
            ".codex/skills/.system/hidden/SKILL.md",
            ".codex/skills/.hidden/SKILL.md",
            ".codex/plugins/skills/cached/SKILL.md",
            ".config/opencode/auth.json",
            ".config/opencode/agents/secrets.md",
            ".config/opencode/agents/other.json",
        ] {
            put(&home.join(path), b"sensitive");
        }
        let (found, skipped) = scan(&test_layouts(home));
        assert_eq!(found.len(), 5);
        assert!(skipped > 0);
        let review = found.iter().find(|c| c.entry.name == "review").unwrap();
        assert!(review.entry.resources);
        assert!(review.entry.source == Source::Codex);
        assert_eq!(
            read_selected(&test_layouts(home), &review.entry.id).unwrap(),
            "Review instructions"
        );
    }

    #[test]
    fn rejects_stale_ids_traversal_and_invalid_content() {
        let tmp = tempdir().unwrap();
        let home = tmp.path();
        let path = home.join(".codex/skills/review/SKILL.md");
        put(&path, b"original");
        put(&home.join(".codex/skills/binary/SKILL.md"), &[0xff, 0xfe]);
        put(&home.join(".codex/skills/blank/SKILL.md"), b"  \n");
        put(
            &home.join(".codex/skills/large/SKILL.md"),
            &vec![b'x'; MAX_FILE as usize + 1],
        );
        put(&home.join(".codex/skills/empty/SKILL.md"), b"");
        let layouts = test_layouts(home);
        let (found, _) = scan(&layouts);
        assert_eq!(found.len(), 3);
        let id = &found
            .iter()
            .find(|c| c.entry.name == "review")
            .unwrap()
            .entry
            .id;
        let binary = &found
            .iter()
            .find(|c| c.entry.name == "binary")
            .unwrap()
            .entry
            .id;
        let blank = &found
            .iter()
            .find(|c| c.entry.name == "blank")
            .unwrap()
            .entry
            .id;
        assert_eq!(
            read_selected(&layouts, binary).unwrap_err(),
            "CHAT_LOCAL_UNAVAILABLE"
        );
        assert_eq!(
            read_selected(&layouts, blank).unwrap_err(),
            "CHAT_LOCAL_UNAVAILABLE"
        );
        assert_eq!(
            read_selected(&layouts, "../../config.toml").unwrap_err(),
            "CHAT_LOCAL_CHANGED"
        );
        fs::remove_file(&path).unwrap();
        put(&path, b"replacement");
        assert_eq!(
            read_selected(&layouts, id).unwrap_err(),
            "CHAT_LOCAL_CHANGED"
        );
    }

    #[cfg(unix)]
    #[test]
    fn permits_trusted_root_link_but_never_follows_descendant_links() {
        use std::os::unix::fs::symlink;
        let tmp = tempdir().unwrap();
        let home = tmp.path();
        let external = home.join("external");
        put(&external.join("skills/good/SKILL.md"), b"allowed");
        symlink(&external, home.join(".codex")).unwrap();
        put(&home.join("outside/SKILL.md"), b"private");
        symlink(home.join("outside"), external.join("skills/linked")).unwrap();
        fs::create_dir_all(external.join("skills/filelink")).unwrap();
        symlink(
            home.join("outside/SKILL.md"),
            external.join("skills/filelink/SKILL.md"),
        )
        .unwrap();
        symlink(home.join("outside"), external.join("agents")).unwrap();
        let layouts = test_layouts(home);
        let (found, _) = scan(&layouts);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].entry.name, "good");
        let id = &found[0].entry.id;
        fs::remove_file(external.join("skills/good/SKILL.md")).unwrap();
        symlink(
            home.join("outside/SKILL.md"),
            external.join("skills/good/SKILL.md"),
        )
        .unwrap();
        assert_eq!(
            read_selected(&layouts, id).unwrap_err(),
            "CHAT_LOCAL_CHANGED"
        );
        assert!(open_relative(&external, Path::new("skills/../config.toml"), false).is_err());
    }

    #[test]
    fn supports_explicit_roots_and_rejects_relative_roots() {
        let tmp = tempdir().unwrap();
        let home = tmp.path();
        let codex = home.join("codex-custom");
        let config = home.join("xdg");
        let opencode = home.join("opencode-custom");
        put(&codex.join("agents/custom.toml"), b"instructions");
        put(
            &config.join("opencode/skills/xdg/SKILL.md"),
            b"instructions",
        );
        put(&opencode.join("agents/custom.md"), b"instructions");
        let (found, _) = scan(&layouts(home, Some(codex), Some(config), Some(opencode)));
        assert_eq!(found.len(), 3);
        let (found, _) = scan(&layouts(
            home,
            Some("relative".into()),
            Some("relative".into()),
            Some("relative".into()),
        ));
        assert!(found.is_empty());
    }

    #[test]
    fn discovers_opencode_groups_without_entering_skills_or_resource_directories() {
        let tmp = tempdir().unwrap();
        let home = tmp.path();
        let root = home.join(".config/opencode");
        for path in [
            "agents/team/reviewer.md",
            "agents/other/reviewer.md",
            "agents/direct.md",
            "agents/team/scripts/ignored.md",
            "agents/team/references/ignored.md",
            "agents/team/assets/ignored.md",
            "agents/a/b/c/d/e/too-deep.md",
            "skills/review.md",
            "skills/group/skill-name/SKILL.md",
            "skills/group/skill-name/nested/SKILL.md",
            "skills/group/skill-name/scripts/hidden/SKILL.md",
            "skills/group/skill-name/references/hidden/SKILL.md",
            "skills/group/skill-name/assets/hidden/SKILL.md",
            "skills/a/b/c/d/SKILL.md",
            "skills/a/b/c/d/e/SKILL.md",
            "skills/.system/ignored/SKILL.md",
        ] {
            put(&root.join(path), b"Instructions");
        }
        let (found, _) = scan(&test_layouts(home));
        let mut names: Vec<_> = found.iter().map(|c| c.entry.name.as_str()).collect();
        names.sort();
        assert_eq!(
            names,
            [
                "d",
                "direct",
                "other/reviewer",
                "review",
                "skill-name",
                "team/reviewer"
            ]
        );
        let skill = found.iter().find(|c| c.entry.name == "skill-name").unwrap();
        assert!(skill.entry.resources);
        assert_eq!(
            read_selected(&test_layouts(home), &skill.entry.id).unwrap(),
            "Instructions"
        );
    }

    #[cfg(unix)]
    #[test]
    fn opencode_groups_do_not_follow_links() {
        use std::os::unix::fs::symlink;
        let tmp = tempdir().unwrap();
        let home = tmp.path();
        let root = home.join(".config/opencode");
        put(&home.join("outside/reviewer.md"), b"Private");
        put(&home.join("outside/SKILL.md"), b"Private");
        fs::create_dir_all(root.join("agents")).unwrap();
        fs::create_dir_all(root.join("skills/group")).unwrap();
        symlink(home.join("outside"), root.join("agents/linked")).unwrap();
        symlink(
            home.join("outside/SKILL.md"),
            root.join("skills/group/SKILL.md"),
        )
        .unwrap();
        put(
            &root.join("skills/group/nested/SKILL.md"),
            b"Must not be traversed",
        );
        let (found, _) = scan(&test_layouts(home));
        assert!(found.is_empty());
    }
}
