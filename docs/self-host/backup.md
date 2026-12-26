# Back up and restore GenReady

Run these commands in the `genready` folder, all in the same terminal. GenReady can stay on.

**1. Write the database into one file.** The command shows nothing when it works:

<!-- test: dump -->

```bash
docker compose exec db pg_dump -U genready -Fc -f /tmp/genready.dump genready
```

**2. Make a new folder.** Its name has the date and the time, so two backups never mix.

macOS and Linux:

<!-- test: folder -->

```bash
NOW=$(date +%Y-%m-%d-%H%M)
mkdir "backup-$NOW"
```

Windows (PowerShell):

```powershell
$NOW = Get-Date -Format "yyyy-MM-dd-HHmm"
mkdir "backup-$NOW"
```

**3. Copy everything into it:**

<!-- test: copy -->

```bash
docker compose cp db:/tmp/genready.dump "backup-$NOW/genready.dump"
docker compose cp app:/app/secrets "backup-$NOW/secrets"
docker compose cp app:/app/data "backup-$NOW/data"
docker compose cp app:/app/uploads "backup-$NOW/uploads"
docker compose cp app:/app/attached_assets/uploads "backup-$NOW/pictures"
cp docker-compose*.yml "backup-$NOW/"
cp .env "backup-$NOW/"
```

Without a file `.env`, the last command shows an error, and you can ignore it. In a new terminal, begin again with step 1.

**4. Check the file of the database:**

<!-- test: look -->

```bash
docker compose exec db rm -f /tmp/check.dump
docker compose cp "backup-$NOW/genready.dump" db:/tmp/check.dump
docker compose exec db pg_restore -l /tmp/check.dump
```

You see a long list. Near the top is "Archive created at" with the time of this backup. The time is in UTC. Further down are names such as `users` and `domains`. If you see an error, the backup is not good: begin again with step 1.

The folder now has these parts:

| Part                         | What it is                                                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `genready.dump`              | The database: accounts, sites, reports.                                                                          |
| `secrets`                    | The file `secrets.json`. It signs the sessions and unlocks the stored access to Google, Cloudflare and webhooks. |
| `data`                       | The settings of the admin.                                                                                       |
| `uploads`                    | The screenshots of scanned pages.                                                                                |
| `pictures`                   | Profile pictures and logos.                                                                                      |
| `docker-compose.yml`, `.env` | Your setup, with your keys.                                                                                      |

Now do these two things:

1. Write down the version. You need it for a restore:

   <!-- test: version -->

   ```bash
   docker compose exec app node -p "require('./package.json').version"
   ```

2. Copy the folder to another computer or disk. On Linux you can need `sudo` for this, because some files belong to another user.

> **Warning:** the backup has your keys, secrets and accounts. Keep it in a private place.

**Do not leave out `secrets`.** Without this file, GenReady cannot read the stored access to Google and Cloudflare or the secrets of your webhooks. Everyone must sign in again, and you must connect these services again.

## Restore a backup

A restore needs an empty database. The steps are the same on the old computer and on a new one.

**1. Copy your backup into the `genready` folder and name it `backup`.** On a new computer, first install Docker and make the folder `genready`. Open a terminal in it. If a folder `backup` is there already, rename that one first.

**2. Only on the old computer: check the backup, then remove the current data.**

<!-- test: look-again -->

```bash
ls backup/secrets
docker compose exec db rm -f /tmp/check.dump
docker compose cp backup/genready.dump db:/tmp/check.dump
docker compose exec db pg_restore -l /tmp/check.dump
```

You must see `secrets.json`, then "Archive created at" with the time of your backup and a long list. Go on only if you see all of it.

> **Warning:** the next command deletes all accounts and reports that are in GenReady now. Make a backup of them first if you can need them.

<!-- test: remove -->

```bash
docker compose down -v
```

**3. Put your setup back:**

<!-- test: setup -->

```bash
cp backup/docker-compose*.yml .
cp backup/.env .
```

**4. Set the version.** Write the version of the backup into `.env`, for example `GENREADY_VERSION=1.2.3`. A newer version works too. An older one does not.

**5. Start only the database, and put the data in:**

<!-- test: database -->

```bash
docker compose up -d --wait db
docker compose cp backup/genready.dump db:/tmp/genready.dump
docker compose exec db pg_restore -U genready -d genready --exit-on-error /tmp/genready.dump
```

The last command shows nothing when it works. Do not start the app before this step. The app makes its own tables, and then the restore fails.

**6. Put the files back:**

<!-- test: files -->

```bash
docker compose create
docker compose cp backup/secrets/. app:/app/secrets
docker compose cp backup/data/. app:/app/data
docker compose cp backup/uploads/. app:/app/uploads
docker compose cp backup/pictures/. app:/app/attached_assets/uploads
docker compose run --rm --no-deps --user root app chown -R node:node secrets data uploads attached_assets/uploads
```

The last command gives the files to the user that runs GenReady. Without it, GenReady cannot read them.

**7. Start GenReady:**

<!-- test: start -->

```bash
docker compose up -d --wait --wait-timeout 300
```

Open GenReady and sign in with your old password. You see your old reports. If the address of GenReady is new, also change `APP_BASE_URL` in `.env`.

## If you use your own Postgres

The commands with `db` save the database that GenReady brings, not yours. Use the backup of your provider, or `pg_dump`. Save the whole database with the schemas `public` and `drizzle`. GenReady refuses a database that has only one of them.

You still need the other parts: `secrets`, `data`, `uploads`, `pictures` and `.env`.
