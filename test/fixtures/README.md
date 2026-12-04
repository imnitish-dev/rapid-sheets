# Test fixtures

Spreadsheets we didn't write ourselves, so tests check reading what other tools made.

| Path | Source | License |
|---|---|---|
| `sheetjs.*`, `exceljs.xlsx` | Written by SheetJS and exceljs with `bench/make-fixtures.mjs` | ours (MIT) |
| `codepage_32769.xls`, `long_formula_string.xls` | Minimal BIFF5/BIFF8 workbooks built record by record for `vendor/calamine/PATCHES.md` (a BIFF5 CodePage of 32769; a formula string value continued in a Continue record) | ours (MIT) |
| `calamine/` | [calamine](https://github.com/tafia/calamine/tree/v0.39.0/tests) v0.39.0 `tests/` | MIT, Copyright (c) 2016 Johann Tuffe |
| `exceljs/` | [exceljs](https://github.com/exceljs/exceljs/tree/5bed18b45e824f409b08456b59b87430ded023ab/spec/integration/data) `spec/integration/data/` (master `5bed18b`, version 4.4.0) (`hidden-*.xlsx` are its `hidden-test/` folder) | MIT, Copyright (c) 2014-2019 Guyon Roche |
| `read-excel-file/` | [read-excel-file](https://github.com/catamphetamine/read-excel-file/tree/74763bd590fa36c76b5a8a3aa95ceb5a4a17a721/test/testCases) `test/testCases/` (master `74763bd`, version 9.3.20) | MIT, Copyright (c) 2018 gitlab.com/catamphetamine |
| `sheetjs/` | SheetJS [test_files](https://git.sheetjs.com/sheetjs/test_files), root folder (files SheetJS made, not the third-party ones), and `biff5/NumberFormatCondition.xls`: the snapshot Software Heritage archived, `swh:1:dir:d23be0099ee04887ba8f17eebeeee9559d72a140` (master `fb4bdf0`, 2022-12-01) | Apache-2.0, see `sheetjs/LICENSE` |

The tests that use them: `test/upstream-*.test.js` port each project's own tests to our API;
`bench/upstream-corpus.mjs` reads every file in those corpora with rapid-sheets and SheetJS and
reports where they differ (it fetches them itself and isn't part of `npm test`).

The MIT-licensed files above are used under this notice:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software
> and associated documentation files (the "Software"), to deal in the Software without
> restriction, including without limitation the rights to use, copy, modify, merge, publish,
> distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
> Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
> BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
