use std::path::PathBuf;

pub struct FolderTree {
    pub quick_links: Vec<(String, PathBuf)>,
    pub drives: Vec<PathBuf>,
}

impl FolderTree {
    pub fn new() -> Self {
        let mut quick_links = Vec::new();
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let base = PathBuf::from(profile);
            let candidates = [
                ("바탕 화면", base.join("Desktop")),
                ("다운로드", base.join("Downloads")),
                ("문서", base.join("Documents")),
                ("사진", base.join("Pictures")),
            ];
            for (label, path) in candidates {
                if path.is_dir() {
                    quick_links.push((label.to_string(), path));
                }
            }
        }

        let mut drives = Vec::new();
        for letter in b'C'..=b'Z' {
            let root = PathBuf::from(format!("{}:\\", letter as char));
            if root.exists() {
                drives.push(root);
            }
        }

        Self {
            quick_links,
            drives,
        }
    }
}
