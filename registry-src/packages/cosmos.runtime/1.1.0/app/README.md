# Cosmos Runtime 1.1

The runtime contract between Cosmos and installed applications.

## 1.1 additions

- `window.lifecycle` emits `focus`, `blur`, `suspend`, and `resume`.
- `preferences` exposes a namespaced key/value store.
- Storage remains at `cosmos.app.<id>`.

This package has no executable payload. It exists so applications can declare a
compatible runtime dependency.
