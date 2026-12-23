# Codex Bridge 0.4.7

- Return all advertised dynamic tool calls received in a turn to Aide in order.
- Reject duplicate IDs, unknown tools, calls from another turn and handoffs above the call or argument size limits.
- Aide continues to execute and approve tools. Native Codex execution remains disabled.

Tracks [Aide #1314](https://github.com/skyelan1999/aide/issues/1314) and [PR #23](https://github.com/skyelan1999/aide-pkg-CodexBridge/pull/23).
