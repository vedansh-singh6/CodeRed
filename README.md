# LegacyLift AI

Verified AI modernization of legacy COBOL code. CODERED'26, Niveus Technologies track, PS01. Team CognitiveCrew.

LegacyLift AI converts a COBOL program to Java, then proves the Java behaves the same by running **both** programs on the same inputs and comparing every output value. The original COBOL program is the oracle: expected results are never written by hand or by the AI.

> Verification is against the defined test cases only. It is not a proof of universal equivalence.

## Status

| Part | State |
| --- | --- |
| Sample COBOL programs (3) with hand-written Java twins | Done, all tests pass |
| Verification harness (compile, run both, diff) | Done |
| Gemini COBOL to Java conversion with javac check | Done, tested with a mocked Gemini; needs a real key to run live |
| Mismatch-driven correction loop | Done, same as above |
| Business and precision rule extraction with line references (rule-based, no AI) | Done |
| Workspace web app wired to the real pipeline (`npm start`) | Done |
| Human approval of a verified translation (saved locally) | Done |
| Verification report (HTML, prints to PDF) | Done |
| Ghost Logic Eliminator (potential dead code, human review, eliminate and verify) | Done, demo program `ACCTFEE` |
| Shadow Mode (COBOL and Java side by side on synthetic requests) | Done, synthetic simulation only |
| Login, user roles, database | Not in the Round 2 prototype (runs are saved as JSON under `generated/`) |
| Docker sandbox, multi-file and ZIP projects, dependency graph | Roadmap |

## Prerequisites

- Node.js 18 or later
- GnuCOBOL 3.2 (`cobc` on PATH)
- JDK 17 or later (`java` and `javac` on PATH)

On Windows, GnuCOBOL comes from MSYS2: `pacman -S mingw-w64-ucrt-x86_64-gnucobol mingw-w64-ucrt-x86_64-gcc`, then add `C:\msys64\ucrt64\bin` to PATH and set `COB_CONFIG_DIR=C:\msys64\ucrt64\share\gnucobol\config` and `COB_COPY_DIR=C:\msys64\ucrt64\share\gnucobol\copy`.

Check: `cobc -v`, `java -version`, `node -v`.

## Run the app

```
npm start
```

Then open http://localhost:3000 for the overview and http://localhost:3000/app for the workspace. No `npm install` is needed: the server uses only Node's standard library.

In the workspace you pick a program, read the extracted rules (click one to highlight its COBOL lines), and run one of four modes:

| Button | What runs | AI? |
| --- | --- | --- |
| Convert with Gemini | Gemini writes the Java, javac checks it, both programs run on every test, mismatches go back to Gemini when "Auto-correct" is on | Yes, live |
| Replay last Gemini run | The last saved Gemini translation is compiled and run again. Only the Gemini call is skipped | Saved output |
| Hand-written Java | The team's reference translation | No |
| Wrong translation demo | A plausible translation written by the team, not a Gemini output (INTCALC and LOANSCHD) | No |

After a run, the Verification card shows a large pass/fail banner, one bar segment per test, and a list of mismatches (click one to jump to its row). **Open verification report** opens a printable report for that run (`/api/runs/<id>/report`): program, mode, model, timestamps, tool versions, a field-by-field expected (COBOL) vs actual (Java) table, the correction loop, analyzer findings, approval status, run timeline and SHA-256 hashes of both sources. Press "Save as PDF / Print" on that page to get a PDF. A copy is also written to `generated/<PROGRAM>/reports/`.

## Ghost Logic Eliminator and Shadow Mode

The product story: understand, find ghost logic, modernize, verify, shadow test, then a human decides on cutover. Both features are extra cards in the workspace and reuse the existing verifier. Neither changes the four run modes.

**Ghost Logic** (card under Business rules, off until you press Scan). It reports *potential* dead or unused logic, each with line numbers, evidence and a confidence level: paragraphs no PERFORM or GO TO can reach, fields nothing uses (or only dead code uses), and IF branches behind a switch whose VALUE never changes. Evidence includes a GnuCOBOL build with tracing (`cobc -ftraceall`) run on every test case. You approve or reject each finding. **Eliminate and Verify** writes a cleaned copy to `generated/<PROGRAM>/ghost/<time>/` and runs the original and cleaned COBOL on every test case with the existing verifier. If behaviour is preserved, **Modernize the cleaned COBOL with Gemini** sends the cleaned copy to Gemini, and the Java is still verified against the original COBOL. The demo program is `samples/ghost/ACCTFEE` (legacy code planted on purpose); the four main samples have no findings.

