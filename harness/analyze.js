// Static analysis of a fixed-format COBOL program, without AI.
// Extracts the program id, divisions, data fields (with PIC precision),
// procedure statements and business rules, each linked to its source lines.
// This is rule-based parsing of a documented subset of COBOL, not a full parser.

const VERBS = ['ACCEPT', 'DISPLAY', 'COMPUTE', 'MOVE', 'ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE', 'IF', 'ELSE', 'END-IF', 'EVALUATE', 'WHEN', 'END-EVALUATE', 'PERFORM', 'END-PERFORM', 'CALL', 'STOP', 'GOBACK', 'OPEN', 'CLOSE', 'READ', 'WRITE', 'EXEC'];
const ARITH = new Set(['COMPUTE', 'MOVE', 'ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE']);

function codeOf(raw) {
  const ind = raw.charAt(6);
  if (ind === '*' || ind === '/') return '';
  const body = raw.length > 7 ? raw.slice(7, 72) : '';
  const i = body.indexOf('*>');
  return (i >= 0 ? body.slice(0, i) : body).replace(/\s+$/, '');
}

function picInfo(pic) {
  const p = pic.toUpperCase();
  const expand = (s) => s.replace(/([9XAZ])\((\d+)\)/g, (_, c, n) => c.repeat(Number(n)));
  const e = expand(p);
  const v = e.indexOf('V');
  const dot = e.indexOf('.');
  const decimals = v >= 0 ? (e.slice(v + 1).match(/9/g) || []).length : dot >= 0 ? (e.slice(dot + 1).match(/[9Z]/g) || []).length : 0;
  const numeric = /^[S9VZ.,+\-()0-9]+$/.test(p) && !/X|A/.test(e);
  const edited = /[Z.,+\-]/.test(e);
  return { numeric, decimals, edited, signed: e.startsWith('S') };
}

