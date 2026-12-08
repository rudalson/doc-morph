#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod folder_tree;
mod image_util;
mod models;
mod ocr;
mod paddle_ocr;
mod page_number;
mod pdf_export;
mod project;
mod tauri_app;

use std::path::PathBuf;

fn parse_initial_dir() -> Option<PathBuf> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--dir" {
            return args.next().map(PathBuf::from);
        }
        let p = PathBuf::from(&arg);
        if p.is_dir() {
            return Some(p);
        }
    }
    None
}

fn main() {
    let initial_dir = parse_initial_dir();
    tauri_app::run(initial_dir);
}
