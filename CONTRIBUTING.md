# Contributing to Simply SVN

Thank you for your interest in contributing! Here's how you can help.

## Prerequisites

- **Node.js 20+** with npm. On Linux, macOS and WSL, install it through
  [nvm](https://github.com/nvm-sh/nvm) (`nvm install --lts`); distro packages are often too old.
  On Windows, use the [official installer](https://nodejs.org/) or nvm-windows.
  On WSL, restart the VS Code server after installing Node (close all windows, run
  `wsl --shutdown`, reopen with `code .`), or F5's build task will not find npm.
- **SVN CLI** on your PATH, needed to try the extension (see README "Requirements").

## Getting Started

1. Fork the repository
2. Clone your fork: `git clone https://github.com/YOUR_USERNAME/simply-svn.git`
3. Install dependencies: `npm install`
4. Create a branch: `git checkout -b feature/your-feature`

## Development Workflow

```bash
# Start watch mode
npm run watch

# In VS Code, press F5 to launch Extension Development Host
```

There is no test suite. Before committing, run:

```bash
npm run compile   # typecheck only (tsc --noEmit); bundling is done by esbuild
npm run lint
```

then try the change in the Extension Development Host (F5).

## Code Style

- We use ESLint and Prettier
- Run `npm run lint:fix` before committing
- Run `npm run format` to format code

## Commit Messages

Use clear, descriptive commit messages:
- `feat: add branch switching support`
- `fix: resolve status refresh issue`
- `docs: update README`

## Pull Requests

1. Update documentation if needed
2. Ensure `npm run compile` and `npm run lint` pass
3. Keep changes focused and atomic
4. Reference any related issues

## Reporting Issues

When reporting bugs, please include:
- VS Code version
- Extension version
- SVN version (`svn --version`)
- Operating system
- Steps to reproduce

## Questions?

Feel free to open an issue for discussion!
