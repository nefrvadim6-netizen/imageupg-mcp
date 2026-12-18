# imageupg-mcp

[![imageupg-mcp MCP server](https://glama.ai/mcp/servers/nefrvadim6-netizen/imageupg-mcp/badges/score.svg)](https://glama.ai/mcp/servers/nefrvadim6-netizen/imageupg-mcp)

An MCP server for [ImageUpg](https://www.imageupg.com). It lets Claude, Cursor and other MCP clients upscale images 2×, 4× or 8×.

It runs locally over stdio. It sends your image to the ImageUpg API and saves the result to disk.

## What you need

- Node.js 20 or newer.
- An ImageUpg account with API access. This is a separate plan; see [imageupg.com/#pricing](https://www.imageupg.com/#pricing).
- An API key. Create one at [imageupg.com/#api](https://www.imageupg.com/#api). The key is shown only once. Store it safely. You can revoke it on the same page.

## Install

### Claude Desktop

Add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "imageupg": {
      "command": "npx",
      "args": ["-y", "github:nefrvadim6-netizen/imageupg-mcp"],
      "env": { "IMAGEUPG_API_KEY": "iu_your_key" }
    }
  }
}
```

Restart Claude Desktop.

### Cursor

Add the same `imageupg` block to `~/.cursor/mcp.json`, under `mcpServers`.

### Claude Code

```sh
claude mcp add imageupg --env IMAGEUPG_API_KEY=iu_your_key -- npx -y github:nefrvadim6-netizen/imageupg-mcp
```

## Tools

### `upscale_image`

| Argument | Type | Notes |
|---|---|---|
| `image` | string | A local file path (JPG, PNG or WebP) or an https URL. |
| `scale` | 2, 4 or 8 | Default 2. |
| `output_path` | string, optional | Default: next to a local input, else the current folder. |

The tool returns the saved path and the result URL.

The input limit is about 2.5 MB. Resize larger files first.

### `get_balance`

Returns your plan and token balance.

## Prices

The API uses the same tokens and prices as the website:

| Scale | Tokens | Plan |
|---|---|---|
| 2× | 3 | any |
| 4× | 20 | Pro or higher |
| 8× | 25 | Pro or higher |

A failed render is not charged.

## Limits and errors

A key is limited to 10 renders and 120 other calls per minute.

| Error | Meaning |
|---|---|
| `missing_api_key` | `IMAGEUPG_API_KEY` is not set. |
| `invalid_api_key` | The key is wrong or was revoked. |
| `no_api_access` | API access is not active on the account. |
| `rate_limited` | Too many calls. Wait a minute. |
| HTTP 402 | Out of tokens. |
| HTTP 403 | The scale needs a higher plan. |

## Environment

| Variable | Required | Default |
|---|---|---|
| `IMAGEUPG_API_KEY` | yes | — |
| `IMAGEUPG_API_URL` | no | `https://imageup-backend.vercel.app/api/v1/enhance` |

## Build from source

```sh
npm install
npm run build
node dist/index.js
```

## License

MIT

## Glama

This server is listed on [Glama](https://glama.ai/mcp/servers/nefrvadim6-netizen/imageupg-mcp). There you can browse its tools, check its quality score and try it online with the [MCP Inspector](https://glama.ai/mcp/inspector) before you install it.
