# Contributing Guidelines

## Issue Tracking

Every branch and commit must be linked to an issue in our GitLab issue tracker.

## Branching

Create a new branch for each task you work on. Use a category prefix, the issue number, and a short description:

| Format                                    | Example                                  |
| ----------------------------------------- | ---------------------------------------- |
| `[category]/ISSUE-[number]-[description]` | `feat/ISSUE-123-add-whisper-integration` |
|                                           | `ui/ISSUE-45-add-button`                 |

Categories to use:

- `feat/` - New features or enhancements
- `fix/` - Bug fixes
- `ui/` - User interface changes and improvements
- `refactor/` - Refactoring
- `chore/` - Maintenance tasks, dependency updates

## Commit Message Format

Use one of the following prefixes in your commit messages to keep the history clean:

| Prefix      | Purpose                                    | Example                                               |
| ----------- | ------------------------------------------ | ----------------------------------------------------- |
| `feat:`     | New feature or functionality               | `feat: add automatic speaker detection`               |
| `fix:`      | Bug fixes                                  | `fix: resolve english link accuracy`                  |
| `ui:`       | User interface changes and improvements    | `ui: improve responsive design for mobile devices`    |
| `refactor:` | refactoring                                | `refactor: optimize misspelling processing algorithm` |
| `chore:`    | Maintenance, build tasks, no logic changes | `chore: update dependencies`                          |

End the subject with the issue number, e.g. `feat: add login route (#7)`, so every commit links to its issue.

Merge requests are not squashed, so every commit of a branch lands in `develop` as it is. semantic-release reads all of them to choose the next version: `feat:` makes a minor release, `fix:` a patch release, and a `BREAKING CHANGE:` footer a major one; `ui:`, `refactor:` and `chore:` alone release nothing. Pick the prefix for what the commit itself changes: a commit that only touches tests is `chore:`, even on a `feat/` branch.

commitlint checks the title and every commit of each merge request into `develop` (merge commits are skipped). If a commit fails, reword it (`git commit --amend` for the last one, `git rebase -i` for an older one) and push with `git push --force-with-lease`. After fixing only the title, run a new pipeline from the MR.

## Coding Conventions

### Formatting and lint rules

- **Prettier** formats the code: single quotes, 2-space indentation (`.prettierrc.json`). Run `npm run format` before committing.
- **ESLint** uses the recommended rules (`eslint.config.js`), with Node.js and Mocha globals. `npm run lint` must pass with no errors before you push.
- Don't disable a lint rule inline without a comment explaining why.

### Code

- JavaScript ES modules (`import` / `export`), on Node.js LTS.
- `src/server.js` exports `createApp()`; `index.js` only starts the server. New routes are added to the app built by `createApp()`, never to `index.js`.
- `openapi/spec.yaml` comes first: change the contract, get it reviewed, then implement.
- Never do arithmetic on amounts in JavaScript: sums and balances are computed in SQL on `NUMERIC` values (NFR-DAT-01).
- Every database query is scoped to the caller's user id (NFR-SEC-03).
- Configuration comes from environment variables. Add each new one to `.env.example` and `user-manual.md`.

### Tests

- Tests live in `test/` and run with Mocha (`npm test`).
- Name each test after the requirement it checks, e.g. `FR-CAT-02 deleting a category in use answers 409`.
- HTTP tests use Supertest on `createApp()`, without opening a port.
- Check coverage with `npm run coverage`: at least 80 % of lines overall and 90 % on domain code.

### Documentation

- Don't edit `CHANGELOG.md`: semantic-release writes it from the `feat:` and `fix:` commits.
- Add any deliberate shortcut or known inconsistency to `docs/technical-debt.md`.

## Security & Secrets

- **Never commit API keys, passwords, tokens, or `.env` files.**
- Make sure `.gitignore` covers `.env` and any other local secret files before your first commit.
- If a secret is committed by accident, tell the team and revoke it right away. Deleting it in a later commit does not remove it from the Git history.

## Merge Requests

- Always submit a Merge Request for review.
- Keep MRs focused and as small as possible.
- Link the issue in the MR description (e.g. `Closes #123`).
- For `ui/` branches, include "Before" and "After" screenshots in the MR description.
- CI checks must pass before an MR can be merged.
- Document any new environment variables or architectural changes in `user-manual.md` within the same MR.

## Releases

Follow [Releasing a version](user-manual.md#releasing-a-version) in the user manual. semantic-release (configured under `release` in `package.json`) picks the version from the commits, so nothing is bumped or tagged by hand. Only maintainers can create `v*` tags (Settings > Repository > Protected tags).

## Branch Hygiene

- Before opening an MR, pull the latest target branch and resolve any conflicts locally (`git pull origin <target-branch>`).
- Delete your branch once it is merged.

## Before You Push

Before submitting your code, make sure to follow the checklist:

- [ ] App runs without errors
- [ ] Feature/fix has been tested
- [ ] Code is properly formatted
- [ ] No unrelated changes included
- [ ] `user-manual.md` updated if you added environment variables or changed the architecture
