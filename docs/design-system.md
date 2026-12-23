# Design system

A trading screen shows hundreds of figures at once, and the interface competes with them for attention. So the interface has no color of its own. **Wherever you see color, it is data.**

## Color

Color has four jobs. Each hue does one of them.

| Job | Tokens | Rule |
| --- | --- | --- |
| Direction | `--up`, `--down` | Gains and losses, buyers and sellers, longs and shorts. Always with a sign, a word or a position, never by color alone |
| Amount | `--depth-1` … `--depth-5` | One blue scale from little to much, for heatmaps. Always with a scale beside it |
| Exchange | `--venue-*` | Each exchange keeps its color on every page, also when others are hidden |
| Warning | `--warn` | Something needs attention. Comes with words |

Lines that are compared without belonging to an exchange use `--ink`, `--depth-4` and `--ink-3`, dashed where two could be confused.

Everything else is gray: `--base` and `--s1` to `--s3` for surfaces, `--line` for rules, `--ink` to `--ink-3` for text. The one exception is `--focus`, the outline for people who use a keyboard.

All tokens are in `apps/web/src/styles/tokens.css`, once for the dark theme and once for the light one. Styles, SVG and the chart engine all read them from there.

### Colors for gains and losses

People can choose in Settings:

| Option | Gains | Losses |
| --- | --- | --- |
| Green up, red down | green | red |
| Red up, green down, as in East Asia | red | green |
| Blue up, orange down, for color blindness | blue | orange |

Components never name a color, only `up` and `down`, so all three work everywhere.

### Contrast

The lowest contrast of each text color against the three surfaces it appears on. Normal text needs 4.5 to meet WCAG AA.

| | `ink` | `ink-2` | `ink-3` | `up` | `down` | `warn` |
| --- | --- | --- | --- | --- | --- | --- |
| Dark | 14.3 | 6.9 | 4.6 | 8.5 | 4.7 | 7.8 |
| Light | 17.0 | 6.4 | 4.8 | 5.2 | 5.3 | 4.5 |
| Dark, blue and orange | | | | 5.1 | 5.9 | |
| Light, blue and orange | | | | 5.2 | 5.3 | |

The colors of the exchanges were checked for the three common forms of color blindness. Neighbors in the usual order stay apart, but some other pairs come close. That is why exchanges are always named in a legend and listed in a table, too. Binance's yellow has a contrast of 2.95 on white, which is slightly less than the 3 recommended for shapes, so it also relies on the name beside it.

## Type

