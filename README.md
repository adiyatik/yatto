# yatto.lol

Personal site. Plain HTML, CSS and JS — no build step, hosted on GitHub Pages.

| file | what it is |
|---|---|
| `index.html` | home page. The **edit me** block at the bottom holds the songs, bio lines and Discord id |
| `uses/index.html` | devices page |
| `404.html` | not-found page |
| `assets/site.css` | all styles. Colors, fonts and video darkness are the variables at the top |
| `assets/fx.js` | shared background: video, grain, particles, cursor, clock |
| `assets/home.js` | entrance, Discord card, player, lyrics, shortcuts |
| `bg-1.mp4`, `bg-2.mp4` | background clips; they crossfade one into the next (add more `<video>` tags to add clips) |
| `music/` | mp3s |
| `fonts/` | Anton, Outfit, JetBrains Mono (self-hosted) |

## Add a song
1. Put the mp3 in `music/`.
2. Add a line to `tracks` in `index.html`: `{ src: '/music/name.mp3', artist: 'Artist', song: 'Title' },`

Synced lyrics are looked up on lrclib.net from the artist and title. If they run early or late, add `offset: 1.5` (seconds) to that line.

After changing a file in `assets/`, bump the `?v=` number on its `<link>` / `<script>` tags so browsers fetch the new one.
