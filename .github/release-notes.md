## Upgrade

Your data stays, because it is in Docker volumes. Make a backup of them first: an older version cannot open the data of a newer one.

1. Replace your `docker-compose.yml` with the one below. Keep your `.env`.
2. To get exactly this version, write `GENREADY_VERSION={{VERSION}}` into `.env`. Without that line, Docker downloads the last release, never a release candidate.
3. Run in the same folder:

```bash
docker compose pull
docker compose up -d --wait --wait-timeout 300
```

A new copy needs only step 2, step 3 and the file.

The file `env.example` below lists all settings. None is needed. Copy the lines that you want into your own `.env`.