One typeface, [Archivo](https://github.com/Omnibus-Type/Archivo), in three widths:

| Utility | Width | For |
| --- | --- | --- |
| `wide` | 110% | Headlines, and nothing else |
| (none) | 100% | Text |
| `num` | 90% | Figures in columns. All digits have the same width, so columns line up and prices do not wobble as they change |

Sizes run from 11 px (`text-2xs`) to 34 px (`text-3xl`). Nothing is smaller than 11 px. Inputs are 16 px on touch screens, because iOS zooms into anything smaller.

### Changing the font's weights or widths

The font file only holds the weights 400 to 600 and the widths 75% to 110% of the Latin letters. That halves its size. To change the range, make a new file from the package `@fontsource-variable/archivo` with [fontTools](https://github.com/fonttools/fonttools):

```bash
pip install fonttools brotli
```

```bash
fonttools varLib.instancer archivo-latin-standard-normal.woff2 wght=400:600 wdth=75:110 --output apps/web/src/assets/archivo-latin.woff2
```

Then set the same range in `apps/web/src/styles/base.css`. For another typeface, also adjust `Archivo Fallback` there. It gives the system font the same line lengths, so that text does not move when the real font arrives.

## Layout

- **Ruled, not boxed.** Areas are divided by hairlines, like a printed table. There are no cards with shadows. Only things that float above the page have one.
- **Corners** are 3, 5 or 8 px.
- **The page margin** is 16 px, and 24 px from a width of 1,024 px. Use `--gutter`.
- **From 1,024 px** the navigation is a rail on the left. Below that it is a bar at the bottom, and side panels become sheets.
- **A phone held sideways** shows the chart and one row above it. The app's bars come back when it is turned upright.
- **The camera, the status bar and the home bar** of a phone cover nothing. `--bar`, `--dock` and the page's edges leave that space free, so use them instead of fixed numbers.
- **What does not fit is left out, never cut off.** The chart's header drops whole figures, and the order book shows fewer rows. The button that places an order stays in view in a window of any height.
- **Touch targets** are at least 40 px. The utility `hit` enlarges the area without enlarging the control.
- **Wide content scrolls inside its own frame** (`Scroller`), never the page.

## The plumb line

A plumb line shows what is upright. It appears in five places and nowhere else:

- in the logo
- at the active entry of the navigation, where the rail's edge is the string
- at the end of the crosshair in charts
- on scales such as fear and greed
- as the loading indicator, where it swings and settles

## Motion

Motion explains a change and then stops. Prices tint for a moment when they move. Sheets slide in from the edge where they belong. Nothing loops except the loading indicator. If the device asks for less motion, everything appears at once.

## Words

- **Headlines state the finding**: "The market is up 1.8% today", not "Market overview".
- **Plain language first**, the trade's term second: "Accounts that are long".
- **Buttons say what they do**: "Set alert", not "Submit".
- **Errors** say what happened and what to do next. They do not apologize.
- **Estimates and simulated figures are called that** wherever they appear.
- **Sentence case** everywhere, American spelling.

## Charts

| Rule | Why |
| --- | --- |
| Never two scales in one chart | The crossing of two lines would depend on the scales, not on the data |
| A legend for two or more series | Color alone is not enough |
| Text has text colors. The mark beside it has the series color | Colored text is hard to read |
| Lines are 2 px, bars at most 24 px with a gap of 2 px | Marks stay light and separate |
| Crosshair and readout on every chart | Exact values without labels everywhere |
| Every chart can be shown as a table and saved as CSV | For screen readers, and for everyone who needs the numbers |
| The source and time stand below the chart | People should know what they are looking at |

`ChartFrame` provides the title, legend, table, CSV file and source. Put every chart into one.

## Parts

Look here before you build something new.

| Need | Use | In `apps/web/src/` |
| --- | --- | --- |
| A page or section | `Page`, `Section` | `ui/page.tsx` |
| Data that loads | `Async`: skeleton, error with a retry, empty state and content in one | `ui/feedback.tsx` |
| A live price or change | `LivePrice`, `LiveChange` | `ui/figure.tsx` |
| Any other figure with a sign | `Signed`, `Stat` | `ui/figure.tsx` |
| A long table | `DataTable`: sorting, sticky header, only draws visible rows | `ui/table.tsx` |
| A short table that turns into a list on phones | `Entries` | `ui/entries.tsx` |
| Buttons, inputs, switches, tabs | `Button`, `Field`, `NumberInput`, `Switch`, `Segmented`, … | `ui/button.tsx`, `ui/controls.tsx` |
| Menus, sheets, tooltips, questions | `Dialog`, `MenuBody`, `PopoverBody`, `Tip`, `useConfirm` | `ui/overlay.tsx` |
| A feature that may be part of a plan | `Gate` | `ui/gate.tsx` |
| Lines over time | `TimeChart` | `charts/time-chart.tsx` |
| Bars, shares, a balance of two sides | `BarList`, `SplitBar`, `Balance`, `Histogram` | `charts/bars.tsx`, `charts/histogram.tsx` |
| A reading between two ends | `PlumbScale` | `charts/bars.tsx` |

## Before you call it done

- Look at it in both themes, at 390 px and at 1,440 px.
- Use it with the keyboard only.
- See it while loading, empty, with an error, and with very long and very small numbers.
- `pnpm e2e` runs [axe](https://github.com/dequelabs/axe-core) on every page in both themes. It finds missing names and low contrast, but not whether something makes sense.
