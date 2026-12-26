# Back up and restore GenReady

Run these commands in the `genready` folder. GenReady can stay on:

```bash
mkdir backup
docker compose exec db pg_dump -U genready -Fc -f /tmp/genready.dump genready
docker compose cp db:/tmp/genready.dump backup/genready.dump
docker compose cp app:/app/secrets backup/secrets
docker compose cp app:/app/data backup/data
docker compose cp app:/app/uploads backup/uploads
docker compose cp app:/app/attached_assets/uploads backup/pictures
cp docker-compose.yml backup/
cp .env backup/
```

Without a file `.env`, the last command shows an error, and you can ignore it. If you have a `docker-compose.override.yml`, copy it too.

The folder `backup` now has these parts:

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

   ```bash
   docker compose exec app node -p "require('./package.json').version"
   ```

2. Give the folder a name with the date, and copy it to another computer or disk. On Linux you can need `sudo` for this, because some files belong to another user. The commands above need a new folder `backup` each time.

> **Warning:** the backup has your keys, secrets and accounts. Keep it in a private place.

**Do not leave out `secrets`.** Without this file, GenReady cannot read the stored access to Google and Cloudflare or the secrets of your webhooks. Everyone must sign in again, and you must connect these services again.

## Restore a backup

A restore needs an empty database. The steps are the same on the old computer and on a new one.

**1. Make an empty place.**

On a new computer, install Docker, make a folder `genready` and open a terminal in it.

On the old computer, use the `genready` folder and remove the current data:

> **Warning:** the next command deletes all accounts and reports that are in GenReady now. Make a backup of them first if you can need them.

```bash
docker compose down -v
```

**2. Copy the folder `backup` into the `genready` folder. Then put your setup back:**

```bash
cp backup/docker-compose.yml .
cp backup/.env .
```

**3. Set the version.** Write the version of the backup into `.env`, for example `GENREADY_VERSION=1.2.3`. A newer version works too. An older one does not.

**4. Start only the database, and put the data in:**

```bash
docker compose up -d --wait db
docker compose cp backup/genready.dump db:/tmp/genready.dump
docker compose exec db pg_restore -U genready -d genready --exit-on-error /tmp/genready.dump
```

The last command shows nothing when it works. Do not start the app before this step. The app makes its own tables, and then the restore fails.

**5. Put the files back:**

```bash
docker compose create
docker compose cp backup/secrets/. app:/app/secrets
docker compose cp backup/data/. app:/app/data
docker compose cp backup/uploads/. app:/app/uploads
docker compose cp backup/pictures/. app:/app/attached_assets/uploads
docker compose run --rm --no-deps --user root app chown -R node:node secrets data uploads attached_assets/uploads
```

The last command gives the files to the user that runs GenReady. Without it, GenReady cannot read them.

**6. Start GenReady:**

```bash
docker compose up -d --wait --wait-timeout 300
```

Open GenReady and sign in with your old password. You see your old reports. If the address of GenReady is new, also change `APP_BASE_URL` in `.env`.

## If you use your own Postgres

The commands with `db` save the database that GenReady brings, not yours. Use the backup of your provider, or `pg_dump`. Save the whole database with the schemas `public` and `drizzle`. GenReady refuses a database that has only one of them.

You still need the other parts: `secrets`, `data`, `uploads`, `pictures` and `.env`.
