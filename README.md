# UK Visa Sponsor Licence Verifier MCP

[![uk-visa-sponsor-licence-verifier-mcp MCP server](https://glama.ai/mcp/servers/JackPT79/uk-visa-sponsor-licence-verifier-mcp/badges/score.svg)](https://glama.ai/mcp/servers/JackPT79/uk-visa-sponsor-licence-verifier-mcp)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-jackpt79-uk-visa-sponsor-licence-verifier-mcp-71b1a68d/badge.svg)](https://www.tensorblock.co/mcp/servers/github-jackpt79-uk-visa-sponsor-licence-verifier-mcp-71b1a68d)


Verify whether any UK employer holds an active **UK Visa Sponsor Licence** directly from the official **GOV.UK Home Office Register of Licensed Sponsors (Workers)** — via **Apify Standby MCP**, **HTTP API**, local **stdio MCP**, or standard batch Actor runs.

Built for recruiters, job boards, immigration/HR teams, job-seeker AI agents, and compliance workflows that need instant, accurate answers to: *"Can this UK company sponsor a Skilled Worker or Scale-up visa right now?"*

---

## Key Features

- **Always-fresh official GOV.UK data** — Dynamically discovers and downloads the latest daily Home Office CSV (~140,000+ rows) straight from GOV.UK. Never relies on stale hardcoded links.
- **Smart UK company matching** — Normalizes case, punctuation, `&` / `and`, UK legal suffixes (`Limited`, `Ltd`, `PLC`, `LLP`, `UK`, `Group`, `Holdings`), trading-as aliases (`t/a Deliveroo`), and fuzzy typos, returning confidence scores and top candidate matches.
- **Multi-route grouping** — Consolidates duplicate rows per employer into a clean record showing all active routes (e.g., `Skilled Worker`, `Global Business Mobility`, `Scale-up`), A/B licence ratings, town/city, and county.
- **Three clean modes & MCP tools**:
  1. `verify_sponsor` (`mode: "check"`) — Check one or hundreds of UK companies in milliseconds.
  2. `search_sponsors` (`mode: "search"`) — Filter licensed sponsors by name text, town/city, county, visa route, or A/B rating.
  3. `register_changes` (`mode: "changes"`) — Diff today's Home Office register against a prior CSV URL or the last saved snapshot to track newly added, removed, or rating-changed sponsors.
- **MCP-native & Standby-ready** — Connect Claude Desktop, Cursor, Windsurf, or custom AI agents over Streamable HTTP (`/mcp`) or local stdio.

---

## Pricing (Pay-Per-Event)

Simple, transparent usage pricing with zero third-party provider fees:

| Event | Price | When charged |
| :--- | :--- | :--- |
| `company-check` | **$0.002** | Once per checked company in `check` mode, or once per `search` call |
| `change-row` | **$0.001** | Once per returned `added`, `removed`, or `changed` diff row in `changes` mode ($0 on baseline or no-change summary rows) |

---

## Quick Start: Connect via MCP

### Option 1: Hosted Apify Standby MCP (Streamable HTTP)

Point any MCP client that supports Streamable HTTP to:

```
https://nickatnite79--uk-visa-sponsor-licence-verifier-mcp.apify.actor/mcp
```

Example MCP client configuration (Cursor / Claude Desktop / custom agent):

```json
{
  "mcpServers": {
    "uk-visa-sponsor": {
      "url": "https://nickatnite79--uk-visa-sponsor-licence-verifier-mcp.apify.actor/mcp"
    }
  }
}
```

### Option 2: Local Stdio MCP (Node.js 24+)

Run directly over stdio with no Apify account required:

```json
{
  "mcpServers": {
    "uk-visa-sponsor": {
      "command": "node",
      "args": ["src/stdio.js"]
    }
  }
}
```

### Available MCP Tools

- `verify_sponsor` — Verify one or more company names (`companies` or `companyName`), with optional `town`, `county`, `route`, `rating`, `minConfidence`, and `maxMatches`.
- `search_sponsors` — Filter the live sponsor register by `query`, `town`, `county`, `route`, `rating`, and `limit` (up to 500).
- `register_changes` — Track `added`, `removed`, and `changed` sponsors against `previousRegisterCsvUrl` or the last saved snapshot.

---

## Standby HTTP API Endpoints

When running in Apify Standby mode, the server also exposes clean JSON endpoints:

- `GET /` — Service metadata and endpoint list
- `GET /health` — Health status and loaded register metadata
- `POST /check` — Verify one or more UK company names
- `POST /search` — Search licensed sponsors
- `POST /changes` — Compute register additions, removals, and changes
- `POST /mcp` — Streamable HTTP JSON-RPC 2.0 MCP endpoint

---

## Standard Actor Input Examples

### 1. Verify a list of UK companies (`check` mode — default)

```json
{
  "mode": "check",
  "companies": [
    "Monzo Bank Ltd",
    "Revolut Ltd",
    "Stripe Payments UK Ltd"
  ],
  "minConfidence": 0.72,
  "maxMatches": 3
}
```

### 2. Search Scale-up sponsors in London (`search` mode)

```json
{
  "mode": "search",
  "town": "London",
  "route": "Scale-up",
  "rating": "A rating",
  "limit": 25
}
```

### 3. Track daily register changes (`changes` mode)

```json
{
  "mode": "changes",
  "changeTypes": ["added", "removed", "changed"],
  "limit": 50
}
```

---

## Example Output

```json
{
  "mode": "check",
  "query": "Monzo Bank Ltd",
  "licensed": true,
  "status": "LICENSED",
  "confidence": 1,
  "organisationName": "Monzo Bank Ltd",
  "townCity": "London",
  "county": "",
  "typeAndRating": "Worker (A rating)",
  "primaryRoute": "Skilled Worker",
  "routes": [
    "Global Business Mobility: Senior or Specialist Worker",
    "Skilled Worker"
  ],
  "bestMatch": {
    "organisationName": "Monzo Bank Ltd",
    "townCity": "London",
    "county": "",
    "typeAndRating": "Worker (A rating)",
    "routes": [
      "Global Business Mobility: Senior or Specialist Worker",
      "Skilled Worker"
    ],
    "primaryRoute": "Skilled Worker",
    "rowCount": 3,
    "confidence": 1,
    "matchType": "exact"
  },
  "matches": [
    {
      "organisationName": "Monzo Bank Ltd",
      "townCity": "London",
      "county": "",
      "typeAndRating": "Worker (A rating)",
      "routes": [
        "Global Business Mobility: Senior or Specialist Worker",
        "Skilled Worker"
      ],
      "primaryRoute": "Skilled Worker",
      "rowCount": 3,
      "confidence": 1,
      "matchType": "exact"
    }
  ],
  "registerDate": "2026-12-24",
  "sourceUrl": "https://assets.publishing.service.gov.uk/media/.../SP_-_Worker_and_Temporary_Worker_Web_Register_-_2026-12-24.csv",
  "checkedAt": "2026-12-24T16:45:00.000Z"
}
```

---

## Frequently Asked Questions

**How often is the UK sponsor register updated?**
The UK Home Office typically publishes an updated CSV on GOV.UK on working days. This Actor dynamically discovers the newest file from the GOV.UK Content API (with automatic HTML fallback). In Standby mode, the parsed register is cached in memory for 6 hours and can be refreshed immediately by passing `"refreshRegister": true`.

**Why does a company appear with multiple routes?**
In the raw Home Office CSV, an employer that sponsors both `Skilled Worker` and `Global Business Mobility` appears on multiple rows. This Actor groups rows by employer and town/city so you get a single clean record with all active `routes`.

**What if I search "Monzo Bank Limited" when the register lists "Monzo Bank Ltd"?**
The matcher normalizes UK legal suffixes (`Limited`/`Ltd`, `PLC`, `LLP`, `UK`, `Group`, `Holdings`), punctuation, `&`/`and`, and `t/a` trading names automatically.

**What happens on the first run of `changes` mode?**
If no prior snapshot exists yet and you did not pass `previousRegisterCsvUrl`, the Actor saves today's register as the baseline snapshot and returns a clean `BASELINE_SAVED` record at $0 charge. Subsequent runs compare against that snapshot and return newly added, removed, and changed employers.

---

## Data Source & Licence Attribution

Contains public sector information licensed under the **Open Government Licence v3.0** — UK Home Office *Register of Licensed Sponsors: Workers* (`https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers`).
