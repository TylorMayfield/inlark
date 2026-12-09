//! Rust backend components. Protocol codecs are testable without credentials or network requests.

pub mod jmap;

pub mod jmap_live;

pub mod appstore;
pub mod github;
pub mod gmail;
pub mod repositories;
pub mod repository_worktree;

pub mod google;
pub mod revenuecat;
