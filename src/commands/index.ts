import * as vscode from 'vscode';
import * as path from 'path';
import { SvnExtension } from '../svnExtension';
import { SvnPropertyContentProvider } from '../scm/contentProvider';
import { CHANGELIST_GROUP_PREFIX, SvnSourceControl } from '../scm/sourceControl';
import { SvnRepository } from '../svn/svnRepository';

export function registerCommands(
    context: vscode.ExtensionContext,
    extension: SvnExtension
): void {
    // Refresh
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.refresh', async () => {
            await extension.refreshAll();
        })
    );

    // Commit
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.commit', async () => {
            const repo = extension.getActiveRepository();
            if (!repo) {
                vscode.window.showWarningMessage('No SVN repository found');
                return;
            }

            // Get the commit message from Source Control input box
            const sourceControl = extension.getSourceControl(repo.root);
            const message = sourceControl?.inputBox.value;

            if (!message || message.trim() === '') {
                vscode.window.showWarningMessage('Please enter a commit message');
                return;
            }

            const paths = sourceControl?.getCommittablePaths() ?? [];
            if (paths.length === 0) {
                vscode.window.showWarningMessage('No changes to commit.');
                return;
            }

            // SvnRepository.commit() reports success/failure to the user.
            const success = await repo.commit(message, paths);
            if (success && sourceControl) {
                sourceControl.inputBox.value = '';
            }
            await extension.refreshAll();
        })
    );

    // Update
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.update', async () => {
            const repo = extension.getActiveRepository();
            if (!repo) {
                vscode.window.showWarningMessage('No SVN repository found');
                return;
            }

            await repo.update();
            await extension.refreshAll();
        })
    );

    // Add
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.add', async (...resources: vscode.SourceControlResourceState[]) => {
            const target = await resolveTargets(extension, resources, 'add');
            if (!target) {
                return;
            }
            const { repo, paths } = target;

            await repo.add(paths);
            await extension.refreshAll();
        })
    );

    // Revert
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.revert', async (...resources: vscode.SourceControlResourceState[]) => {
            const target = await resolveTargets(extension, resources, 'revert');
            if (!target) {
                return;
            }
            const { repo, paths } = target;

            // Confirmation dialog
            const confirm = await vscode.window.showWarningMessage(
                `Revert ${paths.length} file(s)? This will discard all local changes.`,
                { modal: true },
                'Revert'
            );

            if (confirm === 'Revert') {
                if (!(await repo.revert(paths))) {
                    vscode.window.showErrorMessage('Failed to revert. See the "Simply SVN" output for details.');
                }
                await extension.refreshAll();
            }
        })
    );

    // Delete
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.delete', async (...resources: vscode.SourceControlResourceState[]) => {
            const target = await resolveTargets(extension, resources, 'delete');
            if (!target) {
                return;
            }
            const { repo, paths } = target;

            const confirm = await vscode.window.showWarningMessage(
                `Delete ${paths.length} file(s) from SVN?`,
                { modal: true },
                'Delete'
            );

            if (confirm === 'Delete') {
                const success = await repo.delete(paths);
                if (!success) {
                    vscode.window.showErrorMessage('Failed to delete. Files may have local modifications — commit or revert them first.');
                }
                await extension.refreshAll();
            }
        })
    );

    // Commit Changelist (uses the shared SCM input box for the message)
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.commitChangelist', async (...groups: vscode.SourceControlResourceGroup[]) => {
            // With several groups selected VSCode passes them all, and the clicked
            // one is not reliably first, so refuse rather than guess.
            if (groups.length > 1) {
                vscode.window.showWarningMessage('Select a single changelist to commit.');
                return;
            }
            const group = groups[0];
            if (!group?.id.startsWith(CHANGELIST_GROUP_PREFIX) || group.resourceStates.length === 0) {
                return;
            }
            const name = group.id.slice(CHANGELIST_GROUP_PREFIX.length);
            const repo = extension.getRepositoryForFile(group.resourceStates[0].resourceUri.fsPath);
            if (!repo) {
                return;
            }

            const sourceControl = extension.getSourceControl(repo.root);
            if (!sourceControl) {
                return;
            }
            const targets = changelistCommitTargets(sourceControl, repo.root, name);
            if (targets.files.length === 0) {
                vscode.window.showWarningMessage(`Changelist '${name}' has no changes to commit.`);
                return;
            }
            if (targets.blocked) {
                vscode.window.showWarningMessage(targets.blocked);
                return;
            }
            const message = sourceControl.inputBox.value;
            if (message.trim() === '') {
                vscode.window.showWarningMessage(`Enter a commit message above to commit changelist '${name}'`);
                return;
            }

            const dirNote = targets.dirs.length > 0
                ? `\n\nAlso commits new parent folder(s), which svn cannot put in a changelist:\n` +
                  targets.dirs.map(d => path.relative(repo.root, d)).join('\n')
                : '';
            const confirm = await vscode.window.showInformationMessage(
                `Commit ${targets.files.length} file(s) in changelist '${name}'?`,
                { modal: true, detail: message + dirNote },
                'Commit'
            );
            if (confirm !== 'Commit') {
                return;
            }

            // Stop if paths or their statuses changed while the dialog was open.
            await sourceControl.refresh();
            if (changelistCommitTargets(sourceControl, repo.root, name).signature !== targets.signature) {
                vscode.window.showWarningMessage(`Changelist '${name}' changed; review it and commit again.`);
                return;
            }

            // Depth empty so a new parent folder doesn't drag in its other children.
            // --changelist filters out folders, so it is only used when there are none;
            // it lets svn itself drop files moved out after the check above.
            const success = await repo.commit(message, [...targets.dirs, ...targets.files], {
                depthEmpty: true,
                changelist: targets.dirs.length === 0 ? name : undefined,
            });
            if (success) {
                sourceControl.inputBox.value = '';
            }
            await extension.refreshAll();
        })
    );

    // Move to Changelist
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.moveToChangelist', async (...resources: vscode.SourceControlResourceState[]) => {
            const paths = resourcePaths(resources);
            const repo = paths.length > 0 ? extension.getRepositoryForFile(paths[0]) : undefined;
            if (!repo) {
                return;
            }

            const newItem = '$(add) New changelist...';
            const existing = extension.getSourceControl(repo.root)?.getChangelistNames() ?? [];
            const picked = await vscode.window.showQuickPick([newItem, ...existing], {
                placeHolder: `Move ${paths.length} file(s) to changelist`,
            });
            if (!picked) {
                return;
            }

            const name = picked === newItem
                ? (await vscode.window.showInputBox({
                    prompt: 'New changelist name',
                    validateInput: v => (v.trim() === '' ? 'Name cannot be empty' : undefined),
                }))?.trim()
                : picked;
            if (!name) {
                return;
            }

            await repo.changelist(paths, name);
            await extension.refreshAll();
        })
    );

    // Remove from Changelist
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.removeFromChangelist', async (...resources: vscode.SourceControlResourceState[]) => {
            const paths = resourcePaths(resources);
            const repo = paths.length > 0 ? extension.getRepositoryForFile(paths[0]) : undefined;
            if (!repo) {
                return;
            }
            await repo.changelist(paths);
            await extension.refreshAll();
        })
    );

    // Open File
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.openFile', async (resource?: vscode.SourceControlResourceState | vscode.Uri) => {
            let uri: vscode.Uri | undefined;

            if (resource instanceof vscode.Uri) {
                uri = resource;
            } else if (resource?.resourceUri) {
                uri = resource.resourceUri;
            }

            if (uri) {
                await vscode.window.showTextDocument(uri);
            }
        })
    );

    // Open Change (Diff)
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.openChange', async (resource?: vscode.SourceControlResourceState | vscode.Uri) => {
            let uri: vscode.Uri | undefined;

            if (resource instanceof vscode.Uri) {
                uri = resource;
            } else if (resource?.resourceUri) {
                uri = resource.resourceUri;
            }

            if (!uri) {
                return;
            }

            const baseUri = uri.with({ scheme: 'svn', query: 'BASE' });
            const repo = extension.getRepositoryForFile(uri.fsPath);
            const relativePath = repo ? path.relative(repo.root, uri.fsPath) : path.basename(uri.fsPath);
            const title = `${relativePath} (Working Tree)`;

            await vscode.commands.executeCommand('vscode.diff', baseUri, uri, title);
        })
    );

    // Diff Revision (from SVN Log)
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.diffRevision', async (repoRoot: string, svnPath: string, revision: number) => {
            const repo = extension.getActiveRepository();
            if (!repo) {
                return;
            }

            // SVN log paths are repo-relative (e.g., /trunk/file.txt or /file.txt)
            // For simple repos without trunk, strip the leading slash
            const info = await repo.getInfo();
            let relativePath = svnPath;
            if (info) {
                const repoUrl = info.url;
                const rootUrl = info.repositoryRoot;
                const wcSubpath = repoUrl.replace(rootUrl, '');
                if (wcSubpath && relativePath.startsWith(wcSubpath)) {
                    relativePath = relativePath.substring(wcSubpath.length);
                }
            }
            if (relativePath.startsWith('/')) {
                relativePath = relativePath.substring(1);
            }

            const prevRev = (revision - 1).toString();
            const curRev = revision.toString();

            const leftUri = vscode.Uri.file(
                path.join(repoRoot, relativePath)
            ).with({ scheme: 'svn', query: prevRev });

            const rightUri = vscode.Uri.file(
                path.join(repoRoot, relativePath)
            ).with({ scheme: 'svn', query: curRev });

            const fileName = relativePath.split('/').pop() || relativePath;
            const title = `${fileName} (r${prevRev} → r${curRev})`;

            await vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, title);
        })
    );

    // Switch Branch
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.switchBranch', async () => {
            const repo = extension.getActiveRepository();
            if (!repo) {
                vscode.window.showWarningMessage('No SVN repository found');
                return;
            }

            const info = await repo.getInfo();
            if (!info) {
                vscode.window.showWarningMessage('Failed to get SVN info');
                return;
            }

            const branches = await repo.listBranches(info.repositoryRoot);

            type BranchQuickPickItem = vscode.QuickPickItem & { url?: string };
            const items: BranchQuickPickItem[] = [];

            // Add trunk
            items.push({
                label: 'trunk',
                description: `${info.repositoryRoot}/trunk`,
                url: `${info.repositoryRoot}/trunk`,
            });

            // Add branches
            for (const branch of branches) {
                items.push({
                    label: branch,
                    description: `${info.repositoryRoot}/branches/${branch}`,
                    url: `${info.repositoryRoot}/branches/${branch}`,
                });
            }

            // Separator + create new branch
            items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
            items.push({
                label: '$(add) Create new branch...',
            });

            const selected = await vscode.window.showQuickPick(items, {
                title: 'Switch Branch',
                placeHolder: 'Select a branch to switch to',
            });

            if (!selected) {
                return;
            }

            if (!selected.url) {
                // Create new branch
                await vscode.commands.executeCommand('simplySvn.createBranch');
                return;
            }

            // Check if already on this branch
            if (info.url === selected.url) {
                vscode.window.showInformationMessage(`Already on ${selected.label}`);
                return;
            }

            const success = await repo.switchBranch(selected.url);
            if (success) {
                await extension.refreshAll();
            }
        })
    );

    // Create Branch
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.createBranch', async () => {
            const repo = extension.getActiveRepository();
            if (!repo) {
                vscode.window.showWarningMessage('No SVN repository found');
                return;
            }

            const branchName = await vscode.window.showInputBox({
                title: 'Create Branch',
                prompt: 'Enter the new branch name',
                placeHolder: 'feature-xxx',
                validateInput: (value) => {
                    if (!value || value.trim() === '') {
                        return 'Branch name cannot be empty';
                    }
                    if (/[^a-zA-Z0-9._-]/.test(value)) {
                        return 'Branch name can only contain letters, numbers, dots, hyphens, and underscores';
                    }
                    return undefined;
                },
            });

            if (!branchName) {
                return;
            }

            const success = await repo.createBranch(branchName);
            if (!success) {
                return;
            }

            // Ask if user wants to switch to the new branch
            const switchTo = await vscode.window.showInformationMessage(
                `Branch "${branchName}" created. Switch to it?`,
                'Switch',
                'Stay'
            );

            if (switchTo === 'Switch') {
                const info = await repo.getInfo();
                if (info) {
                    const url = `${info.repositoryRoot}/branches/${branchName}`;
                    await repo.switchBranch(url);
                    await extension.refreshAll();
                }
            }
        })
    );

    // Resolve: Accept Theirs
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.resolveTheirs', async (resource?: vscode.SourceControlResourceState) => {
            const repo = extension.getActiveRepository();
            if (!repo || !resource) {
                return;
            }
            const success = await repo.resolve(resource.resourceUri.fsPath, 'theirs-full');
            if (success) {
                await extension.refreshAll();
            } else {
                vscode.window.showErrorMessage('Failed to resolve conflict.');
            }
        })
    );

    // Resolve: Accept Mine
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.resolveMine', async (resource?: vscode.SourceControlResourceState) => {
            const repo = extension.getActiveRepository();
            if (!repo || !resource) {
                return;
            }
            const success = await repo.resolve(resource.resourceUri.fsPath, 'mine-full');
            if (success) {
                await extension.refreshAll();
            } else {
                vscode.window.showErrorMessage('Failed to resolve conflict.');
            }
        })
    );

    // Resolve: Mark as Resolved (use working copy as-is)
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.resolveWorking', async (resource?: vscode.SourceControlResourceState) => {
            const repo = extension.getActiveRepository();
            if (!repo || !resource) {
                return;
            }
            const success = await repo.resolve(resource.resourceUri.fsPath, 'working');
            if (success) {
                await extension.refreshAll();
            } else {
                vscode.window.showErrorMessage('Failed to resolve conflict.');
            }
        })
    );

    // Refresh Log
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.refreshLog', async () => {
            await extension.refreshAll();
        })
    );

    // Show SVN Info
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.showProperties', async (resource?: vscode.SourceControlResourceState | vscode.Uri) => {
            let uri: vscode.Uri | undefined;
            if (resource instanceof vscode.Uri) {
                uri = resource;
            } else if (resource?.resourceUri) {
                uri = resource.resourceUri;
            } else {
                uri = vscode.window.activeTextEditor?.document.uri;
            }

            if (!uri) {
                vscode.window.showWarningMessage('No file selected');
                return;
            }

            const repo = extension.getRepositoryForFile(uri.fsPath);
            if (!repo) {
                vscode.window.showWarningMessage('File is not in an SVN working copy');
                return;
            }

            // Opened through a content provider rather than as an untitled
            // document so the view is read-only and never appears unsaved.
            const label = path.relative(repo.root, uri.fsPath) || path.basename(repo.root);
            const doc = await vscode.workspace.openTextDocument(
                SvnPropertyContentProvider.uriFor(uri.fsPath, label)
            );
            await vscode.window.showTextDocument(doc, { preview: true });
        })
    );

    // Show Info
    context.subscriptions.push(
        vscode.commands.registerCommand('simplySvn.showInfo', async () => {
            const repo = extension.getActiveRepository();
            if (!repo) {
                vscode.window.showWarningMessage('No SVN repository found');
                return;
            }

            const info = await repo.getInfo();
            if (!info) {
                vscode.window.showWarningMessage('Failed to get SVN info');
                return;
            }

            const items = [
                `URL: ${info.url}`,
                `Repository Root: ${info.repositoryRoot}`,
                `Revision: ${info.revision}`,
                info.lastChangedAuthor ? `Last Author: ${info.lastChangedAuthor}` : '',
                info.lastChangedRev ? `Last Changed Rev: ${info.lastChangedRev}` : '',
                info.lastChangedDate ? `Last Changed Date: ${formatLocalDate(info.lastChangedDate)}` : '',
            ].filter(Boolean);

            vscode.window.showQuickPick(items, { title: 'SVN Info', canPickMany: false });
        })
    );
}

