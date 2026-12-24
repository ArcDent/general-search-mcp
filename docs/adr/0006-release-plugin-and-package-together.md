---
status: accepted
---

# One tag releases the npm package and the plugin

A `v*` tag publishes `@arcdent/gsearch` to npm and `gsearch-web.zip` to a GitHub Release
under the same version, and the bundled server inside the zip is pinned to that version.
The marketplace manifest points at the latest Release instead of a path in the repository,
so work on `main` that was never released cannot reach users.

`main` and the tag are pushed together, and the tag starts the workflow. The Release stays a
draft until npm has accepted the package, so a failed release leaves the plugin at the
previous version. npm is the exception: a release that fails after publishing there has
already reached `npx` users, and a rerun completes the rest.

## Considered Options

- **Separate versions and tags for the plugin:** avoids npm releases without changes, but
  one person would have to track which plugin works with which server.
- **A local script that pushes `main` only after the release succeeds:** keeps the README at
  the previous version too, but it is one more thing to maintain, and the workflow already
  runs every test before it publishes.
- **A button in GitHub Actions:** needs write access to create the tag and can start from
  the wrong branch.

## Consequences

- Every Release must carry `gsearch-web.zip`; one made by hand without it breaks installs.
- Until the first Release with the zip succeeds, the plugin cannot be installed.
