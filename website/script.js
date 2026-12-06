// LegacyLift site v2: nav, text and scroll animations, pipeline simulation, report, live demo.
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = ms => new Promise(r => setTimeout(r, reduced ? 0 : ms));

/* ---------- nav ---------- */
const nav = document.querySelector('.nav');
const toggle = document.querySelector('.nav-toggle');
const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 20);
window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
toggle.addEventListener('click', () => {
  const open = nav.classList.toggle('open');
  toggle.setAttribute('aria-expanded', String(open));
});
document.querySelectorAll('.nav-links a').forEach(a => a.addEventListener('click', () => {
  nav.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false');
}));

/* ---------- split headings into words ---------- */
document.querySelectorAll('.split').forEach(el => {
  let i = 0;
  const wrap = node => {
    [...node.childNodes].forEach(n => {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach(part => {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.append(part); return; }
          const s = document.createElement('span');
          s.className = 'w'; s.textContent = part;
          s.style.transitionDelay = (i++ * 70) + 'ms';
          frag.append(s);
        });
        n.replaceWith(frag);
      } else if (n.nodeType === 1 && n.tagName !== 'BR') wrap(n);
    });
  };
  wrap(el);
});

/* ---------- reveal on scroll ---------- */
const io = new IntersectionObserver(entries => entries.forEach(e => {
  if (!e.isIntersecting) return;
  e.target.classList.add('in'); io.unobserve(e.target);
}), { threshold: 0.15 });
document.querySelectorAll('.reveal, .split').forEach((el, i) => {
  if (el.classList.contains('reveal')) {
    const sib = [...el.parentElement.children].filter(c => c.classList.contains('reveal'));
    el.style.transitionDelay = (sib.indexOf(el) * 90) + 'ms';
  }
  io.observe(el);
});

/* ---------- pointer glow and card spotlight ---------- */
const glow = document.querySelector('.cursor-glow');
window.addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse') return;
  document.body.classList.add('has-pointer');
  glow.style.left = e.clientX + 'px'; glow.style.top = e.clientY + 'px';
}, { passive: true });
document.querySelectorAll('.spot').forEach(card => card.addEventListener('pointermove', e => {
  const r = card.getBoundingClientRect();
  card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
  card.style.setProperty('--my', (e.clientY - r.top) + 'px');
}));

/* ---------- hero: duplicate the card stack for a seamless loop ---------- */
const stack = document.getElementById('runstack');
[...stack.children].forEach(c => stack.append(c.cloneNode(true)));
[...stack.children].forEach(c => stack.append(c.cloneNode(true)));

/* ---------- pipeline simulation ---------- */
const PROGS = {
  INTCALC: { title: 'INTCALC conversion', first: [1,1,1,0,1,1,0,0,1,1], fix: true },
  FEECALC: { title: 'FEECALC conversion', first: [1,1,1,1,1,1,1,1,1,1] },
  PAYCALC: { title: 'PAYCALC conversion', first: [1,1,1,1,1,1,1,1,1,1] },
};
const steps = [...document.querySelectorAll('#pipeline li')];
const dotsEl = document.getElementById('dots');
const verdictLine = document.getElementById('verdict-line');
const runCount = document.getElementById('run-count');
const title = document.getElementById('pm-title');
for (let i = 1; i <= 10; i++) { const d = document.createElement('span'); d.className = 'dot'; d.textContent = 'T' + String(i).padStart(2, '0'); dotsEl.append(d); }
const dots = [...dotsEl.children];
let current = 'INTCALC', token = 0, runs = 0;

