# Standing Autonomous Goals

Write standing instructions here for HAN's periodic Heartbeat loop (`autonomous.heartbeat` in `config.json`).
When heartbeat is enabled, HAN reviews these goals periodically using its built-in tools and connected MCP servers.

## Rules
- Only act when a condition below actually needs attention.
- Use `memory_search` to avoid repeating work already completed recently.
- Use `memory_save` to record important findings or completed actions.
- If nothing needs attention, reply with `HEARTBEAT_OK`.

## Example Goals (edit or replace with your own)
- Monitor local workspace/project health and notify if critical errors appear.
- Check connected MCP tools (e.g., GitHub, Calendar, Database) for overdue tasks and send a concise summary.
