# Codex Bridge 0.4.4 candidate

- Windows host-manager Stop now asks the owned bridge to shut down over an authenticated loopback request before using the existing force-stop fallback.
- Codex child termination is awaitable. Bridge shutdown waits for active child processes and the HTTP server before removing its isolated inference workspace.
- Added `node manage.cjs stop [target-directory]` for the same fixed local stop operation.
- The new `/shutdown` route requires the bridge bearer key and a loopback peer. It exposes no key, provider setting, or user prompt.
- Fixes Aide issue [#1128](https://github.com/skyelan1999/aide/issues/1128).

This is a source candidate. Release and marketplace publication status must be checked separately.
