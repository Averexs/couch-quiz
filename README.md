# Couch Quiz

A self-hosted party quiz. The TV shows the questions, and everyone plays from their phone's browser after scanning a QR code. No app, accounts or internet connection needed once it is built.

## Run it

```
docker compose up -d --build
```

1. On the TV, open `http://YOUR-SERVER-IP:3000` in any browser (Silk on a Fire TV Stick works, or cast a laptop tab).
2. Scan the QR code. Phones must be on the same network as the server.
3. The first person to join picks the quiz and taps Start from their phone.

Use the server's network address, not `localhost`, because the QR code points phones to the address the TV opened.

## Make your own quizzes

Open `http://YOUR-SERVER-IP:3000/edit`. Quizzes are saved as JSON files in the `quiz-data` volume.

## Settings

Set these under `environment` in `docker-compose.yml`.

| Name | Default | What it does |
| --- | --- | --- |
| `PUBLIC_URL` | empty | Address used in the QR code, such as `https://quiz.example.com` |
| `ADMIN_PASSWORD` | empty | Password for the quiz editor. Use letters, numbers, `-` and `_` |
| `MAX_PLAYERS` | 40 | Players per game |
| `MAX_ROOMS` | 50 | Games running at once |

## Behind a reverse proxy

The proxy must pass WebSocket connections on `/ws`. Set `PUBLIC_URL` to your public address, and set `ADMIN_PASSWORD` if the site can be reached from the internet.

## Good to know

- Games live in memory, so restarting the container ends any game in progress. Quizzes are kept.
- If a phone locks or loses signal, reopening the page puts the player back with their score.
- If the person running the game leaves, the next player takes over.
- Enter or OK on the TV's keyboard or remote also moves the game on.
