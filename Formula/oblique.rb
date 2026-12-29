class Oblique < Formula
  desc "Fast native CLI and CC0 Field & Tactics Deck fortune files for creative unblocking"
  homepage "https://dilemmas.app/"
  url "https://github.com/cwmoriarty/oblique.git", branch: "master"
  version "1.0.0"
  license "CC0-1.0"

  def install
    system ENV.cc, "-O3", "-std=c11", "-Wall", "-Wextra", "-o", "oblique", "src/oblique.c"
    bin.install "oblique"
    (share/"games/fortunes").install "field-deck", "field-deck.dat", "tactics-deck", "tactics-deck.dat"
  end

  test do
    out = shell_output("#{bin}/oblique #{share}/games/fortunes/field-deck").strip
    assert_predicate out, :present?
  end
end
