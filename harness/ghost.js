// Ghost Logic Eliminator: finds POTENTIAL dead or unused logic in a fixed-format
// COBOL program before it is modernised, with the evidence for each finding.
//
// Nothing here deletes anything on its own. scan() only reports findings.
// eliminate() builds a cleaned copy of the source from the findings a human
// approved, and the server then runs the existing verifier (original COBOL vs
// cleaned COBOL on every test case) to show whether behaviour was preserved.
//
// What it detects (rule-based, a documented subset of COBOL, no AI):
//   - unreachable paragraphs: no PERFORM or GO TO from reachable code, and
//     control cannot fall into them
//   - unused data items: declared in WORKING-STORAGE, never referenced, or
//     referenced only inside other findings
//   - never-taken branches: IF <switch> = <literal> where the switch has a
//     VALUE and nothing in the program ever changes it
// Optional dynamic evidence: the COBOL is built with GnuCOBOL tracing
// (cobc -ftraceall) and run on the sample's test cases, which shows which
// lines actually executed.

const fs = require('fs');
const os = require('os');
const path = require('path');

const TERMINATORS = /^(STOP\s+RUN|GOBACK|EXIT\s+PROGRAM|GO\s+TO\b)/;
const NOT_A_LABEL = /^(EXIT|CONTINUE|GOBACK|ELSE|END-[A-Z]+)\.?$/;

// Same column rules as analyze.js: indicator in column 7, code in columns 8-72.
function codeOf(raw) {
  const ind = raw.charAt(6);
  if (ind === '*' || ind === '/') return '';
  const body = raw.length > 7 ? raw.slice(7, 72) : '';
  const i = body.indexOf('*>');
  return (i >= 0 ? body.slice(0, i) : body).replace(/\s+$/, '');
}
const wordRe = (name) => new RegExp(`(?<![A-Z0-9-])${name.replace(/[-]/g, '\\-')}(?![A-Z0-9-])`, 'i');
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

