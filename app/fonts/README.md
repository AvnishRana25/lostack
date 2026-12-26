# Newsreader Light

Copyright 2020 The Newsreader Project Authors (https://github.com/productiontype/Newsreader). Licensed under the [SIL Open Font License 1.1](https://openfontlicense.org), which allows changing and bundling it as long as it isn't sold by itself and keeps this licence.

`newsreader-300.woff2` is changed from the original: Latin characters only, weight 300 only, optical sizes 18 to 72. 41 KB instead of 132. To make it again, with [fonttools](https://github.com/fonttools/fonttools), from Google's Latin file:

```python
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
font = instancer.instantiateVariableFont(TTFont('newsreader-latin.woff2'), {'wght': 300, 'opsz': (18, 72)})
font.flavor = 'woff2'
font.save('newsreader-300.woff2')
```
