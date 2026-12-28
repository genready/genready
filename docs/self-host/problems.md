# Fix a problem

Run these commands in the `genready` folder. The first one shows if the parts of GenReady run. The second one shows the last messages of the app:

```bash
docker compose ps -a
docker compose logs --tail 50 app
```

If `app` runs, this command checks the whole setup and says what to do:

```bash
docker compose exec app node dist/cli.js doctor
```

If `app` starts again and again, use this one:

```bash
docker compose run --rm app node dist/cli.js doctor
```

Then search this page for the text of your error. After each change in `.env`, start GenReady again:

```bash
docker compose up -d --wait --wait-timeout 300
```

- [Errors of Docker](#errors-of-docker)
- [GenReady cannot start](#genready-cannot-start)
- [Problems in the browser](#problems-in-the-browser)
- [Problems with a scan](#problems-with-a-scan)

## Errors of Docker

### Cannot connect to the Docker daemon

Docker is not running. On Windows, the text can also be "The system cannot find the file specified".

- macOS and Windows: open Docker Desktop and wait until it says that it runs.
- Linux: run `sudo systemctl start docker`.

### permission denied while trying to connect to the Docker daemon socket

Your Linux user may not use Docker. Put `sudo` before each `docker` command.

### no configuration file provided: not found

You are in the wrong folder. Go to the folder with `docker-compose.yml`, in most cases with `cd ~/genready`.

### env_file.0 must be a string

Your Docker Compose is too old. `docker compose version` must show 2.24 or higher. Update Docker.

### port is already allocated

The text can also be "address already in use". Another program uses port 3030. Give GenReady another port. On macOS and Linux:

```bash
echo "GENREADY_PORT=3031" >> .env
```

On Windows (PowerShell):

```powershell
Add-Content -Path .env -Value "GENREADY_PORT=3031" -Encoding ascii
```

Start GenReady again and open http://localhost:3031.

If the other program is a second copy of GenReady, that copy also needs its own `COMPOSE_PROJECT_NAME` in `.env`, for example `COMPOSE_PROJECT_NAME=genready2`. Without it, both copies use the same data.

### application not healthy after 5m0s

GenReady did not become ready in 5 minutes. The text can also say that a container "is unhealthy" or "exited". Read the reason:

```bash
docker compose logs --tail 50 app
```

A line that starts with "GenReady cannot start." names the problem. Look for it in [the next part](#genready-cannot-start). If there is no such line, check the memory.

### exited (137)

This text is in the column `STATUS` of `docker compose ps -a`. In most cases there was not enough memory, and the system stopped the program. GenReady needs 2 GB of free memory.

- macOS: in Docker Desktop, open "Settings", "Resources", "Advanced", and raise "Memory limit".
- Windows: Docker Desktop uses the memory settings of WSL. You change them in the file [`.wslconfig`](https://learn.microsoft.com/en-us/windows/wsl/wsl-config#wslconfig).
- All systems: close other programs, or let GenReady do one scan at a time. Write this line into `.env`:

  ```bash
  MAX_CONCURRENT_JOBS=1
  ```

### service "app" is not running

You used `docker compose exec` while GenReady was stopped. Start GenReady first.

## GenReady cannot start

The headings here are lines from `docker compose logs app`. In the log, "GenReady cannot start." stands before them.

### nothing answers at the host and port in DATABASE_URL

The database does not run. GenReady waits for it for 60 seconds, then stops and tries again. If the message comes again, look at the database:

```bash
docker compose ps -a db
docker compose logs --tail 50 db
```

The same steps help with "the server is still starting or does not accept connections now" and "the host name in DATABASE_URL is not known". If you use your own Postgres, check its host name and port.

### the server refused the user name or password in DATABASE_URL

The database keeps the password of its first start. You changed or added `POSTGRES_PASSWORD` in `.env` after that. Write the first password again, or delete the line if there was none at the first start. Your data stays.

To change the password, first tell the database. Then write the same password into `.env` and start GenReady again:

```bash
docker compose exec db psql -U genready -c "ALTER USER genready PASSWORD 'new-password'"
```

### the disk of the database is full

Make free space on the disk, then start GenReady again. To see how much space Docker uses, run `docker system df`.

### GenReady cannot check the certificate of the server

This is about your own Postgres. If your provider gives you a certificate file, make it available in the container and add `sslrootcert=/path/to/file` to `DATABASE_URL`.

### The database already has tables with names that GenReady uses

GenReady did not change anything. In most cases a restore was not complete, or GenReady started before the restore. Begin again with an empty database and follow [Restore a backup](backup.md#restore-a-backup) in the right order.

### The database was updated by a newer version of GenReady

You started an older version after an upgrade. GenReady did not change anything. Put the newer number into `GENREADY_VERSION` in `.env`, or delete that line and run `docker compose pull`. Then start GenReady again. To keep the older version, restore a backup from before the upgrade.

### APP_BASE_URL must start with http:// or https://

Write the complete address into `.env`, for example `APP_BASE_URL=https://genready.example.com`.

### APP_BASE_URL must be only http:// or https://, the host and the port

Delete the path behind the name. GenReady cannot run in a folder such as `example.com/genready`. Give it its own name, for example `genready.example.com`.

### TRUST_PROXY has a value that is not allowed

Delete the line with `TRUST_PROXY` in `.env`. Docker Compose then uses `1`, which is right with one proxy and without a proxy.

### with the secrets of this copy is damaged

Copy your [backup](backup.md) into the `genready` folder and name it `backup`. Then put the file back and start GenReady again:

```bash
docker compose cp backup/secrets/secrets.json app:/app/secrets/secrets.json
docker compose run --rm --no-deps --user root app chown node:node secrets/secrets.json
docker compose up -d --wait --wait-timeout 300
```

If you have no backup, delete the damaged file:

```bash
docker compose run --rm --no-deps app rm /app/secrets/secrets.json
```

Then start GenReady again. It makes a new file. Everyone must sign in again, and you must connect Google, Cloudflare and webhooks again.

### because it cannot write there

GenReady cannot write into its folder for secrets. This can happen after a restore. Give the folders to the user that runs GenReady, then start it again:

```bash
docker compose run --rm --no-deps --user root app chown -R node:node secrets data uploads attached_assets/uploads
```

## Problems in the browser

### The page is blank

The address in your browser and `APP_BASE_URL` are different. With an `https://` address in `APP_BASE_URL`, the page loads its files only over HTTPS, so http://localhost:3030 stays blank.

- On your own computer: delete the line `APP_BASE_URL` in `.env` and start GenReady again.
- On a server: open the `https://` address and not `localhost`.

If both are the same, reload the page without the cache: Ctrl+Shift+R, or Cmd+Shift+R on a Mac.

### I sign in, but the sign-in page comes back

This has the same reason as [the blank page](#the-page-is-blank). With an `https://` address in `APP_BASE_URL`, the browser keeps the session only over HTTPS.

### I lost my password

Put the email address of the account at the end of this command:

```bash
docker compose exec app node dist/cli.js reset-password you@example.com
```

You see a link. Open it in your browser and set a new password. The link works once and ends after 1 hour. The new password also signs you out everywhere and deletes the API keys of the account, so make new ones for your agents.

An admin who signed in with Google and has no password can use the same command to get one.

### No account has the email

Check the address for a typing error. The address must be the one that you used when you created the account.

### Sign-up is closed on this server

Only the first person can create an account. The admin can [open the sign-up](server.md#let-other-people-in) for a short time.

### Too many failed login attempts

Someone used a wrong password for this account 10 times. Wait until the time in the message ends, or set a new password with [the command above](#i-lost-my-password).

### Too many requests from this IP, please try again later.

One address sent more than 1,000 requests in 15 minutes. Wait 15 minutes. If this comes often on a server, all your visitors can have the same address for GenReady. See [The addresses of your visitors](server.md#the-addresses-of-your-visitors).

### Access denied

GenReady blocked the IP address after requests that looked like attacks. If it blocked you behind a proxy, the proxy does not send the address of each visitor. Write `DISABLE_IP_BLOCKING=true` into `.env` and start GenReady again.

### Error 400: redirect_uri_mismatch

This message comes from Google. The address of your copy is not in the Google client. Add it under "Authorized redirect URIs", exactly as in [Google sign-in](keys.md#google-sign-in) or [Search Console](keys.md#search-console). A change can need 5 minutes to a few hours.

### Not configured. See which key it needs

This feature needs a key. The link leads to the part about this key in [Keys](keys.md).

## Problems with a scan

### No AI text: this server has no AI key.

The report is complete without it. To get the text, [add a free Gemini key](keys.md#gemini), start GenReady again and scan the page again. If you added a key before, check that `.env` is next to `docker-compose.yml`.

### No AI text: the AI provider refused the key of this server.

The key is wrong or was deleted. Run `doctor` from the top of this page: it names the key. Write a new one into `.env`, start GenReady again and scan the page again.

### No AI text: the AI key of this server reached its limit.

Free plans have a limit for each minute and each day. With a Gemini key, GenReady waits and tries again after a limit per minute, but not longer than 90 seconds for each request. After a limit per day it does not try again.

Scan the page again after an hour. Before that, GenReady copies the last report of a page that did not change, to save requests and costs. A restart of GenReady ends this hour early. If the message comes back, try again the next day.

Did you choose a big Gemini model? Go back to `gemini-3.5-flash-lite`, because [big models have a much smaller free limit](keys.md#gemini). For a long scan of a site, use a paid key or another service.

### No AI text: the request to the AI provider failed.

The service had too much work, did not answer, or does not know the model. When Gemini says that it has too much work, GenReady tries up to 2 more times. Scan the page again after an hour. Before that, a page that did not change gets the same result, unless you restart GenReady. If you set `GEMINI_MODEL`, check the name of the model.

### resolves to private IP

GenReady does not scan `localhost` or addresses in your private network. The page must be on the public internet.

### refused our crawler

The site answered `GenReadyBot-SelfHosted` with HTTP 401, 402 or 403, so GenReady did not read the page. If it is your site, add it to your sites, then scan the page again. GenReady then asks one more time with the name of a desktop browser, and you get the full report if the site sends the page.

If the message names another site that the page redirects to, add that site and scan the final address.

### This website has bot protection that prevents automated analysis.

The site blocks automated programs. If it is your site, allow `GenReadyBot-SelfHosted` in your firewall or bot protection. AI bots can have the same problem on this site.

### Another account on this server already has this site.

In one copy, a site belongs to one account. The person who added it can share the reports, or delete the site so that you can add it.

## Ask for help

[Open an issue](https://github.com/genready/genready/issues). Add the output of `doctor`, which has no passwords or keys, and the number of your version:

```bash
docker compose exec app node -p "require('./package.json').version"
```

The output of `docker compose logs` can have email addresses and the addresses of your sites. Read it before you post it.
