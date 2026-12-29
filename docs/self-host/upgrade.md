# Upgrade GenReady

First [make a backup](backup.md). If the new version changes the database, the backup is your only way back.

Then run one command in the `genready` folder.

macOS and Linux:

<!-- test: upgrade -->

```bash
curl -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml && docker compose pull && docker compose up -d --wait --wait-timeout 300
```

Windows (PowerShell):

```powershell
curl.exe -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml; docker compose pull; docker compose up -d --wait --wait-timeout 300
```

It replaces `docker-compose.yml`, downloads the new images and starts them. Your file `.env` stays. Your accounts, reports and settings stay, because they are in Docker volumes.

When the command ends without an error, the new version runs. To see its number:

<!-- test: version -->

```bash
docker compose exec app node -p "require('./package.json').version"
```

If you changed `docker-compose.yml` yourself, this command deletes your changes. Move them to a file named `docker-compose.override.yml` first. Docker Compose reads both files, and an upgrade does not touch the second one.

## Stay on one version

Without a setting, `docker compose pull` gets the newest release. To choose a version, find its number on the [page with all releases](https://github.com/genready/genready/releases) and write it into `.env`, without a `v`:

```bash
GENREADY_VERSION=1.2.3
```

Then get the `docker-compose.yml` of the same version and start it. Put your number into the address, with the `v`.

macOS and Linux:

```bash
curl -fLO https://github.com/genready/genready/releases/download/v1.2.3/docker-compose.yml && docker compose pull && docker compose up -d --wait --wait-timeout 300
```

Windows (PowerShell):

```powershell
curl.exe -fLO https://github.com/genready/genready/releases/download/v1.2.3/docker-compose.yml; docker compose pull; docker compose up -d --wait --wait-timeout 300
```

To go back to the newest release, delete the line in `.env` and run the command from the top of this page.

## Go back to an older version

Do the steps of [Stay on one version](#stay-on-one-version) with the old number. If the command ends without an error, you are done: the new version did not change the database.

If it ends with an error, look at the reason:

```bash
docker compose logs app
```

With the line "The database was updated by a newer version of GenReady. Nothing was changed.", the old version refuses to work with the newer data. You have two ways:

- Go forward again: do the same steps with the newer number. You lose nothing.
- Go back to the backup from before the upgrade: [restore it](backup.md#restore-a-backup). You lose what you did after that backup.

## Free disk space

Docker keeps the old images. This command deletes all images that no container uses, also those of other programs:

```bash
docker image prune -a
```

Docker asks before it deletes them. Your data stays.
