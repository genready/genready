# Run GenReady on a server

**Create your account before you open GenReady to the internet.** The first person who signs up becomes the admin.

You need a server with Linux, 2 GB of free memory, a domain name such as `genready.example.com`, and Docker 28 or newer. With an older Docker, other computers in the network of the server can open port 3030. This command shows the version:

```bash
docker version --format '{{.Server.Version}}'
```

## 1. Start GenReady

On the server:

```bash
mkdir -p genready && cd genready && curl -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml && docker compose up -d --wait --wait-timeout 300
```

The command ends without an error when GenReady is ready. Only the server itself can open port 3030, so nobody else can sign up yet.

## 2. Create your account through SSH

On your own computer, put your own user and server in this command:

```bash
ssh -L 3030:127.0.0.1:3030 you@your-server
```

While this connection is open, http://localhost:3030 on your computer shows GenReady on the server. Create your account there. Use an email address that belongs to you.

If GenReady also runs on your own computer, stop that copy first, because both use the same port.

## 3. Set the address

Make a DNS record that points `genready.example.com` to the IP address of your server. Then write the address into the file `.env`, in the `genready` folder on the server:

```bash
echo "APP_BASE_URL=https://genready.example.com" >> .env
docker compose up -d --wait --wait-timeout 300
```

Use only `https://` and the name, without a path. From now on, use GenReady only at this address. On http://localhost:3030 you can see an empty page, or the sign-in does not work.

## 4. Add HTTPS with Caddy

Caddy is a web server that gets the certificate for HTTPS by itself. [Install Caddy](https://caddyserver.com/docs/install) on the server itself, not in a container. A container cannot reach port 3030 of the server.

Write this into `/etc/caddy/Caddyfile`:

```text
genready.example.com {
	reverse_proxy 127.0.0.1:3030
}
```

If the file has the example that comes with Caddy, delete the example first. Then load the file:

```bash
sudo systemctl reload caddy
```

Open the ports 80 and 443 in the firewall of the server. Do not open port 3030.

Open `https://genready.example.com`. You see the sign-in page, and you can sign in with the account from step 2.

If you added a Google or Cloudflare client before, change the redirect address there too. [Keys](keys.md) shows each address.

## Keep these settings

- **Do not change `127.0.0.1` in `docker-compose.yml`.** Without it, everyone can open port 3030 without HTTPS. A firewall such as `ufw` does not stop this, because Docker opens the port past it.
- **Give GenReady its own name.** Do not run another app on the same name with another port. Cookies do not look at the port, so the other app could read the session of your users.
- **Search engines do not list your copy.** Every answer tells them not to.

## The addresses of your visitors

GenReady limits how often one IP address can sign in or send requests. For that it must know the address of each visitor. Caddy sends it, so with one proxy you change nothing.

`TRUST_PROXY` is the number of proxies in front of GenReady. Docker Compose sets it to `1`.

- **Do not set a higher number than you have.** A visitor could then send a false address and get around the limits.
- **With a CDN in front of Caddy** there are two proxies. Set `TRUST_PROXY=2` in `.env`. Also tell Caddy to trust the addresses of the CDN, with [`trusted_proxies`](https://caddyserver.com/docs/caddyfile/options#trusted-proxies). Without that, all visitors seem to come from the CDN.
- **With another proxy than Caddy,** set it up to send the address of the visitor in the header `X-Forwarded-For`. Without this header, all visitors share one address and its limits. One attacker can then lock out all of you. If your proxy cannot send it, write `DISABLE_IP_BLOCKING=true` into `.env`. This stops only the block after an attack. You still share the limits for requests and sign-ins.

After a change in `.env`, run the start command again:

```bash
docker compose up -d --wait --wait-timeout 300
```

## Let other people in

Sign-up is closed after the first account. To open it, add this line to `.env` and run the start command:

```bash
SIGNUP_OPEN=1
```

Now everyone who can open the address can create an account. When your people have one, delete the line and run the start command again. The accounts stay.

Give an account only to people whom you trust with your network. Their scans run on your server and use your keys.

- Each person sees only their own sites and reports.
- Two people cannot add the same site. The second one sees "Another account on this server already has this site."
- Everyone with the link of a page report can read the report and its fix list, without an account.
- The report of a whole site is private until its owner clicks "Share", then "Create link".

## Use your own Postgres

You can skip this. GenReady brings its own database.

Make a new, empty Postgres database. Then write its address into `.env`, in single quotes:

```bash
DATABASE_URL='postgresql://user:password@db.example.com:5432/genready?sslmode=verify-full'
```

Keep `sslmode=verify-full` for a database on another computer. It encrypts the connection and checks that you talk to the right server. If the password has special characters such as `@` or `/`, write them in the form for a URL, for example `%40` for `@`.

Make a file `docker-compose.override.yml` next to `docker-compose.yml`:

```yaml
services:
  app:
    environment:
      DATABASE_URL: ${DATABASE_URL}
```

Put all your own changes in this file, because an upgrade can replace `docker-compose.yml`.

Run the start command. GenReady makes its tables in the new database and asks for the first account. It does not copy the data from the database that it used before. The container `db` still runs, but GenReady does not use it.
