# Oblique Strategies for `fortune`

Fortune files for Brian Eno and Peter Schmidt's [Oblique Strategies](https://en.wikipedia.org/wiki/Oblique_Strategies), covering all five published editions plus a deduplicated combined deck.

Forked from [hermzz/fortunes-oblique-strategies](https://github.com/hermzz/fortunes-oblique-strategies).

## Included Decks

| File | Edition | Strategies |
| :--- | :--- | ---: |
| `oblique-ed1` | First Edition (1975) | 113 |
| `oblique-ed2` | Second Edition (1978) | 127 |
| `oblique-ed3` | Third Edition (1979) | 122 |
| `oblique-ed4` | Fourth Edition (1996, Peter Norton Christmas Edition) | 99 |
| `oblique-ed5` | Fifth Edition (2001) | 103 |
| `oblique-all` | Combined deduplicated deck (Editions 1–5) | 211 |

`oblique-ed4` fixes the `"matter or work"` typo, removes the `"Pae White's non-blank graphic metacard"` placeholder, and removes the trailing empty fortune from upstream.

## Install

### macOS (Homebrew)

```sh
brew install fortune
make install
```

Or copy manually:

```sh
cp oblique* "$(brew --prefix)/share/games/fortunes/"
```

### Ubuntu / Debian

```sh
sudo apt-get install fortune-mod
sudo make install
```

Or copy manually:

```sh
sudo cp oblique* /usr/share/games/fortunes/
```

## Usage

Draw from the combined deduplicated deck or a specific edition:

```sh
fortune oblique-all
fortune oblique-ed5
```

To show a strategy on shell startup:

```sh
# zsh (~/.zshrc)
echo "fortune oblique-all" >> ~/.zshrc

# bash (~/.bashrc)
echo "fortune oblique-all" >> ~/.bashrc
```

## Development

Rebuild `oblique-all` and all `.dat` index files:

```sh
make build
```

Validate formatting, duplicates, and `.dat` sync:

```sh
make check
```
