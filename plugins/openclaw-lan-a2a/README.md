# OpenClaw LAN A2A Gateway Plugin

OpenClaw plugin that exposes tools for the standard LAN A2A Gateway API.

## Tools

- `a2a_list_agents`
- `a2a_send_task`
- `a2a_get_task`
- `a2a_cancel_task`

Compatibility aliases:

- `a2a_list_peers`
- `a2a_send_message`

## Config

```json
{
  "plugins": {
    "entries": {
      "lan-a2a": {
        "enabled": true,
        "config": {
          "gatewayUrl": "http://127.0.0.1:19789",
          "tokenEnv": "LAN_A2A_TOKEN"
        }
      }
    }
  }
}
```
