# Install GenReady on your computer

GenReady runs in Docker, a program that downloads apps and runs them separately from the rest of your computer. Each part of GenReady runs in its own "container". You do not need git, Node.js or an API key.

Your copy has the features of the paid Pro plan, without the plan limits. The limits that protect your computer stay, for example 5,000 pages in one site scan, 10 re-scans of a site in a day, and 10 PDF files in an hour. Team seats, client logins, client reports and PDF reports with your own logo (white-label) are only in GenReady Cloud.

## What you need

- 2 GB of free memory.
- 5 GB of free disk space. The images, which are the downloaded parts of GenReady, use about 2.5 GB on disk. An upgrade needs space for the old and the new version.
- Docker. You install it once, like any other app. It does not go into the GenReady folder, which you make later on this page. On Windows and macOS you use Docker Desktop, which needs a computer with at least 8 GB of memory on Windows, or 4 GB on a Mac.

Now open a terminal: the app "Terminal" on macOS, or "PowerShell" from the Start menu on Windows. Check that Docker runs:

<!-- test: check-docker -->

```bash
docker version
docker compose version
```

The first command shows a part named `Client` and a part named `Server`. The second shows one version number, which must be 2.24 or higher. If you see something else:

- `docker` is not found or not recognized: [install Docker](#install-docker). If you installed it a moment ago, open a new terminal.
- `permission denied` on Linux: put `sudo` before each `docker` command on this page.
- There is no `Server` part, or you see `failed to connect to the docker API`: Docker is not running. Open Docker Desktop and wait until it says that the engine runs. On Linux, run `sudo systemctl start docker`.
- `compose` is not known on Linux: [install the Compose plugin](https://docs.docker.com/compose/install/linux/).
- The version of Compose is lower than 2.24: update Docker.

### Install Docker

Skip this part if the check above works.

Windows (PowerShell):

```powershell
winget install -e --id Docker.DockerDesktop
```

macOS, with [Homebrew](https://brew.sh):

```bash
brew install --cask docker-desktop
```

Linux, with the [install script from Docker](https://docs.docker.com/engine/install/ubuntu/#install-using-the-convenience-script):

```bash
curl -fsSL https://get.docker.com -o get-docker.sh && sudo sh get-docker.sh
```

If the command does not work, install Docker from its website: [Docker Desktop](https://docs.docker.com/get-docker/desktop/) for Windows and macOS, or [Docker Engine](https://docs.docker.com/engine/install/) for Linux.

On Windows and macOS, open Docker Desktop, accept the agreement, and wait until it says that the engine runs. Docker Desktop can ask you to sign in. You can skip this. On Windows, restart the computer if the installer asks for it.

**The engine does not start on Windows?** Docker needs WSL, a part of Windows that is not always there. Right-click PowerShell in the Start menu, choose "Run as administrator", and run:

```powershell
wsl --install --no-distribution; wsl --update
```

Restart the computer and open Docker Desktop again. If the engine still does not start, look in the Task Manager under "Performance" and "CPU". When "Virtualization" is "Disabled", [turn it on](https://support.microsoft.com/en-us/windows/enable-virtualization-on-windows-c5578302-6e43-4b4b-a449-8ced115f58e1).

Then open a new terminal and run the check again.

## Start GenReady

**1. Make a folder and download one file.**

The folder can be anywhere on your computer.

macOS and Linux:

<!-- test: download -->

```bash
mkdir -p genready && cd genready && curl -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml
```

Windows (PowerShell):

```powershell
mkdir genready; cd genready; curl.exe -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml
```

You see a short progress table. The folder `genready` now has the file `docker-compose.yml`, which tells Docker what to start.

Run all the next commands in this folder. If you open a new terminal later, go back to the folder first. In most cases that is `cd ~/genready`. If you made it in another place, use that path.

**2. Start it.**

<!-- test: start -->

```bash
docker compose up -d --wait --wait-timeout 300
```

The first time, Docker downloads about 630 MB. With a slow connection, this takes some minutes. After the download, GenReady starts in less than a minute. The command waits until GenReady is ready. When you can type again and see no error, it runs in the background.

**3. Create your account.**

Open http://localhost:3030 in your browser. Only your own computer can open this address. (With Docker older than 28.0.0 on Linux, other computers in your local network can open it too.) You see a form for the first account, with a username, an email address and a password. The password needs at least 8 characters, with a capital letter, a small letter, a number and a special character such as `!`.

Keep the password in a safe place, because your copy cannot send you an email to reset it. This first account is the admin. After it, sign-up closes and nobody else can create an account.

**4. Scan a page.**

Enter the address of a public web page and start the scan. When it is finished, you see a report with a score and a list of things to fix. GenReady cannot scan pages on `localhost` or in your private network.

**5. Come back later.**

Open the same address (3030, or 3031 if you changed the port) and sign in. If the page does not open, check that Docker is running, then run the start command in the `genready` folder.

### If something does not work

Look at the containers:

<!-- test: status -->

```bash
docker compose ps -a
```

In the table, the column `SERVICE` has the names `app`, `db` and `extractor`, and the column `STATUS` shows how each one is doing. GenReady is ready when `app` is `healthy`. If it is not, read its messages:

<!-- test: messages -->

```bash
docker compose logs app
```

The reason is usually in the last lines.

Two errors have a quick fix:

- `no configuration file provided`: you are in the wrong folder. Go to the `genready` folder.
- An error that names port 3030: another program uses this port. Give GenReady another one with the command below, run the start command again, and open http://localhost:3031.

macOS and Linux:

```bash
echo "GENREADY_PORT=3031" >> .env
```

Windows (PowerShell):

```powershell
Add-Content -Path .env -Value "GENREADY_PORT=3031" -Encoding ascii
```

When `app` runs, GenReady can also check its own setup:

<!-- test: doctor -->

```bash
docker compose exec app node dist/cli.js doctor
```

It lists what works, what is missing and what to do next. The list has no passwords or keys, so you can post it when you ask for help. For other errors, see [Fix a problem](problems.md).

## Add a free Gemini key

You can skip this part. A scan without a key gives you a real report. With a key from Google Gemini, the report also has a short description of the page, written by AI, and GenReady is better at finding the page type (for example, article or product page). The key can change the score, because the page type decides which checks count. In our test of 22 pages, the score of 20 pages changed by 2 points or less. The other two changed by 6 and 9 points.

With a key, GenReady sends text from the pages you scan to Google. On the free tier, Google may use that text to improve its products. Do not use a free key for pages with private content.

**1. Get a key.** Go to [Google AI Studio](https://aistudio.google.com/apikey), sign in with a Google account, and create an API key. Copy it.

**2. Save the key in a file named `.env`,** in the `genready` folder. Put your own key in place of `your-key`.

macOS and Linux:

```bash
echo "GEMINI_API_KEY=your-key" >> .env
```

Windows (PowerShell):

```powershell
Add-Content -Path .env -Value "GEMINI_API_KEY=your-key" -Encoding ascii
```

You see no message. That is correct. To fix a mistake or change a value later, open `.env` in a text editor: `open -e .env` on macOS, `notepad .env` on Windows, `nano .env` on Linux.

**3. Start GenReady again.** Your account and reports stay.

```bash
docker compose up -d --wait --wait-timeout 300
```

**4. Scan a page again.** The new report has the description of the page. If it is missing, the report says why. If it says that there is no key, check that `.env` is next to `docker-compose.yml`, then do step 3 again. Old reports do not change.

## Stop or remove GenReady

Run these commands in the `genready` folder.

To stop GenReady and keep your data:

<!-- test: stop -->

```bash
docker compose down
```

Your account and reports are safe. To start again, run `docker compose up -d --wait --wait-timeout 300`.

To remove GenReady and its data:

> **Warning:** the next command deletes your account and all your reports. You cannot get them back.

<!-- test: remove -->

```bash
docker compose down -v
```

The images stay on your disk and use about 2.5 GB. To remove everything, with the images:

> **Warning:** the next command also deletes your account and all your reports.

```bash
docker compose down -v --rmi all
```

Then delete the `genready` folder. If you added a Gemini key, it is in the `.env` file there.
