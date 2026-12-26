# Upgrade GenReady

First [make a backup](backup.md). An older version cannot open the data of a newer one, so the backup is your only way back.

Then run these commands in the `genready` folder. On Windows, type `curl.exe` instead of `curl`:

```bash
curl -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml
docker compose pull
docker compose up -d --wait --wait-timeout 300
```

The first command replaces `docker-compose.yml`. Your file `.env` stays. The second one downloads the new images, and the third one starts them. Your accounts, reports and settings stay, because they are in Docker volumes.

When the last command ends without an error, the new version runs. To see its number:

```bash
docker compose exec app node -p "require('./package.json').version"
```

If you changed `docker-compose.yml` yourself, the first command deletes your changes. Move them to a file named `docker-compose.override.yml` first. Docker Compose reads both files, and an upgrade does not touch the second one.

## Stay on one version

Without a setting, `docker compose pull` gets the newest release. To choose a version, write its number into `.env`, without a `v`:

```bash
GENREADY_VERSION=1.2.3
```

You find the numbers on the [page with all releases](https://github.com/genready/genready/releases). To upgrade later, change the number, or delete the line, and run the commands from the top of this page.

## Go back to an older version

1. Write the old number into `.env`, for example `GENREADY_VERSION=1.2.3`.
2. Run the start command:

   ```bash
   docker compose up -d --wait --wait-timeout 300
   ```

3. If it ends without an error, you are done. The new version did not change the database.

If it ends with an error, look at the reason:

```bash
docker compose logs app
```

With the line "The database was updated by a newer version of GenReady. Nothing was changed.", the old version refuses to work with the newer data. You have two ways:

- Go forward again: put the newer number into `.env` and run the start command. You lose nothing.
- Go back to the backup from before the upgrade: [restore it](backup.md#restore-a-backup). You lose what you did after that backup.

## Free disk space

Docker keeps the old images. This command deletes all images that no container uses, also those of other programs:

```bash
docker image prune -a
```

Docker asks before it deletes them. Your data stays.
