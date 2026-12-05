# Cosmos Runtime 1.0

The runtime contract between Cosmos and installed applications.

- `app.json` sits at the root of every application bundle.
- `entry` points to the HTML document the session will load.
- Permissions are declared, not requested at runtime.
- Application storage is namespaced as `cosmos.app.<id>`.

This package has no executable payload. It exists so applications can declare a
compatible runtime dependency.
