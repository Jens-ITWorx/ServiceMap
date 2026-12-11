# Deployment options

All variants store their state in a single SQLite database under `/data`. Back up that volume or directory; it also holds the admin token and the automatic backups.

| File | Shape | Discovery | Use it for |
| --- | --- | --- | --- |
| `compose.yaml` | API + nginx frontend, `./data` bind | none | A plain installation without Docker discovery |
| `docker-compose.yml` → `docker-compose.socket.yml` | Single container (`Dockerfile.unraid`), named volume | Read-only Docker socket | Unraid and single-host Docker setups |
| `docker-compose.broker.yml` | Single container, named volume | Read-only inventory broker, no socket | Hosts where the container must not see the Docker socket |
| `compose.demo.yaml` | Single container, loopback only, read-only root | none | The synthetic Northstar demo |

## Standard (`compose.yaml`)

```sh
cp .env.example .env
docker compose -f compose.yaml up -d --build
```

The UI listens on `SERVICEMAP_PORT` (default 1253). Read the admin token with `docker compose -f compose.yaml exec backend cat /data/admin-token`.

## Single container with Docker discovery

```sh
cp .env.example .env
docker compose -f docker-compose.yml up -d --build
```

Always pass `-f docker-compose.yml`: without it Docker Compose picks `compose.yaml`. `docker-compose.yml` includes `docker-compose.socket.yml` by default. Set `SERVICEMAP_DEPLOYMENT_COMPOSE` to include a different file. The container mounts `/var/run/docker.sock` read-only. A read-only mount still exposes the full Docker read API, including container environment variables, so only use it on a host you trust ServiceMap with.

Read the admin token with `docker exec servicemap cat /data/admin-token`.

An Unraid Docker template is provided in [`unraid/my-servicemap.xml`](../unraid/my-servicemap.xml).

## Socketless broker

`docker-compose.broker.yml` forces `SERVICEMAP_DOCKER_PROVIDER=broker` and contains no Docker socket mount. It needs an existing read-only inventory broker that exposes a ServiceMap-scoped identity.

Set in `.env`:

| Variable | Purpose |
| --- | --- |
| `SERVICEMAP_DOCKER_BROKER_URL` | Broker base URL reachable on the shared network |
| `SERVICEMAP_DOCKER_BROKER_NETWORK` | Existing external Docker network shared with the broker |
| `SERVICEMAP_DOCKER_BROKER_TOKEN_HOST_DIRECTORY` | Host directory that contains only `servicemap-docker-broker.token` |
| `SERVICEMAP_BROKER_TOKEN_GID` | Group ID that may read the token file |

The directory is mounted read-only. The token issuer should replace the file atomically when it renews the token. Validate the rendered configuration before starting:

```sh
docker compose -f docker-compose.broker.yml config
docker compose -f docker-compose.broker.yml up -d --build
```

Compare the broker inventory with your current discovery scope before switching. Broker mode fails closed: if the broker is unavailable, discovery reports an error instead of falling back to the socket.

## Optional AppOps enrichment

Set `SERVICEMAP_APPOPS_URL` (and optionally `SERVICEMAP_APPOPS_TOKEN_FILE`) to add application-level evidence from an AppOps inventory. This evidence describes applications; it never decides the health of individual components.

## Notifications

Incident alerts are sent through [ntfy](https://ntfy.sh). Configure the server, topic, access token, delay and minimum severity under **Instellingen** in the UI and use the test button to check delivery.

## Upgrades

Pull the new source, then rebuild and restart with the same Compose file you installed with:

```sh
git pull
docker compose -f compose.yaml up -d --build   # or -f docker-compose.yml / -f docker-compose.broker.yml
```

Database migrations run automatically on start-up. Take a backup from **Instellingen** (or copy the data volume) before upgrading.
