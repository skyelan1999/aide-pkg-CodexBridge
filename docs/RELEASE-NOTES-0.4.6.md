# Codex Bridge 0.4.6

- Forward validated Codex input, output, cache and reasoning token counts in OpenAI-compatible responses.
- Interrupt pending Codex tool turns to collect usage before handing the requested tool to Aide. If usage is unavailable, Aide can continue with its estimate.
- Streaming clients receive usage only when they request `stream_options.include_usage`.
