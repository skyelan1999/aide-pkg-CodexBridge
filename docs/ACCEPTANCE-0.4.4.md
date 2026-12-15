# Codex Bridge 0.4.4 candidate acceptance

## Reproduction and fix

Windows x64, Node 24.24.0, Codex CLI 0.171.0-alpha.13. One synthetic `BRIDGE_OK` completion through the bridge succeeded. The prior synchronous shutdown followed by immediate workspace removal reproduced `EPERM`. The fix awaits Codex child-tree termination, HTTP server closure, and then workspace cleanup. Windows host-manager Stop now requests this fixed loopback operation and retains force termination as a bounded fallback.

The loopback `/shutdown` endpoint uses the existing bridge bearer key and rejects non-loopback peers. The manager reads the key locally; it is not printed, returned, or added to provider settings.

## Verification

- `node scripts/build.cjs`: passed, exit 0.
- `python scripts/package-codex-bridge.py --out dist`: passed, exit 0. Candidate ZIP SHA-256: `05b37fd48380fe44fdc19ebbeec08af409d52392c0e95c291deb442fdd3b03e2`.
- Windows Node suite: 67 tests, 66 passed, 0 failed, 1 skipped; 5.383 seconds. Includes Windows npm-shim launch, child termination before working-directory removal, authenticated shutdown, manager stop request, JSON/SSE, and dynamic-tool handoff.
- `python -m unittest scripts.test_release_publish`: 4 passed.
- Docker Go verification: `go test -race ./...` passed; `go vet ./...` and Windows amd64 `go vet` passed; Windows amd64/arm64 test binaries cross-compiled; Windows amd64/arm64 manager executables cross-built.
- Live Codex Bridge check after the code changes: model catalog returned 9 entries and awaited shutdown completed. The single actual synthetic inference was used for the original reproduction; it returned `BRIDGE_OK` before the fix and was not repeated.

## Acceptance limits

- The new Windows-only Go host-manager integration test must still run in the Windows CI job; cross-compilation is not a substitute for that execution.
- Aide plugin-workbench UI acceptance was not run. This source candidate is not yet published, and the Aide main repository still pins the previous plugin version.
- No Volcano API key or user provider configuration was used or changed.