function parse(source) {
  const raw = source.split(/\r?\n/);
  const out = { raw, items: [], paragraphs: [], procLine: null, wsLines: [null, null], hasAlter: false, notes: [] };
  let division = null;
  let section = null;
  let cur = null;
  raw.forEach((line, idx) => {
    const n = idx + 1;
    const code = codeOf(line);
    const t = code.trim();
    if (!t) return;
    const up = t.toUpperCase();
    const div = up.match(/^([A-Z-]+)\s+DIVISION\b/);
    if (div) {
      division = div[1];
      if (division === 'PROCEDURE') out.procLine = n;
      return;
    }
    if (division === 'DATA') {
      const sec = up.match(/^([A-Z-]+)\s+SECTION\./);
      if (sec) {
        section = sec[1];
        if (section === 'WORKING-STORAGE') out.wsLines[0] = n;
        return;
      }
      const m = up.match(/^(\d{1,2})\s+([A-Z0-9-]+)(.*)$/);
      if (m) {
        const rest = m[3];
        const value = rest.match(/\bVALUE\s+(?:IS\s+)?('[^']*'|"[^"]*"|[+-]?\d+(?:\.\d+)?|ZEROS?|ZEROES|SPACES?)/);
        out.items.push({ level: Number(m[1]), name: m[2], line: n, endLine: n, section, pic: (rest.match(/\bPIC(?:TURE)?\s+(?:IS\s+)?(\S+?)\.?(?:\s|$)/) || [])[1] || null, value: value ? value[1] : null, redefines: /\bREDEFINES\b/.test(rest), text: t });
      } else if (out.items.length) {
        out.items[out.items.length - 1].endLine = n; // continuation of the previous declaration
        out.items[out.items.length - 1].text += ' ' + t;
      }
      return;
    }
    if (division !== 'PROCEDURE') return;
    if (/\bALTER\b/.test(up)) out.hasAlter = true;
    // A paragraph or section label starts in area A (column 8) and is a single name.
    const label = line.charAt(7) !== ' ' && up.match(/^([A-Z0-9][A-Z0-9-]*)(\s+SECTION)?\.$/);
    if (label && !NOT_A_LABEL.test(up)) {
      cur = { name: label[1], section: !!label[2], line: n, endLine: n, code: [] };
      out.paragraphs.push(cur);
      return;
    }
    if (!cur) {
      cur = { name: '(start of PROCEDURE DIVISION)', implicit: true, line: n, endLine: n, code: [] };
      out.paragraphs.push(cur);
    }
    cur.code.push({ line: n, text: up });
    cur.endLine = n;
  });
  // A paragraph's extent runs to the line before the next label.
  out.paragraphs.forEach((p, i) => {
    const next = out.paragraphs[i + 1];
    p.endLine = next ? next.line - 1 : raw.length;
    while (p.endLine > p.line && !raw[p.endLine - 1].trim()) p.endLine--;
    const last = p.code[p.code.length - 1];
    p.terminates = !!last && TERMINATORS.test(last.text.replace(/\.$/, ''));
    p.lastText = last ? last.text.replace(/\.$/, '') : '';
  });
  // Parent/child structure of data items (by level number).
  const stack = [];
  for (const it of out.items) {
    if (it.level === 66 || it.level === 77) stack.length = 0;
    while (stack.length && stack[stack.length - 1].level >= it.level && it.level !== 88) stack.pop();
    it.parent = it.level === 88 || it.level === 66 ? stack[stack.length - 1] || null : stack[stack.length - 1] || null;
    it.children = [];
    if (it.parent) it.parent.children.push(it);
    if (it.level !== 88 && it.level !== 66) stack.push(it);
  }
  for (const it of out.items) {
    let end = it.endLine;
    const walk = (x) => x.children.forEach((c) => { end = Math.max(end, c.endLine); walk(c); });
    walk(it);
    it.blockEnd = end;
  }
  return out;
}

function references(p) {
  const perform = [];
  const goTo = [];
  for (const c of p.code) {
    for (const m of c.text.matchAll(/\bPERFORM\s+([A-Z0-9][A-Z0-9-]*)(?:\s+(?:THRU|THROUGH)\s+([A-Z0-9][A-Z0-9-]*))?/g)) {
      if (/^(VARYING|UNTIL|WITH|TEST)$/.test(m[1]) || /^\d+$/.test(m[1])) continue;
      perform.push({ from: m[1], thru: m[2] || null, line: c.line });
    }
    const g = c.text.match(/\bGO\s+TO\s+([A-Z0-9 -]+?)(?:\s+DEPENDING\b.*)?\.?$/);
    if (g) g[1].trim().split(/\s+/).forEach((name) => goTo.push({ to: name, line: c.line }));
  }
  return { perform, goTo };
}

// Which paragraphs can run, starting from the top of the PROCEDURE DIVISION.
function reachability(paras) {
  const idx = Object.fromEntries(paras.map((p, i) => [p.name, i]));
  const reached = new Map(); // index -> how it was first reached
  const fallEntered = new Set();
  const queue = [];
  const add = (i, how) => {
    if (i === undefined || i < 0 || i >= paras.length) return;
    if (!reached.has(i)) {
      reached.set(i, how);
      queue.push(i);
    }
  };
  const enterFall = (i, how) => {
    for (let j = i; j < paras.length; j++) {
      if (fallEntered.has(j)) break;
      fallEntered.add(j);
      add(j, j === i ? how : `falls through from ${paras[j - 1].name}`);
      if (paras[j].terminates) break;
    }
  };
  const sectionSpan = (i) => {
    const out = [i];
    for (let j = i + 1; j < paras.length && !paras[j].section; j++) out.push(j);
    return out;
  };
  if (paras.length) enterFall(0, 'entry point');
  while (queue.length) {
    const i = queue.shift();
    const { perform, goTo } = references(paras[i]);
    for (const r of perform) {
      const a = idx[r.from];
      if (a === undefined) continue;
      const b = r.thru ? idx[r.thru] : a;
      for (let k = a; k <= (b ?? a); k++) {
        if (paras[k].section) sectionSpan(k).forEach((s) => add(s, `PERFORM ${r.from}${r.thru ? ' THRU ' + r.thru : ''} at line ${r.line}`));
        else add(k, `PERFORM ${r.from}${r.thru ? ' THRU ' + r.thru : ''} at line ${r.line}`);
      }
    }
    for (const r of goTo) if (idx[r.to] !== undefined) enterFall(idx[r.to], `GO TO ${r.to} at line ${r.line}`);
  }
  return { reached, fallEntered };
}

// Find the END-IF (and ELSE) that belong to the IF on code line k of a paragraph.
function ifSpan(code, k) {
  let depth = 0;
  let elseLine = null;
  for (let j = k; j < code.length; j++) {
    const t = code[j].text;
    if (/^IF\b/.test(t)) depth++;
    if (/^ELSE\b/.test(t) && depth === 1) elseLine = code[j].line;
    if (/^END-IF\b/.test(t)) {
      depth--;
      if (depth === 0) return { ifLine: code[k].line, elseLine, endLine: code[j].line, endHasPeriod: /\.$/.test(t) };
    }
    if (j > k && /\.$/.test(t) && depth > 0 && !/^END-IF\b/.test(t)) return null; // sentence ended without END-IF
  }
  return null;
}

const unquote = (v) => (v == null ? null : /^['"]/.test(v) ? v.slice(1, -1) : /^ZERO/.test(v) ? '0' : /^SPACE/.test(v) ? ' ' : String(Number(v)));

function scan(source, { coverage = null } = {}) {
  const p = parse(source);
  const findings = [];
  const notes = [];
  if (p.procLine == null) return { findings, notes: ['No PROCEDURE DIVISION found.'], summary: summarize(findings), coverage };
  if (p.hasAlter) notes.push('ALTER found: paragraph targets can change at run time, so no paragraph is reported as unreachable.');
  const executed = coverage && coverage.available ? new Set(coverage.executedLines) : null;
  const ranOn = (lines) => (executed ? lines.filter((l) => executed.has(l)) : []);
  const covText = (lines) => {
    if (!executed) return null;
    const hit = ranOn(lines);
    return hit.length ? `Contradiction: lines ${hit.join(', ')} DID execute during the test run. Do not remove.` : `Not executed by any of the ${coverage.tests} test cases (instrumented GnuCOBOL run).`;
  };
  let n = 0;
  const id = () => `G-${String(++n).padStart(2, '0')}`;

  // ---- 1. unreachable paragraphs ----
  const paras = p.paragraphs;
  const { reached, fallEntered } = reachability(paras);
  const deadPara = new Map(); // paragraph index -> finding
  if (!p.hasAlter) {
    paras.forEach((para, i) => {
      if (reached.has(i) || para.implicit) return;
      const callers = [];
      paras.forEach((q, j) => {
        const r = references(q);
        if (r.perform.some((x) => x.from === para.name || x.thru === para.name) || r.goTo.some((x) => x.to === para.name)) callers.push(j);
      });
      const prev = paras[i - 1];
      const evidence = [];
      evidence.push(callers.length ? `Only called from ${callers.map((j) => paras[j].name).join(', ')}, which can never run itself.` : `No PERFORM or GO TO anywhere in the program names ${para.name}.`);
      if (prev) evidence.push(prev.terminates && fallEntered.has(i - 1) ? `Control cannot fall into it: the paragraph before it (${prev.name}) ends with ${prev.lastText.split(/\s+/).slice(0, 2).join(' ')}.` : `Control cannot fall into it: the paragraph before it (${prev.name}) is only entered by PERFORM, which returns at its end.`);
      const lines = range(para.line, para.endLine);
      const cov = covText(para.code.map((c) => c.line));
      if (cov) evidence.push(cov);
      const contradicted = executed && ranOn(para.code.map((c) => c.line)).length > 0;
      const f = {
        id: id(),
        kind: 'unreachable-paragraph',
        title: `Paragraph ${para.name} is never executed`,
        name: para.name,
        lines: [para.line, para.endLine],
        removeLines: lines,
        callers: callers.map((j) => paras[j].name),
        confidence: contradicted ? 'low' : executed ? 'high' : 'medium',
        evidence,
        dependsOn: [],
        removable: !contradicted,
      };
      deadPara.set(i, f);
      findings.push(f);
    });
    // Paragraphs only called from dead paragraphs depend on those findings being removed too? No:
    // removing a callee alone would leave a dangling PERFORM in the caller, so the callee depends on the caller.
    for (const f of deadPara.values()) {
      f.dependsOn = f.callers.map((name) => [...deadPara.values()].find((g) => g.name === name)?.id).filter(Boolean);
    }
  }

  // ---- 2. never-taken branches behind a switch that never changes ----
  const procCode = paras.flatMap((q, i) => q.code.map((c) => ({ ...c, para: i })));
  const deadLine = (l) => [...deadPara.values()].some((f) => l >= f.lines[0] && l <= f.lines[1]);
  const itemsByName = Object.fromEntries(p.items.map((it) => [it.name, it]));
  const modified = (name) => procCode.some((c) => wordRe(name).test(c.text) && !/^(IF|WHEN|EVALUATE|DISPLAY|ELSE|END-)/.test(c.text) && !/\bUNTIL\b/.test(c.text.split(name)[0] || ''));
  paras.forEach((para, i) => {
    if (deadPara.has(i)) return;
    para.code.forEach((c, k) => {
      const m = c.text.match(/^IF\s+([A-Z0-9-]+)\s+(NOT\s+)?(?:=|EQUAL(?:\s+TO)?)\s+('[^']*'|"[^"]*"|[+-]?\d+(?:\.\d+)?)\s*$/);
      if (!m) return;
      const item = itemsByName[m[1]];
      if (!item || item.section !== 'WORKING-STORAGE' || item.value == null || item.redefines || item.children.length || (item.parent && item.parent.level !== 88)) return;
      if (item.parent) return; // part of a group: a MOVE to the group could change it
      if (modified(item.name)) return;
      const constant = unquote(item.value);
      const lit = unquote(m[3]);
      const isTrue = m[2] ? constant !== lit : constant === lit;
      if (isTrue) return;
      const span = ifSpan(para.code, k);
      if (!span) return;
      const thenLines = range(span.ifLine, (span.elseLine || span.endLine) - 1).filter((l) => l !== span.ifLine);
      const removeLines = span.elseLine ? [...range(span.ifLine, span.elseLine), span.endLine] : range(span.ifLine, span.endLine);
      const evidence = [
        `${item.name} starts as ${item.value} (VALUE clause, line ${item.line}) and no statement in the program ever changes it.`,
        `So the condition ${m[1]} ${m[2] ? 'NOT ' : ''}= ${m[3]} is always false and the lines inside the IF never run.`,
      ];
      const cov = covText(thenLines);
      if (cov) evidence.push(cov);
      evidence.push('Check with the business owner: in a real system a switch like this may once have been set by a recompile or a patched copybook.');
      const contradicted = executed && ranOn(thenLines).length > 0;
      findings.push({
        id: id(),
        kind: 'dead-branch',
        title: `Branch IF ${m[1]} ${m[2] ? 'NOT ' : ''}= ${m[3]} can never be taken`,
        name: item.name,
        lines: [span.ifLine, span.endLine],
        removeLines,
        keptLines: span.elseLine ? range(span.elseLine + 1, span.endLine - 1) : [],
        confidence: contradicted ? 'low' : 'medium',
        evidence,
        dependsOn: [],
        removable: !contradicted && !span.endHasPeriod,
        note: span.endHasPeriod ? 'The END-IF ends a sentence (period), so this branch has to be removed by hand.' : span.elseLine ? 'The ELSE body is kept; only the IF, the never-taken lines and END-IF are removed.' : null,
      });
    });
  });

  // ---- 3. unused data items ----
  const ghostLinesOf = (f) => (f.kind === 'dead-branch' ? f.removeLines : range(f.lines[0], f.lines[1]));
  const dataText = p.items.map((it) => ({ name: it.name, text: it.text.toUpperCase() }));
  const usedIn = (name) => procCode.filter((c) => wordRe(name).test(c.text)).map((c) => c.line);
  const familyNames = (it) => {
    const names = [it.name];
    const walk = (x) => x.children.forEach((c) => { names.push(c.name); walk(c); });
    walk(it);
    return names;
  };
  const ancestorsUsed = (it) => {
    for (let a = it.parent; a; a = a.parent) if (usedIn(a.name).length) return true;
    return false;
  };
  const flagged = new Set();
  for (const it of p.items) {
    if (it.section !== 'WORKING-STORAGE' || it.name === 'FILLER' || it.level === 88 || it.level === 66) continue;
    if (it.parent && flagged.has(it.parent.name)) continue;
    if (ancestorsUsed(it)) continue;
    const names = familyNames(it);
    if (dataText.some((d) => !names.includes(d.name) && names.some((nm) => wordRe(nm).test(d.text.replace(/^\d+\s+[A-Z0-9-]+/, ''))))) continue; // REDEFINES / DEPENDING ON etc.
    const refLines = [...new Set(names.flatMap(usedIn))].sort((a, b) => a - b);
    const ghostRefs = refLines.map((l) => findings.find((f) => ghostLinesOf(f).includes(l)));
    if (ghostRefs.some((g) => !g)) continue; // used by live code
    const deps = [...new Set(ghostRefs.map((g) => g.id))];
    flagged.add(it.name);
    const evidence = [];
    if (!refLines.length) evidence.push(`${it.name} is declared on line ${it.line} but no statement in the PROCEDURE DIVISION uses it${it.children.length ? ', nor any of its sub-fields' : ''}.`);
    else evidence.push(`${it.name} is only used on line${refLines.length > 1 ? 's' : ''} ${refLines.join(', ')}, inside ${deps.join(', ')}, which ${deps.length > 1 ? 'are' : 'is'} itself potential ghost logic.`);
    evidence.push('A data declaration has no behaviour of its own; removing it can only break the build, which the verification step would show.');
    const depFindings = deps.map((d) => findings.find((f) => f.id === d));
    const conf = depFindings.some((f) => f.confidence === 'low') ? 'low' : depFindings.some((f) => f.confidence === 'medium') ? 'medium' : 'high';
    findings.push({
      id: id(),
      kind: 'unused-variable',
      title: refLines.length ? `${it.name} is only used by ghost logic` : `${it.name} is never used`,
      name: it.name,
      lines: [it.line, it.blockEnd],
      removeLines: range(it.line, it.blockEnd),
      confidence: conf,
      evidence,
      dependsOn: deps,
      removable: true,
      note: deps.length ? `Eliminate ${deps.join(' and ')} first, or together with this one.` : null,
    });
  }

  return { programId: (source.match(/PROGRAM-ID\.\s*([A-Z0-9-]+)/i) || [])[1] || null, findings, notes, summary: summarize(findings), coverage: coverage && { available: coverage.available, tests: coverage.tests, error: coverage.error || null, executedLines: coverage.executedLines } };
}

function summarize(findings) {
  const by = (k) => findings.filter((f) => f.kind === k).length;
  return { total: findings.length, unreachableParagraphs: by('unreachable-paragraph'), unusedVariables: by('unused-variable'), obsoleteLogic: by('dead-branch') };
}

// Build the cleaned source from the findings a reviewer approved.
function eliminate(source, findings, approvedIds) {
  const approved = new Set(approvedIds);
  const chosen = findings.filter((f) => approved.has(f.id));
  if (!chosen.length) throw Object.assign(new Error('approve at least one finding before eliminating'), { status: 400 });
  for (const id of approved) if (!findings.some((f) => f.id === id)) throw Object.assign(new Error(`unknown finding ${id}`), { status: 400 });
  for (const f of chosen) {
    if (!f.removable) throw Object.assign(new Error(`${f.id} cannot be removed automatically: ${f.note || 'its evidence is contradicted by the test run'}`), { status: 400 });
    const missing = f.dependsOn.filter((d) => !approved.has(d));
    if (missing.length) throw Object.assign(new Error(`${f.id} (${f.name}) is still used by ${missing.join(', ')}. Approve ${missing.join(', ')} too, or reject ${f.id}.`), { status: 400 });
  }
  const raw = source.split(/\r?\n/);
  const trailingNewline = /\n$/.test(source);
  const drop = new Map(); // line -> finding id
  for (const f of chosen) for (const l of f.removeLines) drop.set(l, f.id);
  const out = [];
  const removed = [];
  const marked = new Set();
  raw.forEach((line, idx) => {
    const n = idx + 1;
    const fid = drop.get(n);
    if (!fid) return out.push(line);
    if (!marked.has(fid)) {
      const f = chosen.find((x) => x.id === fid);
      out.push(`      *> LegacyLift Ghost Logic: removed ${fid} (${f.title}).`);
      marked.add(fid);
    }
    removed.push({ id: fid, line: n, text: line });
  });
  let cleaned = out.join('\n');
  if (trailingNewline && !cleaned.endsWith('\n')) cleaned += '\n';
  return { cleanedSource: cleaned, removed, eliminated: chosen.map((f) => f.id) };
}

// Run the COBOL program, built with GnuCOBOL tracing, on every test case and
// collect the source lines that executed. Uses the same process runner as the verifier.
async function traceCoverage(cobolPath, cases, runProc) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'legacylift-ghost-'));
  try {
    const exe = path.join(work, 'traced' + (process.platform === 'win32' ? '.exe' : ''));
    const c = await runProc('cobc', ['-x', '-ftraceall', '-o', exe, cobolPath], { timeout: 60000 });
    if (c.status !== 0) return { available: false, tests: 0, executedLines: [], error: (c.stderr || c.stdout).trim().split('\n')[0] };
    const lines = new Set();
    const file = path.basename(cobolPath);
    for (let i = 0; i < cases.length; i++) {
      const traceFile = path.join(work, `trace-${i}.txt`);
      // runProc spawns synchronously, so the trace variables are only seen by this child.
      process.env.COB_SET_TRACE = 'Y';
      process.env.COB_TRACE_FILE = traceFile;
      let run;
      try {
        run = runProc(exe, [], { input: cases[i].input.join('\n') + '\n' });
      } finally {
        delete process.env.COB_SET_TRACE;
        delete process.env.COB_TRACE_FILE;
      }
      await run;
      if (!fs.existsSync(traceFile)) continue;
      let src = null;
      for (const l of fs.readFileSync(traceFile, 'utf8').split(/\r?\n/)) {
        const s = l.match(/^Source:\s+'(.*)'/);
        if (s) src = s[1];
        const m = l.match(/Line:\s+(\d+)/);
        if (m && (!src || path.basename(src) === file)) lines.add(Number(m[1]));
      }
    }
    if (!lines.size) return { available: false, tests: cases.length, executedLines: [], error: 'this GnuCOBOL build wrote no trace output' };
    return { available: true, tests: cases.length, executedLines: [...lines].sort((a, b) => a - b) };
  } catch (e) {
    return { available: false, tests: 0, executedLines: [], error: e.message };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { scan, eliminate, traceCoverage, parse };

if (require.main === module) {
  const src = fs.readFileSync(process.argv[2], 'utf8');
  console.log(JSON.stringify(scan(src), null, 2));
}