function resetPanel() {
  steps.forEach(s => { s.className = ''; s.querySelector('time').textContent = ''; });
  dots.forEach(d => d.className = 'dot');
  verdictLine.className = 'verdict-line'; verdictLine.textContent = 'Running…';
}
async function step(i, ms, my) {
  if (my !== token) throw 0;
  steps[i].className = 'active';
  await sleep(ms);
  if (my !== token) throw 0;
  steps[i].className = 'done';
  steps[i].querySelector('time').textContent = (ms / 1000).toFixed(1) + 's';
}
async function runTests(results, my) {
  for (let i = 0; i < 10; i++) {
    if (my !== token) throw 0;
    dots[i].className = 'dot ' + (results[i] ? 'ok' : 'bad');
    await sleep(140);
  }
}
async function simulate(my) {
  const p = PROGS[current];
  title.textContent = p.title;
  runCount.textContent = 'Run #' + (++runs);
  resetPanel();
  await step(0, 700, my); await step(1, 1400, my); await step(2, 800, my);
  steps[3].className = 'active'; await runTests(p.first, my); steps[3].className = 'done'; steps[3].querySelector('time').textContent = '1.4s';
  await step(4, 600, my);
  const fails = p.first.filter(x => !x).length;
  if (fails && p.fix) {
    verdictLine.textContent = `${fails} mismatches (T-04, T-07, T-08). Sending them back to the model…`;
    await sleep(2200);
    if (my !== token) throw 0;
    runCount.textContent = 'Run #' + (++runs) + ' · correction';
    steps.forEach((s, i) => { if (i > 0) { s.className = ''; s.querySelector('time').textContent = ''; } });
    dots.forEach(d => d.className = 'dot');
    verdictLine.textContent = 'Fix: RoundingMode.HALF_UP → DOWN, to match COBOL truncation.';
    await step(1, 1000, my); await step(2, 700, my);
    steps[3].className = 'active'; await runTests(Array(10).fill(1), my); steps[3].className = 'done'; steps[3].querySelector('time').textContent = '1.3s';
    await step(4, 500, my);
  }
  verdictLine.className = 'verdict-line good';
  verdictLine.textContent = '10 of 10 outputs match the COBOL oracle. Verified for these cases.';
  await sleep(4200);
}
async function loop() {
  const my = ++token;
  try {
    while (my === token) {
      await simulate(my);
      const names = Object.keys(PROGS);
      current = names[(names.indexOf(current) + 1) % names.length];
      document.querySelectorAll('.side-item').forEach(b => b.classList.toggle('active', b.dataset.prog === current));
    }
  } catch (_) { /* superseded by a newer run */ }
}
document.querySelectorAll('.side-item').forEach(b => b.addEventListener('click', () => {
  current = b.dataset.prog;
  document.querySelectorAll('.side-item').forEach(x => x.classList.toggle('active', x === b));
  loop();
}));
let started = false;
new IntersectionObserver((es, obs) => es.forEach(e => {
  if (e.isIntersecting && !started) { started = true; loop(); obs.disconnect(); }
}), { threshold: 0.3 }).observe(document.getElementById('panel'));

