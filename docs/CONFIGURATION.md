# Configuration

ServiceMap is configured with environment variables. The Compose files read them from `.env` (start from [`.env.example`](../.env.example)). Services, dependencies, probes, maintenance windows and alert settings are managed in the UI or through a YAML/JSON configuration import.

Defaults below are the values the Compose files use. When the API runs outside Docker, `SERVICEMAP_AUTH_MODE` defaults to `disabled` and the database lives in `data/servicemap.db`.

## Core

| Variable | Default | Description |
| --- | --- | --- |
| `SERVICEMAP_PORT` | `1253` | Host port of the web UI. |
| `SERVICEMAP_WEBUI_HOST` | `localhost` | Host name used in the Unraid WebUI and icon labels. |
| `SERVICEMAP_DB` | `/data/servicemap.db` | SQLite database path inside the container. |

## Probes and retention

| Variable | Default | Description |
| --- | --- | --- |
| `SERVICEMAP_PROBE_INTERVAL` | `60` | Seconds between scheduled probe rounds. `0` disables scheduled probes. |
| `SERVICEMAP_PROBE_TIMEOUT` | `5` | Default probe timeout in seconds. |
| `SERVICEMAP_PROBE_RETRIES` | `1` | Default retries before a probe counts as failed. |
| `SERVICEMAP_PROBE_CONCURRENCY` | `10` | Maximum concurrent probes. |
| `SERVICEMAP_PROBE_HOST` | empty | Host address used to probe published Docker ports. Leave empty unless it is reachable from the container. |
| `SERVICEMAP_TLS_WARNING_DAYS` | `30` | Certificate expiry warning threshold. |
| `SERVICEMAP_FLAP_THRESHOLD` | `6` | State changes per window before a service counts as flapping. |
| `SERVICEMAP_RETENTION_DAYS` | `30` | Probe history retention. |
| `SERVICEMAP_EVENT_RETENTION_DAYS` | `90` | Event journal retention. |
| `SERVICEMAP_EVIDENCE_RETENTION_DAYS` | `7` | Health evidence retention. |
| `SERVICEMAP_INCIDENT_RETENTION_DAYS` | `365` | Retention of closed incidents with their timeline. `0` keeps them forever. |
| `SERVICEMAP_INCIDENT_EVIDENCE_GRACE_SECONDS` | `3600` | How long an incident stays open once nothing observes its root cause any more. After that it closes as "recovery not confirmed". |
| `SERVICEMAP_MAINTENANCE_INTERVAL_SECONDS` | `3600` | Interval of the retention and cleanup loop. |

Per-service interval, timeout and retry settings in the UI override the global defaults.

## Discovery and evidence providers

| Variable | Default | Description |
| --- | --- | --- |
| `SERVICEMAP_DOCKER_PROVIDER` | `socket` | `socket` reads the Docker API directly; `broker` uses a read-only inventory broker and never falls back to the socket. |
| `SERVICEMAP_DOCKER_HOST` | `unix:///var/run/docker.sock` | Docker endpoint for the socket provider. |
| `SERVICEMAP_DOCKER_BROKER_URL` | empty | Broker base URL (broker mode). |
| `SERVICEMAP_DOCKER_BROKER_TOKEN_FILE` | empty | File containing the broker bearer token (broker mode). |
| `SERVICEMAP_DISCOVERY_INTERVAL_SECONDS` | `0` | Automatic discovery interval. `0` means discovery only runs on request. |
| `SERVICEMAP_DISCOVERY_OBSERVATION_RUNS` | `10` | Number of discovery runs whose observations are kept. |
| `SERVICEMAP_OBSERVATION_INTERVAL_SECONDS` | `60` | Health-only Docker/AppOps observation cycle. It never changes the topology. `0` disables it. |
| `SERVICEMAP_APPOPS_URL` | empty | Optional AppOps inventory endpoint for application enrichment. |
| `SERVICEMAP_APPOPS_TOKEN_FILE` | empty | Optional file with a read-only AppOps bearer token. |

## Backups

| Variable | Default | Description |
| --- | --- | --- |
| `SERVICEMAP_BACKUP_INTERVAL_HOURS` | `24` | Age at which a new verified SQLite backup is written to `/data/backups`. A restart does not add an extra one. `0` disables them. |
| `SERVICEMAP_BACKUP_KEEP` | `14` | Number of recent backups kept, plus the newest one of each of that many days. |

Backups can also be created and restored from **Instellingen** in the UI.

## Access control

| Variable | Default | Description |
| --- | --- | --- |
| `SERVICEMAP_AUTH_MODE` | `token` | `token`: reads are open, changes need the admin token. `oidc`: bearer JWT with viewer/operator/admin roles. `disabled`: no authentication. |
| `SERVICEMAP_ADMIN_TOKEN_FILE` | `/data/admin-token` | Admin token file. It is generated on first start; a custom token must be at least 24 characters. |
| `SERVICEMAP_ALLOWED_HOSTS` | empty | Comma-separated `Host` allow-list against DNS rebinding. Empty accepts any host. `X-Forwarded-Host` is checked too; a proxy that rewrites `Host` needs that internal name in the list as well. |
| `SERVICEMAP_OIDC_ISSUER` | empty | OIDC issuer URL. |
| `SERVICEMAP_OIDC_AUDIENCE` | empty | Expected token audience. |
| `SERVICEMAP_OIDC_ROLE_CLAIMS` | `groups,roles` | Claims that carry roles or groups. |
| `SERVICEMAP_OIDC_VIEWER_GROUPS` | empty | Groups mapped to the viewer role. |
| `SERVICEMAP_OIDC_OPERATOR_GROUPS` | empty | Groups mapped to the operator role. |
| `SERVICEMAP_OIDC_ADMIN_GROUPS` | empty | Groups mapped to the admin role. |

OIDC protects the API only: the web UI has no login page of its own. Put a reverse proxy in front that signs users in and forwards their access token as `Authorization: Bearer`. For a normal installation, use `token`.

OIDC mode fails closed: the API refuses requests until issuer, audience and role mappings are complete. See [architecture](ARCHITECTURE.md#authorization) for the details.

## Demo

| Variable | Default | Description |
| --- | --- | --- |
| `SERVICEMAP_DEMO_ENABLED` | empty | Set to `1` to allow the synthetic Northstar demo. Only `compose.demo.yaml` enables it. |
