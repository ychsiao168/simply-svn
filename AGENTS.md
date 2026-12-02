# AGENTS.md - Simply SVN

VSCode extension giving SVN the feel of the built-in Git support. TypeScript, early development.

`svn/svn.ts` (spawns the `svn` CLI, `--xml` everywhere) → `svn/parser.ts` → `svn/svnRepository.ts` (per-working-copy facade) → `scm/`, `views/`, `statusBar.ts`. `svnExtension.ts` owns the repository maps; `commands/index.ts` registers every command. Public VSCode APIs only, cross-platform, standard trunk/branches/tags layout only.

## Verification

No test suite: `npm run compile` (typecheck) + `npm run lint` + manual F5. esbuild bundles without typechecking, so `compile` is the only type gate.

`compile` is `tsc --noEmit` on purpose: tsc and esbuild both target `out/extension.js`, and a tsc stub overwriting the bundle ships a `.vsix` that fails at load. Keep `noEmit`.

## Gotchas

**`Svn.exec()` never rejects.** It resolves `{exitCode, stdout, stderr}`; check `exitCode`. Query methods (`info`, `status`, `blame`, `log`) collapse failure to `undefined` / `[]`, and parsers collapse malformed XML to empty too, so an empty result is ambiguous between "nothing", "svn failed" and "parse failed". Mutating methods return the full result; `diff()` returns `stdout` regardless of exit code.

**SVN never prompts.** `--non-interactive` is always passed; auth failure is detected from stderr (`E215004`) and the user is told to run `svn log -l 1` to cache credentials (`svn info` stays local and never authenticates).

**Normalize repeating XML elements.** `fast-xml-parser` returns a bare object for one child and an array for several; every parser of a repeating element wraps with `if (!Array.isArray(x)) x = [x]`. Without it, one-file working copies break while multi-file ones pass.

**`svn:` URIs carry the revision in `query`** (`BASE` or a number); `SvnContentProvider` runs `svn cat` with it. `commands/index.ts`, `sourceControl.ts` and `contentProvider.ts` share this format, so Quick Diff and log diffs change together.

**Files without history** (`added`, `unversioned`) have no BASE for `svn cat`. `SvnSourceControl.noHistoryFiles` gates Quick Diff, the content provider and blame; its keys are lowercased `fsPath`. `getRepositoryForFile` instead case-folds only on Windows (see `pathsAreCaseInsensitive`).

**Commit passes the Changes group's paths explicitly** (`getCommittablePaths()`). A bare `svn commit` sweeps in unrelated changes such as root `svn:mergeinfo`.

**Changelist members show up in `svn status` even when unmodified**, under a `<changelist>` element beside `<target>`. `svn revert` keeps the membership, and `svn commit` given only unmodified paths exits 0 without making a revision, so `commitChangelist` passes only changed members. Folders can't join a changelist, so it also passes new parent folders, with `--depth empty`.

**`svn log` paths are repo-relative** (`/trunk/src/foo.ts`); strip the working copy's repo subpath before joining with the root (see `simplySvn.diffRevision`).

**Concurrent `svn` processes are the main perf risk**: refreshes are debounced into one trailing timer, and blame is cached per file with an `updateId` guard against stale responses.

**Notifications live in `SvnRepository`** for commit, update, switch and createBranch; commands add no toast of their own for these.

## Conventions

Disposables go into a `disposables` array released in `dispose()`. Log through the shared "Simply SVN" `OutputChannel`: it is the user-visible record of failed commands.
