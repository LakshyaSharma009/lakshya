"""Contrast ratios (WCAG 2 formula, Appendix B of the build prompt) for every colour pair in DESIGN.md.

    python scripts/contrast.py            # prints a markdown table; exits 1 if any pair fails
"""
import sys


def lum(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    c = [x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def ratio(a, b):
    la, lb = sorted([lum(a), lum(b)], reverse=True)
    return round((la + 0.05) / (lb + 0.05), 2)


# (use, foreground, background, required)
PAIRS = [
    ("Body text on card", "#1b2620", "#fffdf8", 4.5),
    ("Body text on page", "#1b2620", "#f6f2e8", 4.5),
    ("Secondary text (ink-2) on card", "#4b5a52", "#fffdf8", 4.5),
    ("Muted text (ink-3) on card", "#58655e", "#fffdf8", 4.5),
    ("Muted text (ink-3) on page", "#58655e", "#f6f2e8", 4.5),
    ("Muted text (ink-3) on segmented control", "#58655e", "#efe9db", 4.5),
    ("Link / forest-600 text on card", "#1f5a40", "#fffdf8", 4.5),
    ("Forest-600 text on page", "#1f5a40", "#f6f2e8", 4.5),
    ("Button text on primary button (forest-700)", "#ffffff", "#18402f", 4.5),
    ("Button text on primary hover (forest-600)", "#ffffff", "#1f5a40", 4.5),
    ("Safe number (amber) on hero forest-800", "#f2b85a", "#123026", 3.0),
    ("Hero body text on forest-800", "#cfe0d5", "#123026", 4.5),
    ("Hero white text on forest-800", "#ffffff", "#123026", 4.5),
    ("Sidebar text on forest-800", "#cfe0d5", "#123026", 4.5),
    ("Sidebar active text on forest-700", "#ffffff", "#18402f", 4.5),
    ("Amber label text on card", "#8a5a10", "#fffdf8", 4.5),
    ("Amber label text on amber tint", "#8a5a10", "#fbeed6", 4.5),
    ("Clay (risk) text on card", "#a84a30", "#fffdf8", 4.5),
    ("Clay text on clay tint", "#7a2c1b", "#f8e1da", 4.5),
    ("Green status text on green tint", "#18402f", "#e3efe6", 4.5),
    ("Sky chart label on card", "#2f6a8f", "#fffdf8", 4.5),
    ("Demo banner text on banner", "#4a3b10", "#f2e6c9", 4.5),
    ("Input border on white", "#8f8570", "#ffffff", 3.0),
    ("Input border on card", "#8f8570", "#fffdf8", 3.0),
    ("Control border on segmented track", "#8f8570", "#efe9db", 3.0),
    ("Focus ring (forest-600) on card", "#1f5a40", "#fffdf8", 3.0),
    ("Focus ring on page", "#1f5a40", "#f6f2e8", 3.0),
    ("Focus ring (amber-light) on forest-800", "#f2b85a", "#123026", 3.0),
    ("Chart mark: forest-500 on card", "#2b7a55", "#fffdf8", 3.0),
    ("Chart mark: light range band edge (forest-400)", "#5b8c72", "#fffdf8", 3.0),
    ("Chart mark: amber safe marker on card", "#b9790f", "#fffdf8", 3.0),
    ("Chart mark: clay on card", "#d0603f", "#fffdf8", 3.0),
    ("Chart mark: light bar (stone) on card", "#8f8570", "#fffdf8", 3.0),
    ("Chart mark: ink line on card", "#123026", "#fffdf8", 3.0),
    ("WhatsApp time stamp on white bubble", "#5d6b64", "#ffffff", 4.5),
    ("WhatsApp time stamp on green bubble", "#5d6b64", "#d8fdd2", 4.5),
    ("WhatsApp header text", "#ffffff", "#0b5c4b", 4.5),
]


def main():
    fails = 0
    print("| Use | Foreground | Background | Ratio | Needs | Result |")
    print("|---|---|---|---|---|---|")
    for use, fg, bg, need in PAIRS:
        r = ratio(fg, bg)
        ok = r >= need
        fails += not ok
        print(f"| {use} | `{fg}` | `{bg}` | {r:.2f}:1 | {need:g}:1 | {'Pass' if ok else 'FAIL'} |")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
