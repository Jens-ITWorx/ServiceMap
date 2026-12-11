# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through [GitHub security advisories](https://github.com/Jens-ITWorx/ServiceMap/security/advisories/new) instead of opening a public issue. Include the affected version, a description and, if possible, steps to reproduce. You can expect an initial response within a week.

## Supported versions

Only the latest release receives fixes.

## Deployment guidance

ServiceMap is designed for a trusted network.

- Reads are anonymous in the default `token` mode. Do not expose the UI directly to the internet; put it behind a reverse proxy with authentication, or use `oidc` mode.
- Treat `/data/admin-token` and the backups in `/data/backups` as secrets. Backups contain the ntfy access token.
- A Docker socket mount, even read-only, gives access to the full Docker read API. Prefer the socketless broker deployment where possible.
- Set `SERVICEMAP_ALLOWED_HOSTS` when the UI is reachable under known host names.

See [architecture](docs/ARCHITECTURE.md#authorization) for the authorization model and the HTTP security headers.
