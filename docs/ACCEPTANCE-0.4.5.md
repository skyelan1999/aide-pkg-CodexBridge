# Codex Bridge 0.4.5 candidate acceptance

## Evidence

- Synthetic regression on main a27321f reproduced native execution events being ignored and missing tool isolation flags.
- The candidate rejects native item events and retains declared Aide dynamic tool handoff.
- Node 24: 69 tests passed; Python release publisher tests passed.
- Go 1.26.12: `go test -race ./...` and `go vet ./...` passed.
- A live synthetic GPT-6 Luna max request returned the requested `read_file` tool call through the bridge. No user workspace or prompt was used.

The cross-platform CI result and release publication are tracked separately.
Aide issue: [#1296](https://github.com/skyelan1999/aide/issues/1296).