function formatLocalDate(dateStr: string): string {
    const d = new Date(dateStr);
    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

/**
 * Changed files of a changelist plus their newly added ancestor folders.
 * Folders can't join a changelist, yet svn refuses to commit a file whose
 * parent is not in the repository yet (E200009). `blocked` explains ancestors
 * whose commit would reach beyond the changelist or silently skip its files.
 */
function changelistCommitTargets(
    sourceControl: SvnSourceControl,
    root: string,
    name: string
): { files: string[]; dirs: string[]; blocked?: string; signature: string } {
    const files = sourceControl.getChangelistCommittablePaths(name);
    const dirs = new Set<string>();
    let blocked: string | undefined;
    for (const file of files) {
        // Includes root itself (a workspace folder can be an added subfolder);
        // the parent === dir check stops at a drive or UNC share root.
        for (let dir = path.dirname(file); dir.startsWith(root); ) {
            const entry = sourceControl.getEntry(dir);
            const rel = path.relative(root, dir) || '.';
            if (entry?.status === 'replaced' || (entry?.status === 'added' && entry.copied)) {
                blocked ??= `Folder '${rel}' is replaced or copied; committing it would include its whole subtree. Commit it separately.`;
            } else if (entry?.status === 'deleted') {
                blocked ??= `Folder '${rel}' is scheduled for deletion, which svn commits instead of the files in it. Commit the deletion separately.`;
            } else if (entry?.status === 'added') {
                dirs.add(dir);
            }
            const parent = path.dirname(dir);
            if (dir === root || parent === dir) {
                break;
            }
            dir = parent;
        }
    }
    const signature = [...dirs, ...files]
        .map(p => `${p}:${sourceControl.getStatus(p)}`)
        .sort()
        .join('\n');
    return { files, dirs: [...dirs].sort(), blocked, signature };
}

/**
 * Repo and paths for add/revert/delete, or undefined (after telling the user) when
 * the selection spans working copies or holds items the command must not touch.
 * A multi-selection can mix groups, and `svn delete --force` erases unversioned
 * and ignored files from disk without a trace.
 */
async function resolveTargets(
    extension: SvnExtension,
    resources: unknown[],
    command: 'add' | 'revert' | 'delete'
): Promise<{ repo: SvnRepository; paths: string[] } | undefined> {
    const paths = resourcePaths(resources);
    if (paths.length === 0) {
        return undefined;
    }
    const repo = extension.getRepositoryForFile(paths[0]);
    if (!repo) {
        return undefined;
    }
    if (paths.some(p => extension.getRepositoryForFile(p) !== repo)) {
        vscode.window.showWarningMessage('The selection spans several working copies; select files from one at a time.');
        return undefined;
    }

    // Files absent from status (unmodified or ignored) report undefined.
    const sourceControl = extension.getSourceControl(repo.root);
    const unversioned = paths.filter(p => sourceControl?.getStatus(p) === 'unversioned');
    let ok: boolean;
    if (command === 'add') {
        ok = unversioned.length === paths.length;
    } else if (command === 'revert') {
        ok = unversioned.length === 0;
    } else {
        ok = unversioned.length === 0 && (await repo.isVersioned(paths));
    }
    if (!ok) {
        const reason = command === 'add' ? 'already versioned' : 'not under version control';
        vscode.window.showWarningMessage(`Cannot ${command}: the selection includes files that are ${reason}.`);
        return undefined;
    }
    return { repo, paths };
}

/**
 * Paths for an SCM resource command. VSCode passes (clicked, selection[]); a
 * clicked item outside the selection arrives alone. From the palette there are
 * no args, so fall back to the active editor's file.
 */
function resourcePaths(args: unknown[]): string[] {
    const states = args.flat().filter(
        (a): a is vscode.SourceControlResourceState =>
            !!a && (a as vscode.SourceControlResourceState).resourceUri instanceof vscode.Uri
    );
    if (states.length > 0) {
        return [...new Set(states.map(s => s.resourceUri.fsPath))];
    }
    const editor = vscode.window.activeTextEditor;
    return editor ? [editor.document.uri.fsPath] : [];
}
