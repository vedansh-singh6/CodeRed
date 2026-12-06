#!/usr/bin/env node
// LegacyLift AI: COBOL to Java conversion with Gemini, a compile check, and a
// verification-driven correction loop.
//
//   1. Send the COBOL source to Gemini and ask for a Java class with the same I/O contract.
//   2. Compile it with javac. On errors, send the compiler output back (up to --compile-retries).
//   3. Run the verification harness: COBOL vs generated Java on every test case.
//   4. With --fix, send failing cases back to Gemini and repeat (up to --fix-rounds).
//
// Every attempt is saved under generated/<PROGRAM>/ so results can be replayed
// without calling the API (--cached).
//
// Usage: node harness/convert.js <sample-dir> [--fix] [--fix-rounds 3] [--compile-retries 2] [--cached]

const fs = require('fs');
const os = require('os');
const path = require('path');
const { generate, config } = require('./gemini');
const { verify, compileJava, printReport } = require('./verify');

const SYSTEM = `You translate legacy COBOL programs into modern, readable Java 17.
Rules:
- Output exactly one Java source file with a public class named Main and a main(String[]) method. No package line.
- Same I/O contract as the COBOL program: read each input from standard input, one value per line, in ACCEPT order.
  Print each output to standard output, one value per line, in DISPLAY order. Print numbers as plain decimals with no grouping separators.
- Preserve the business logic exactly. Use java.math.BigDecimal for all decimal arithmetic.
- Put the business rule in a separate, well-named static method so it is readable.
- Only use the Java standard library.
Reply with a single \`\`\`java code block and nothing else.`;

module.exports = { SYSTEM, extractJava, failureFeedback };

function extractJava(text) {
  const m = text.match(/```(?:java)?\s*\n([\s\S]*?)```/);
  return (m ? m[1] : text).trim() + '\n';
}

function compileCheck(javaSrc) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacylift-javac-'));
  const r = compileJava(javaSrc, dir);
  fs.rmSync(dir, { recursive: true, force: true });
  return r;
}

function failureFeedback(report) {
  const failing = report.cases.filter((c) => c.result !== 'PASS');
  const rows = failing
    .map((c) => `- ${c.id} input [${c.input.join(', ')}]: COBOL printed [${(c.cobol || []).join(', ')}], your Java printed [${(c.java || []).join(', ')}]${c.reason && c.result !== 'FAIL' ? ` (${c.reason})` : ''}`)
    .join('\n');
  return `Your Java was compiled and run against the original COBOL on the same inputs. ${failing.length} of ${report.summary.total} test cases do not match. The COBOL output is the ground truth:\n${rows}\n\nFind the semantic difference between the COBOL and your Java (for example numeric precision, truncation versus rounding, or boundary conditions), fix it, and reply with the complete corrected Java file in a single \`\`\`java block.`;
}

async function main() {
  const args = process.argv.slice(2);
  const sampleDir = args[0];
  if (!sampleDir) {
    console.error('usage: node harness/convert.js <sample-dir> [--fix] [--fix-rounds N] [--compile-retries N] [--cached]');
    process.exit(2);
  }
  const has = (f) => args.includes(f);
  const num = (f, d) => (args.indexOf(f) >= 0 ? Number(args[args.indexOf(f) + 1]) : d);
  const fixRounds = has('--fix') ? num('--fix-rounds', 3) : 0;
  const compileRetries = num('--compile-retries', 2);

  const spec = JSON.parse(fs.readFileSync(path.join(sampleDir, 'tests.json'), 'utf8'));
  const cobolSrc = fs.readFileSync(path.join(sampleDir, `${spec.program}.cbl`), 'utf8');
  const outRoot = path.join(__dirname, '..', 'generated', spec.program);
  const latestDir = path.join(outRoot, 'latest');

  if (has('--cached')) {
    const cached = path.join(latestDir, 'Main.java');
    if (!fs.existsSync(cached)) throw new Error(`no cached translation at ${cached}; run once without --cached`);
    const report = verify(sampleDir, cached);
    printReport(report);
    process.exit(report.summary.passed === report.summary.total ? 0 : 1);
  }

  config(); // fail fast if GEMINI_API_KEY is missing
  const runDir = path.join(outRoot, new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(runDir, { recursive: true });
  const history = [];

  const conversation = [
    {
      role: 'user',
      text: `Translate this COBOL program (${spec.program}) to Java.\nInputs, in order: ${spec.inputs.join(', ')}.\nOutputs, in order: ${spec.outputs.join(', ')}.\n\n\`\`\`cobol\n${cobolSrc}\`\`\``,
    },
  ];

  let report = null;
  let javaFile = null;
  for (let round = 0; round <= fixRounds; round++) {
    // Generate, then make it compile.
    let compiled = false;
    for (let attempt = 0; attempt <= compileRetries; attempt++) {
      const label = `round${round}-attempt${attempt}`;
      process.stdout.write(`[${label}] asking Gemini... `);
      const { text, model } = await generate(conversation, { system: SYSTEM });
      const java = extractJava(text);
      conversation.push({ role: 'model', text });
      javaFile = path.join(runDir, label, 'Main.java');
      fs.mkdirSync(path.dirname(javaFile), { recursive: true });
      fs.writeFileSync(javaFile, java);
      const c = compileCheck(javaFile);
      history.push({ label, model, compiled: c.ok, compileLog: c.ok ? null : c.log });
      if (c.ok) {
        console.log(`compiled (${model})`);
        compiled = true;
        break;
      }
      console.log('javac failed');
      conversation.push({
        role: 'user',
        text: `javac reported these errors. Reply with the complete corrected file in a single \`\`\`java block.\n\n${c.log}`,
      });
    }
    if (!compiled) {
      console.log(`\nGenerated Java still does not compile after ${compileRetries + 1} attempts. See ${runDir}`);
      break;
    }

    report = verify(sampleDir, javaFile);
    history[history.length - 1].verification = report.summary;
    printReport(report);
    if (report.summary.passed === report.summary.total) break;
    if (round < fixRounds) {
      console.log(`\nSending ${report.summary.total - report.summary.passed} mismatches back to Gemini (fix round ${round + 1}/${fixRounds})...`);
      conversation.push({ role: 'user', text: failureFeedback(report) });
    }
  }

  fs.writeFileSync(path.join(runDir, 'history.json'), JSON.stringify({ program: spec.program, history, finalReport: report }, null, 2));
  if (javaFile && fs.existsSync(javaFile)) {
    fs.mkdirSync(latestDir, { recursive: true });
    fs.copyFileSync(javaFile, path.join(latestDir, 'Main.java'));
    if (report) fs.writeFileSync(path.join(latestDir, 'report.json'), JSON.stringify(report, null, 2));
  }
  const ok = report && report.summary.passed === report.summary.total;
  console.log(`\n${ok ? 'VERIFIED' : 'NOT VERIFIED'}: ${spec.program}. Attempts saved in ${path.relative(process.cwd(), runDir)}`);
  process.exit(ok ? 0 : 1);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`error: ${e.message}`);
    process.exit(2);
  });
}
