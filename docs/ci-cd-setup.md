# CI/CD Setup

## Workflows

### `ci.yml` — Continuous Integration

Triggers on every push to `main` and every PR targeting `main`.

Runs the full quality gate across a **Node 18 / 20 / 22 matrix**:

| Step | Command |
|------|---------|
| Type check | `npm run typecheck` |
| Lint | `npm run lint` |
| Format check | `npm run format:check` |
| Build | `npm run build` |
| Test + coverage | `npm run test:coverage` |

Coverage reports are uploaded as artifacts (`coverage-node-<version>`) for each matrix leg.

---

### `publish.yml` — npm Publish

Triggers when a version tag (`v*.*.*`) is pushed. It installs, builds, tests and runs `npm publish` on Node 24.

There is no npm token. npm trusts this workflow through OIDC and adds provenance by itself. The trust is set on npmjs.com → package **Settings** → **Trusted publishing**:

| Field | Value |
|--------|----------------|
| Organization or user | `alikhangholi` |
| Repository | `iran-sms` |
| Workflow filename | `publish.yml` |
| Allowed actions | `npm publish` |

---

## Release workflow

```bash
# 1. Bump the version in package.json and add a CHANGELOG.md entry, then commit
git push origin main

# 2. When CI is green, tag the same version
git tag vX.Y.Z
git push origin vX.Y.Z
```

## Artifacts

| Artifact | Retention | Contents |
|----------|-----------|---------|
| `coverage-node-18` | 90 days (default) | Istanbul/V8 coverage report |
| `coverage-node-20` | 90 days | Istanbul/V8 coverage report |
| `coverage-node-22` | 90 days | Istanbul/V8 coverage report |
