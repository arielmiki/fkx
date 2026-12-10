# DESIGN.md · $FKX

One look: a dense trading terminal on a black screen. Canvas: https://claude.ai/artifact/CUXSsARtZ6RgsZA5tRkgHg

## Tokens (source of truth: `app/src/index.css`)

| Token | Value | Use |
|---|---|---|
| `--mono` | JetBrains Mono | All text, everywhere |
| background | `#000` / panel `#050505` / bar `#0D0D0D` | Ground |
| border | `#2A2A2A` | Panel edges, 1px |
| `--fg` | `#E6E6E6` | Values |
| `--amb` | `#FFB000` | Tickers, panel titles, labels, host keys |
| `--up` | `#00D26A` | Price up, BUY, married, foreign keys |
| `--dn` | `#FF3B3B` | Price down, SELL, orphans, press releases |
| `--cya` | `#3AC7FF` | Links, MA line |
| dim | `#8A8A8A` / `#B0B0B0` | Secondary text |

## Rules

1. Up/down is never colour alone: always ▲/▼ or a sign as well.
2. Panels: numbered amber header strip on `#1A1200` (`4) $ORDERS · CHART 10S`), no rounded corners, 4px gaps.
3. TV is drawn at 1920×1080 and scaled to fit; minimum text 11px at that size.
4. Phone: same tokens, touch targets ≥44px, bottom tab bar.
