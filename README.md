# Lectern

A PDF reader for the Mac that you can control with your voice, or that reads to you. Say "next" to turn the page, or let Lectern read the book aloud, and it keeps track of how much you read and listen: pages, time, streaks and goals.

Everything happens on your Mac. Lectern works offline, has no account, and never sends your books, your reading data or your voice anywhere.

## Features

### Reading

- Reflow mode lays a PDF's text out like an e-book, with adjustable text size and light, sepia and dark themes. You can switch back to the original pages at any time, with zoom, fit to width and margin trimming.
- Lectern remembers your place in every book.
- Add books by dragging PDFs onto the library, or by putting them in your library folder (Documents › Lectern, unless you choose another in Settings).
- Press G to go to any page. The screen stays awake while you're reading.

### Hands-free reading

Turn on voice commands with V or the microphone button, then say any of these on their own:

| Say                        | To                              |
| -------------------------- | ------------------------------- |
| "next" or "turn"           | Turn the page                   |
| "go back" or "previous"    | Go back a page                  |
| "bigger" or "smaller"      | Change the text size or zoom    |
| "my stats" or "statistics" | Show the stats for this session |
| "library", twice           | Close the book                  |

"Library" has to be said twice, so a stray word can't close your book.

Page-turner remotes and foot pedals work too. Most send the arrow keys, Page Up/Down or Space, which already turn the page, and you can change any keyboard shortcut in Settings. Press ? while reading to see every key and voice command.

### Reading aloud

- Lectern can read any book with text aloud. It highlights each word as it's read and turns the pages as it goes.
- It uses the voices built into your Mac, or natural-sounding voices made on your Mac by [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), an open speech model. The natural voices are an optional download of about 340 MB, from Settings → Reading aloud. There are British and American ones (Emma and Heart are the best).
- Start it with L or the headphones button in a book, or with the headphones on a book's cover in the Library. You can switch to it part-way through a book and back again.
- Pause, go back or forward 10 seconds, and change the speed from the controls at the bottom (or P, comma and full stop). Turning the page or using Go to page moves the reading there.
- Choose the voice and speed in Settings. With a natural voice, the first sentence takes a few seconds while it loads.
- With voice commands on, say "read aloud", "pause" or "rewind". While a book is being read aloud, voice only listens for those (and "my stats" and "library"), so words in the book can't set off anything else.

### Reading stats

- Pages read and time spent reading, for every session. A page counts once it has been on screen for 7 seconds, so flicking through doesn't count.
- A reading calendar for the past year, shaded by how much you read each day.
- Your current and longest streaks, and a recap after each session with your pace and roughly how long the book has left.
- A daily goal in pages, with a small celebration when you reach it.
- Listening has stats of its own: time listened (paused time doesn't count), a listening calendar and streaks, and a weekly goal in minutes.

### Your data

- Export everything as JSON to back it up, or your sessions as CSV for a spreadsheet.
- Import a backup to restore it or move to another Mac. Nothing you already have is overwritten.

## Download

Lectern runs on Macs with Apple Silicon (M1 or later) and macOS 13 Ventura or later.

1. Download the `.dmg` from the [latest release](https://github.com/BennnH/Lectern/releases/latest).
2. Open it and drag Lectern into Applications.
3. The first time you open Lectern, macOS says it can't verify it. Click **Done**, go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway**, then confirm. You only need to do this once.

macOS shows that warning because Lectern isn't notarised, which needs a paid Apple developer account. Every release is built from this repository by GitHub Actions, so you can see exactly what goes into it.

## Privacy

- **Offline.** Lectern doesn't connect to the internet unless you download the natural voices (below). Its window is blocked from making network requests, and there are no analytics, accounts or update checks. The only link out is the GitHub button in Settings, which opens your browser.
- **Reading aloud.** Books are read aloud on your Mac, by macOS's own voices or by Kokoro (which runs on its graphics chip). The text never leaves your Mac.
- **Natural voices.** They're only downloaded if you press Download in Settings → Reading aloud. Lectern then fetches the Kokoro model and voices from Hugging Face, and pronunciation dictionaries from PyPI: fixed files, pinned to exact versions, each checked against a known SHA-256 checksum before it's used. They're data, not programs. Like any download, those sites see the request (and your IP address), but nothing about you or your books is sent. The files are kept in `~/Library/Application Support/Lectern/kokoro`, and Remove in Settings deletes them.
- **Your voice.** Speech recognition runs on your Mac with an offline model (Vosk). The microphone is only on while voice commands are on, and what it hears is used to match a command, then discarded. Nothing is recorded or saved.
- **Your data.** Reading data and settings are kept in two files in `~/Library/Application Support/Lectern`. They stay there unless you export them.
- **Permissions.** Lectern asks for the microphone, for voice commands, and for access to your library folder. Nothing else.

## Building from source

You'll need Node.js 22 or later.

```sh
npm install
npm run voice-model   # downloads and checks the speech model (about 40 MB)
npm run dev           # runs it in development
npm run build:mac     # builds the .dmg into dist/
```

## Licence

MIT. See [LICENSE](LICENSE).

Lectern is built on [Electron](https://www.electronjs.org), [pdf.js](https://mozilla.github.io/pdf.js/), [Vosk](https://alphacephei.com/vosk/), [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) and [ONNX Runtime](https://onnxruntime.ai), among others. Their licences are listed in Settings → About.
