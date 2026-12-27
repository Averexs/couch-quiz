# Couch Quiz

A self-hosted party quiz. The TV shows the questions, and everyone plays from their phone's browser after scanning a QR code. No app, accounts or internet connection needed once it is installed.

## Run it

Save this as `docker-compose.yml`, or use the one in this repo:

```yaml
services:
  couch-quiz:
    image: ghcr.io/averexs/couch-quiz:latest
    container_name: couch-quiz
    restart: unless-stopped
    init: true
    ports:
      - "3000:3000"
    volumes:
      - quiz-data:/data
    environment:
      PUBLIC_URL: ""
      ADMIN_PASSWORD: ""

volumes:
  quiz-data:
```

Then start it:

```
docker compose up -d
```

The image runs on Intel/AMD and 64-bit ARM machines, including a Raspberry Pi with a 64-bit OS.

1. On the TV, open `http://YOUR-SERVER-IP:3000` in any browser (Silk on a Fire TV Stick works, or cast a laptop tab).
2. Scan the QR code. Phones must be on the same network as the server.
3. The first person to join picks the quiz and taps Start from their phone.

Use the server's network address, not `localhost`, because the QR code points phones to the address the TV opened.

## Make your own quizzes

Open `http://YOUR-SERVER-IP:3000/edit`. Quizzes are saved as JSON files in the `quiz-data` volume.

Twelve starter quizzes are included. Updates can add new ones, and never overwrite your edits or bring back quizzes you deleted.

## Settings

Set these under `environment` in `docker-compose.yml`.

| Name | Default | What it does |
| --- | --- | --- |
| `PUBLIC_URL` | empty | Address used in the QR code, such as `https://quiz.example.com` |
| `ADMIN_PASSWORD` | empty | Password for the quiz editor. Use letters, numbers, `-` and `_` |
| `PUID`, `PGID` | 1000 | User and group the app runs as, and that own the quiz files |
| `MAX_PLAYERS` | 40 | Players per game |
| `MAX_ROOMS` | 50 | Games running at once |

## Update

```
docker compose pull && docker compose up -d
```

To build the image yourself, run `docker build -t ghcr.io/averexs/couch-quiz:latest .` before starting it.

## Behind a reverse proxy

The proxy must pass WebSocket connections on `/ws`. Set `PUBLIC_URL` to your public address, and set `ADMIN_PASSWORD` if the site can be reached from the internet.

## Sound

The TV plays the sounds. Browsers keep a page silent until someone interacts with it, so select **Turn on sound** once after opening it. If you hear nothing, open `/test` on the TV to find out why. The person running the game can turn sound off from their phone.

## Good to know

- Players can choose an icon while waiting for the game to start. Their phone remembers it for next time.
- Games live in memory, so restarting the container ends any game in progress. Quizzes are kept.
- If a phone locks or loses signal, reopening the page puts the player back with their score.
- If the person running the game leaves, the next player takes over.
- Enter or OK on the TV's keyboard or remote also moves the game on.
