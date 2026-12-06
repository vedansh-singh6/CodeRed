# LegacyLift AI

Verified AI modernization of legacy COBOL code. CODERED'26, Niveus Technologies track, PS01. Team CognitiveCrew.

LegacyLift AI converts a COBOL program to Java, then proves the Java behaves the same by running **both** programs on the same inputs and comparing every output value. The original COBOL program is the oracle: expected results are never written by hand or by the AI.

> Verification is against the defined test cases only. It is not a proof of universal equivalence.

## Status

| Part | State |
| --- | --- |
| Sample COBOL programs (3) with hand-written Java twins | Done, all tests pass |
| Verification harness (compile, run both, diff) | Done |
| Gemini COBOL to Java conversion | Next |
| Mismatch-driven correction loop | Planned |
| Business rule extraction with line references | Planned |
| Web UI (React + Monaco) | Planned |

## Prerequisites

- Node.js 18 or later
- GnuCOBOL 3.2 (`cobc` on PATH)
- JDK 17 or later (`java` and `javac` on PATH)

On Windows, GnuCOBOL comes from MSYS2: `pacman -S mingw-w64-ucrt-x86_64-gnucobol mingw-w64-ucrt-x86_64-gcc`, then add `C:\msys64\ucrt64\bin` to PATH and set `COB_CONFIG_DIR=C:\msys64\ucrt64\share\gnucobol\config` and `COB_COPY_DIR=C:\msys64\ucrt64\share\gnucobol\copy`.

Check: `cobc -v`, `java -version`, `node -v`.

## Run

```
npm run verify:all          # all three samples, reference Java: 30/30 pass
npm run demo:bug            # INTCALC with a plausible but wrong Java translation
node harness/verify.js samples/INTCALC --java path/to/Main.java --json report.json
```

`npm run demo:bug` shows the core idea. The wrong translation rounds HALF_UP where COBOL truncates. It looks correct and passes 7 of 10 tests, but the harness catches 3 failures, for example `12345.67 @ 2.75%`: COBOL `339.50`, Java `339.51`.

## Layout

```
harness/verify.js        compile COBOL + Java, run both on each test, compare outputs
samples/<PROGRAM>/
  <PROGRAM>.cbl          legacy source (the oracle)
  Main.java              reference Java translation
  tests.json             inputs, output names and boundary cases
  buggy/Main.java        (INTCALC only) a wrong translation for the demo
```

## I/O contract

Every program, COBOL or Java, reads its inputs from stdin one value per line and prints its outputs to stdout one value per line, in the order given in `tests.json`. Numeric outputs are compared after normalisation, so `0003500.00` equals `3500.00`.

## Samples

| Program | Business rule | What it tests |
| --- | --- | --- |
| INTCALC | Interest, x1.05 uplift above 100,000 balance | Truncation (no ROUNDED), threshold boundaries |
| FEECALC | Tiered fee: flat 15 below 1,000, 1.2% below 50,000, 0.8% capped at 500 | ROUNDED, EVALUATE, cap boundaries |
| PAYCALC | Weekly pay: overtime 1.5x above 40 h, two tax bands | Multiple outputs, chained truncation |
