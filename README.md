# Field Deck & Tactics

Minimal letterpress prompt decks for creative unblocking, paired with a zero-dependency native C CLI and Unix `fortune` files.

- **Web App (CC0, offline-first PWA):** [dilemmas.app](https://dilemmas.app/) (`/` Field Deck, `/tactics/` Tactics)

## Decks (CC0 1.0 Public Domain)

Both `field-deck` (108 structural and craft prompts at `/`) and `tactics-deck` (108 lateral and perspective prompts at `/tactics/`) are original works dedicated to the public domain under CC0 1.0 (see [LICENSE.md](LICENSE.md)), verified in CI to have zero phrase overlap with each other.

The static web app in `docs/` makes zero external requests and runs offline as a PWA. Click, tap, swipe, or press `Space` / `→` / `←` to pull through a deck without repeats (`M` toggles synthesized generative ambient audio with reverb; `Cmd+C` copies the current card; `Cmd+P` prints it at 9×7 cm). Each card scales dynamically in Production Type's optical-size *Newsreader* serif, updates the URL hash (`#032`), and follows your system light or dark theme.

## Native CLI (`src/oblique.c`)

Draws directly from compiled `.dat` files via O(1) binary seek with zero runtime dependencies.

```sh
make
./oblique field-deck
./oblique tactics-deck
./oblique --list field-deck
./oblique --bench field-deck 5000000
```

### Install

```sh
# macOS (Homebrew formula)
brew install --formula ./Formula/oblique.rb

# Or build and install from source
make install
```

With Unix `fortune` installed (`brew install fortune` or `sudo apt-get install fortune-mod`):

```sh
fortune field-deck
fortune tactics-deck
```

## Development

```sh
make build   # Rebuild docs JS bundles and .dat indexes
make check   # Validate decks, .dat sync, and zero overlap
make serve   # Preview docs/ locally at http://localhost:8765
```