/* ---------- report rows ---------- */
const CASES = [
  ['T-01', '50,000.00 @ 3.5%', '1750.00', '1750.00'],
  ['T-02', '100,000.00 @ 3.5%', '3500.00', '3500.00'],
  ['T-03', '100,000.01 @ 3.5%', '3675.00', '3675.00'],
  ['T-04', '99,999.99 @ 3.5%', '3499.99', '3500.00'],
  ['T-05', '250,000.00 @ 3.5%', '9187.50', '9187.50'],
  ['T-06', '0.00 @ 3.5%', '0.00', '0.00'],
  ['T-07', '12,345.67 @ 2.75%', '339.50', '339.51'],
  ['T-08', '999,999,999.99 @ 5%', '52499999.99', '52500000.00'],
  ['T-09', '1.00 @ 0.0001%', '0.00', '0.00'],
  ['T-10', '150,000.55 @ 4.25%', '6693.77', '6693.77'],
];
const rowsEl = document.getElementById('rows');
rowsEl.querySelector('.row.h span:nth-child(2)').classList.add('in');
CASES.forEach(([id, input, c, j]) => {
  const ok = c === j;
  const r = document.createElement('div');
  r.className = 'row' + (ok ? '' : ' bad');
  r.innerHTML = `<span>${id}</span><span class="in">${input}</span><span>${c}</span><span>${j}</span><span class="${ok ? 'ok-m' : 'bad-m'}">${ok ? '✓' : '✗'}</span>`;
  rowsEl.append(r);
});
function countUp(el) {
  const to = +el.dataset.to, t0 = performance.now(), dur = reduced ? 1 : 900;
  const tick = t => { const k = Math.min(1, (t - t0) / dur); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}
new IntersectionObserver((es, obs) => es.forEach(e => {
  if (!e.isIntersecting) return;
  [...rowsEl.querySelectorAll('.row:not(.h)')].forEach((r, i) => setTimeout(() => r.classList.add('show'), reduced ? 0 : 120 * i));
  setTimeout(() => document.querySelectorAll('.count').forEach(countUp), reduced ? 0 : 1300);
  obs.disconnect();
}), { threshold: 0.25 }).observe(rowsEl);

/* ---------- timeline fill ---------- */
const tl = document.querySelector('.timeline'), fill = document.getElementById('tl-fill');
function tlUpdate() {
  const r = tl.getBoundingClientRect();
  const k = Math.max(0, Math.min(1, (window.innerHeight * 0.65 - r.top) / r.height));
  fill.style.height = (k * 100) + '%';
}
window.addEventListener('scroll', tlUpdate, { passive: true }); tlUpdate();

/* ---------- live INTCALC demo (exact BigInt decimal arithmetic) ---------- */
// COBOL: balance PIC 9(9)V99, rate PIC 9V9(6). interest = balance * rate * (1.05 if balance > 100000).
// COBOL without ROUNDED truncates; the naive Java rounds HALF_UP.
function toScaled(text, scale) {
  const m = String(text).trim().replace(/,/g, '').match(/^(\d*)(?:\.(\d*))?$/);
  if (!m || (m[1] === '' && !m[2])) return null;
  return BigInt((m[1] || '0') + (m[2] || '').padEnd(scale, '0').slice(0, scale));
}
const fmt = v => { const s = v.toString().padStart(3, '0'); return s.slice(0, -2) + '.' + s.slice(-2); };
const balIn = document.getElementById('bal'), rateIn = document.getElementById('rate');
const outC = document.getElementById('out-cobol'), outJ = document.getElementById('out-java');
const verdict = document.getElementById('out-verdict');
function setOut(el, v) { if (el.textContent !== v) { el.textContent = v; el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); } }
function run() {
  const bal = toScaled(balIn.value, 2), rate = toScaled(rateIn.value, 6);
  const balOk = bal !== null && bal <= 99999999999n, rateOk = rate !== null && rate <= 9999999n;
  balIn.classList.toggle('invalid', !balOk); rateIn.classList.toggle('invalid', !rateOk);
  if (!balOk || !rateOk) {
    setOut(outC, '—'); setOut(outJ, '—');
    verdict.className = 'verdict info';
    verdict.textContent = !balOk ? 'Balance must be a positive number up to 999,999,999.99.' : 'Rate must be a positive decimal below 10, for example 0.035.';
    return;
  }
  const product = bal * rate * (bal > 10000000n ? 105n : 100n); // scale 10
  const unit = 100000000n;
  const cobol = product / unit, java = (product + unit / 2n) / unit;
  setOut(outC, fmt(cobol)); setOut(outJ, fmt(java));
  const same = cobol === java;
  verdict.className = 'verdict ' + (same ? 'pass' : 'fail');
  verdict.textContent = same ? 'Match. Both programs agree on this input.' : 'Mismatch. The verifier would flag this case.';
}
balIn.addEventListener('input', run); rateIn.addEventListener('input', run);
document.querySelectorAll('.presets button').forEach(b => b.addEventListener('click', () => {
  balIn.value = b.dataset.b; rateIn.value = b.dataset.r; run();
}));
run();
