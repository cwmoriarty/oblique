CC ?= cc
CFLAGS ?= -O3 -std=c11 -Wall -Wextra
PYTHON ?= python3

DECKS := field-deck tactics-deck
DATS := $(addsuffix .dat,$(DECKS))

UNAME_S := $(shell uname -s)
ifeq ($(UNAME_S),Darwin)
  BREW_PREFIX := $(shell brew --prefix 2>/dev/null || echo /opt/homebrew)
  FORTUNE_DIR ?= $(BREW_PREFIX)/share/games/fortunes
  BIN_DIR ?= $(BREW_PREFIX)/bin
else
  FORTUNE_DIR ?= /usr/share/games/fortunes
  BIN_DIR ?= /usr/local/bin
endif

.PHONY: all bin build check bench serve install clean

all: bin build

bin: oblique

oblique: src/oblique.c
	$(CC) $(CFLAGS) -o oblique src/oblique.c

build: oblique
	$(PYTHON) scripts/build_fortunes.py
	./oblique --build $(DECKS)

check: oblique
	./oblique --check $(DECKS)
	$(PYTHON) scripts/build_fortunes.py --check

bench: oblique
	./oblique --bench field-deck 5000000

serve:
	$(PYTHON) -m http.server 8765 -d docs

install: bin check
	mkdir -p "$(BIN_DIR)" "$(FORTUNE_DIR)"
	cp oblique "$(BIN_DIR)/oblique"
	cp $(DECKS) $(DATS) "$(FORTUNE_DIR)/"

clean:
	rm -f oblique
