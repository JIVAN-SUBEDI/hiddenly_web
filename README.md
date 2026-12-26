# Hiddenly Web

The browser version of the Hiddenly app: same account, same chats, same server.
React 19 + TypeScript (TSX), Vite, Zustand for state, LiveKit for calls.

## Run

```
npm install
npm run dev          # http://localhost:5173, talks to hiddenly.org (real accounts, real SMS)
```

Without a real account (two terminals):

```
npm run mock         # small fake backend on port 8787
npm run dev:mock     # log in with +1 2025550100, code 123456
```

The fake backend has no call server: calls ring, but never connect.

| Command | What it does |
| --- | --- |
| `npm run build` | type-check and build into `dist/` |
| `npm test` | unit tests |
| `npm run test:e2e` | drives the site in your installed Chrome or Edge |

## Deploy

Upload `dist/` to any static host over **https** (microphone, camera and notifications need it).
Send every unknown path to `index.html`, or reloading `/chats/12` gives a 404. In nginx:

```
location / { try_files $uri /index.html; }
```

To use another server, set `VITE_HIDDENLY_HOST` (and `VITE_HIDDENLY_LOCAL_HTTP=true` for plain http) when building.

## Where things are

| Folder | Contents |
| --- | --- |
| `src/stores` | state: `auth` (accounts), `profile`, `chat` (chats, messages, realtime), `calls`, `ui` (theme, dialogs) |
| `src/lib` | API client, websocket, server data → types, formatting |
| `src/pages` | Login, lists (chats, calls, people, new chat/call/group), ChatView, Me |
| `src/components` | shell, message bubble, composer, side panel, call window |
| `src/data` | countries, legal and help texts, copied from the app |

## Rules worth keeping

- A message without an answer from the server is **never sent again automatically**. It is looked up by its `client_id`; the person decides.
- Everything saved in the browser is stored per account (`hiddenly_*:<user id>`) and removed on log out.
- Switching accounts reloads the page, so nothing from one account can leak into another.