function analyze(source) {
  const rawLines = source.split(/\r?\n/);
  const out = { programId: null, divisions: [], fields: [], statements: [], rules: [], calls: [], inputs: [], outputs: [], warnings: [] };
  let inProcedure = false;
  let current = null;

  rawLines.forEach((raw, idx) => {
    const line = idx + 1;
    const code = codeOf(raw);
    const t = code.trim();
    if (!t) return;
    const up = t.toUpperCase();

    const div = up.match(/^([A-Z-]+)\s+DIVISION\b/);
    if (div) {
      out.divisions.push({ name: div[1], line });
      inProcedure = div[1] === 'PROCEDURE';
      return;
    }
    const pid = up.match(/^PROGRAM-ID\.\s*([A-Z0-9-]+)/);
    if (pid) out.programId = pid[1];

    if (!inProcedure) {
      const f = t.match(/^(\d{2})\s+([A-Za-z0-9-]+)\s+PIC(?:TURE)?\s+([^\s.]+(?:\.[^\s.]+)*?)(?:\s+(?:USAGE\s+(?:IS\s+)?)?(COMP(?:UTATIONAL)?(?:-\d)?|BINARY|PACKED-DECIMAL|DISPLAY))?\.?$/i);
      if (f) out.fields.push({ level: f[1], name: f[2].toUpperCase(), pic: f[3].toUpperCase(), usage: (f[4] || 'DISPLAY').toUpperCase(), line, ...picInfo(f[3]) });
      return;
    }

    const verb = VERBS.find((v) => up === v || up.startsWith(v + ' ') || up.startsWith(v + '.'));
    if (verb) {
      current = { verb, text: t.replace(/\.$/, ''), line, endLine: line };
      out.statements.push(current);
    } else if (current) {
      current.text += ' ' + t.replace(/\.$/, '');
      current.endLine = line;
    }
  });

  const fieldByName = Object.fromEntries(out.fields.map((f) => [f.name, f]));
  const conds = [];
  let n = 0;
  for (const s of out.statements) {
    const up = s.text.toUpperCase();
    if (s.verb === 'IF') conds.push({ text: s.text.slice(3).trim(), negated: false, line: s.line });
    else if (s.verb === 'ELSE' && conds.length) conds[conds.length - 1].negated = true;
    else if (s.verb === 'END-IF') conds.pop();
    else if (s.verb === 'EVALUATE') conds.push({ text: '', evaluate: s.text.slice(9).trim(), line: s.line });
    else if (s.verb === 'WHEN' && conds.length) {
      const w = s.text.slice(5).trim();
      const top = conds[conds.length - 1];
      const base = /^OTHER$/i.test(w) ? '' : top.evaluate && !/^TRUE$/i.test(top.evaluate) ? `${top.evaluate} = ${w}` : w;
      top.whenCount = (top.whenCount || 0) + 1;
      top.text = !base ? 'no earlier WHEN matched' : top.whenCount > 1 ? `no earlier WHEN matched AND ${base}` : base;
      top.line = s.line;
    } else if (s.verb === 'END-EVALUATE') conds.pop();
    else if (s.verb === 'PERFORM' && /^PERFORM\s+(VARYING|UNTIL|WITH|\d+\s+TIMES)\b/.test(up)) conds.push({ text: `inside loop (${s.text.slice(8).trim()})`, line: s.line });
    else if (s.verb === 'END-PERFORM') conds.pop();
    else if (s.verb === 'ACCEPT') out.inputs.push({ name: s.text.slice(7).trim().toUpperCase(), line: s.line });
    else if (s.verb === 'DISPLAY') out.outputs.push({ expr: s.text.slice(8).trim(), line: s.line });
    else if (s.verb === 'CALL') out.calls.push({ target: s.text.slice(5).trim(), line: s.line });

    if (ARITH.has(s.verb) && conds.length) {
      const when = conds.filter((c) => c.text).map((c) => (c.negated ? `NOT (${c.text})` : c.text));
      out.rules.push({ id: `R-${String(++n).padStart(2, '0')}`, kind: 'business', when: when.join(' AND '), action: s.text, lines: [conds[0].line, s.endLine] });
    }
    if (s.verb === 'COMPUTE') {
      const m = up.match(/^COMPUTE\s+([A-Z0-9-]+)(\s+ROUNDED)?\s*=/);
      const target = m && fieldByName[m[1]];
      if (target && target.numeric && !/FUNCTION\s+NUMVAL/.test(up)) {
        out.rules.push({
          id: `R-${String(++n).padStart(2, '0')}`,
          kind: 'precision',
          when: '',
          action: m[2]
            ? `${target.name} is ROUNDED to ${target.decimals} decimals (half away from zero)`
            : `${target.name} is TRUNCATED to ${target.decimals} decimals (no ROUNDED clause)`,
          lines: [s.line, s.endLine],
        });
      }
    }
    if (s.verb === 'MOVE') {
      const m = up.match(/^MOVE\s+([A-Z0-9-]+)\s+TO\s+([A-Z0-9-]+)$/);
      const from = m && fieldByName[m[1]];
      const to = m && fieldByName[m[2]];
      if (from && to && from.signed && to.numeric && !to.signed && !to.edited) {
        out.rules.push({ id: `R-${String(++n).padStart(2, '0')}`, kind: 'precision', when: '', action: `${to.name} is unsigned: MOVE from signed ${from.name} drops the sign (a negative value is stored as positive)`, lines: [s.line, s.endLine] });
      }
    }
  }
  if (out.calls.length) out.warnings.push(`${out.calls.length} external CALL(s) found. External programs are flagged, never stubbed.`);
  if (!out.programId) out.warnings.push('No PROGRAM-ID found.');
  return out;
}

module.exports = { analyze };

if (require.main === module) {
  const fs = require('fs');
  console.log(JSON.stringify(analyze(fs.readFileSync(process.argv[2], 'utf8')), null, 2));
}
