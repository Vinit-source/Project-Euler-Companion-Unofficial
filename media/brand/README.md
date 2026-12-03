# Brand sources

Not shipped in the extension (`media/brand/**` is in `.vscodeignore`).

| File | What it is |
|---|---|
| `icon.svg` | Marketplace icon, *e*<sup>*iπ*</sup> in cream and gold on navy. `media/icon.png` is this file rendered at 256 × 256. |
| `icon-small.svg` | The same mark for 32 px and below: the exponent becomes one gold dot. |

The sidebar icon is `media/euler.svg`: the small mark's *e* and dot in one colour (VS Code paints
sidebar icons in the theme's colour). Its *e* uses weight 700 so the strokes hold at 24 px.

Colours: navy `#1d2a3d`, rim `#42597c`, cream `#f2ead9`, gold `#e7a93c`.

The artwork is original and uses nothing from Project Euler's logo.

## Lettering

The letters are EB Garamond Italic, weight 500 (700 in the sidebar icon), converted to outlines, so the files need no font
installed. EB Garamond is © 2017 The EB Garamond Project Authors
(https://github.com/octaviopardo/EBGaramond12), licensed under the SIL Open Font License 1.1
(https://openfontlicense.org). The licence allows the font's use in artwork such as a logo; no font
file is distributed here.

## Re-rendering the PNG

Open `icon.svg` in a browser at 256 × 256 on a transparent background and save a screenshot as
`media/icon.png`. Headless Chrome works:

```sh
chrome --headless=new --default-background-color=00000000 --window-size=256,256 \
  --screenshot=media/icon.png page-that-shows-icon.svg.html
```
