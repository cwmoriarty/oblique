PYTHON ?= python3
DECKS := oblique-ed1 oblique-ed2 oblique-ed3 oblique-ed4 oblique-ed5 oblique-all
DATS := $(addsuffix .dat,$(DECKS))

UNAME_S := $(shell uname -s)
ifeq ($(UNAME_S),Darwin)
  BREW_PREFIX := $(shell brew --prefix 2>/dev/null || echo /opt/homebrew)
  FORTUNE_DIR ?= $(BREW_PREFIX)/share/games/fortunes
else
  FORTUNE_DIR ?= /usr/share/games/fortunes
endif

.PHONY: all build check install

all: build

build:
	$(PYTHON) scripts/build_fortunes.py

check:
	$(PYTHON) scripts/build_fortunes.py --check

install: check
	mkdir -p "$(FORTUNE_DIR)"
	cp $(DECKS) $(DATS) "$(FORTUNE_DIR)/"