**Shadow Mode** (card under Verification). After any run, it runs the COBOL and that run's Java on a batch of SYNTHETIC requests (default 200, seeded so a batch can be reproduced). Inputs stay inside the ranges and decimal places of the sample's test cases, with extra requests near test values and rule thresholds. It shows matches, mismatches, agreement and, per mismatch, COBOL vs Java and the exact difference. **Investigate** links back to the COBOL lines, precision rules and the run's verification report. **Promote to test case** saves the input to `generated/<PROGRAM>/promoted-tests.json` (tests.json format, the sample itself is not edited), and later shadow runs replay those cases first. No real traffic is processed and nothing is switched over.

The overview page's pipeline panel is an animated illustration and says so. Everything in the workspace comes from real runs.

## Run from the command line

```
npm run verify:all          # all four samples, reference Java: 40/40 pass
npm run demo:bug            # INTCALC with a plausible but wrong Java translation
npm run demo:bug:loan       # LOANSCHD with a typical first-attempt translation: 4/10 pass
node harness/verify.js samples/INTCALC --java path/to/Main.java --json report.json
```

`npm run demo:bug` shows the core idea. The wrong translation rounds HALF_UP where COBOL truncates. It looks correct and passes 7 of 10 tests, but the harness catches 3 failures, for example `12345.67 @ 2.75%`: COBOL `339.50`, Java `339.51`.

## Gemini conversion

Set your key once (free at https://aistudio.google.com/apikey). Either copy `.env.example` to `.env` and fill it in, or in PowerShell:

```
[Environment]::SetEnvironmentVariable('GEMINI_API_KEY','<your-key>','User')
```

Then open a new terminal and run:

```
npm run convert -- samples/FEECALC          # convert, compile-check, verify
npm run convert -- samples/LOANSCHD --fix   # hardest sample: most likely to need the correction loop
npm run convert -- samples/INTCALC --fix    # also send mismatches back to Gemini until all tests pass (max 3 rounds)
npm run convert -- samples/INTCALC --cached # re-verify the last saved translation, no API call (demo safety net)
npm test                                    # offline tests, Gemini mocked
```

The model defaults to `gemini-3.8-flash`. Set `GEMINI_MODEL` to change it, for example to `gemini-3.5-flash-lite` if you hit free-tier rate limits. Every attempt (prompt round, Java file, compile log, verification result) is saved under `generated/<PROGRAM>/`.

The prompt only states the I/O contract. It gives Gemini no hints about COBOL rounding rules, so any semantic mistake has to be caught by execution, which is the point of the project.

## Layout

```
harness/verify.js        compile COBOL + Java, run both on each test, compare outputs
harness/convert.js       Gemini COBOL -> Java, javac check, verify, correction loop
harness/gemini.js        minimal Gemini REST client (reads GEMINI_API_KEY)
harness/analyze.js       rule-based COBOL analysis: fields, PIC precision, business rules with line numbers
harness/core.js          async, event-emitting pipeline used by the server
harness/report.js        verification report (HTML, print-to-PDF) built from a finished run
harness/ghost.js         Ghost Logic: potential dead code, coverage evidence, cleaned copy
harness/shadow.js        Shadow Mode: synthetic request batch, differences, promoted regression cases
server/index.js          local server: website, workspace and JSON + Server-Sent Events API
website/                 overview page (index.html) and workspace (app.html)
test/                    offline tests (node --test), Gemini mocked
samples/<PROGRAM>/
  <PROGRAM>.cbl          legacy source (the oracle)
  Main.java              reference Java translation
  tests.json             inputs, output names and boundary cases
  buggy/Main.java        (INTCALC, LOANSCHD) a wrong translation for the demo, written by the team
samples/ghost/ACCTFEE/   Ghost Logic demo program (same layout), kept apart from the main samples
```

## I/O contract

Every program, COBOL or Java, reads its inputs from stdin one value per line and prints its outputs to stdout one value per line, in the order given in `tests.json`. Numeric outputs are compared after normalisation, so `0003500.00` equals `3500.00`.

## Samples

| Program | Business rule | What it tests |
| --- | --- | --- |
| INTCALC | Interest, x1.05 uplift above 100,000 balance | Truncation (no ROUNDED), threshold boundaries |
| FEECALC | Tiered fee: flat 15 below 1,000, 1.2% below 50,000, 0.8% capped at 500 | ROUNDED, EVALUATE, cap boundaries |
| PAYCALC | Weekly pay: overtime 1.5x above 40 h, two tax bands | Multiple outputs, chained truncation |
| LOANSCHD | Monthly loan schedule, loyalty discount after month 12 and 24 | COMP-3, monthly rate truncated to 5 decimals, ROUNDED interest vs truncated discount, PERFORM VARYING with early exit, unsigned output drops the sign |

LOANSCHD is the hard one. Its wrong-translation demo (`samples/LOANSCHD/buggy/Main.java`) shows the three mistakes a first LLM attempt typically makes and passes only 4 of 10 tests. It was written by the team to illustrate the failure, it is not a recorded Gemini output. Whether live Gemini gets LOANSCHD wrong on the first try has not been tested yet.
