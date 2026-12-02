# Changelog

All notable changes to Simply SVN will be documented in this file.

## [Unreleased]

### Added
- Changelists: each changelist is shown as its own group in the SCM view; move files in and out, and commit a changelist with the message in the input box
- SVN properties in the SCM view, with a property viewer
- Multi-selection for add, revert and delete in the SCM view

### Fixed
- Files in a changelist were missing from the SCM view
- Explorer decorations stayed on files that were committed or reverted
- Repository roots matched paths that only shared a name prefix
- Paths containing `@` were misread as peg revisions
- XML text such as numeric-looking commit messages was mangled, and numeric entities were not decoded
- Auth failure hint now suggests `svn log -l 1` to cache credentials

## [0.1.0] - 2026-07-29

### Added
- Source Control view with Changes, Unversioned and Conflicts groups, Git-like badges and colors
- Quick Diff gutter indicators
- Add, commit, revert, update and delete
- SVN Log view with expandable commits and per-file diffs
- Blame for the current line in the status bar
- Status bar showing branch and revision
- Switch and create branches (standard trunk/branches/tags layout)
- Conflict resolution: accept theirs, accept mine, mark resolved
- Notification when SVN authentication fails (`--non-interactive` is always used)

### Fixed
- Commit is limited to the Changes group, so unrelated changes such as root `svn:mergeinfo` are not swept in
