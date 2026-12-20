const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const engine = require('../calc-engine-utils.js');

function approxEqual(actual, expected, eps = 1e-9) {
    assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} ≈ ${expected} (±${eps})`);
}

test('evaluates complex multi-term and nested scientific expressions accurately', () => {
    const r1 = engine.evaluateExpression('sin(30)^2 + cos(30)^2', { angleMode: 'DEG' });
    assert.equal(r1.ok, true);
    approxEqual(r1.value, 1);

    const r2 = engine.evaluateExpression('log(1000) + ln(exp(4)) - sqrt(81) + |-7|');
    assert.equal(r2.ok, true);
    approxEqual(r2.value, 3 + 4 - 9 + 7);

    const r3 = engine.evaluateExpression('2*(3+4)^2 / (sqrt(16) + 3) + 5!');
    assert.equal(r3.ok, true);
    approxEqual(r3.value, 14 + 120);

    const r4 = engine.evaluateExpression('2π', { angleMode: 'RAD' });
    assert.equal(r4.ok, true);
    approxEqual(r4.value, 2 * Math.PI);

    const r5 = engine.evaluateExpression('sin(pi / 6) + e^0', { angleMode: 'RAD' });
    assert.equal(r5.ok, true);
    approxEqual(r5.value, 1.5);

    const r6 = engine.evaluateExpression('((2^3)^2 + |(-3)*5|) / (2 + log(100))');
    assert.equal(r6.ok, true);
    approxEqual(r6.value, (64 + 15) / 4);
});

test('handles DEG and RAD modes cleanly including tan(90°) domain error', () => {
    const sinDeg = engine.evaluateExpression('sin(30)', { angleMode: 'DEG' });
    assert.equal(sinDeg.ok, true);
    approxEqual(sinDeg.value, 0.5);

    const cosDeg = engine.evaluateExpression('cos(90)', { angleMode: 'DEG' });
    assert.equal(cosDeg.ok, true);
    approxEqual(cosDeg.value, 0);

    const tanDeg90 = engine.evaluateExpression('tan(90)', { angleMode: 'DEG' });
    assert.equal(tanDeg90.ok, false);
    assert.equal(tanDeg90.errorType, 'domain');

    const sinRad = engine.evaluateExpression('sin(pi / 2)', { angleMode: 'RAD' });
    assert.equal(sinRad.ok, true);
    approxEqual(sinRad.value, 1);

    const asinDeg = engine.evaluateExpression('asin(0.5)', { angleMode: 'DEG' });
    assert.equal(asinDeg.ok, true);
    approxEqual(asinDeg.value, 30);
});

test('handles Arabic digits, Unicode operators, implicit multiplication, and variables safely', () => {
    const ar = engine.evaluateExpression('٢ × ٣² + √(١٦) − ١٠ ÷ ٢');
    assert.equal(ar.ok, true);
    approxEqual(ar.value, 18 + 4 - 5);

    const withVars = engine.evaluateExpression('2x^2 + 3y - 1', { vars: { x: 4, y: 2 } });
    assert.equal(withVars.ok, true);
    approxEqual(withVars.value, 32 + 6 - 1);

    const symbolic = engine.evaluateExpression('sin(x) + x^2');
    assert.equal(symbolic.ok, false);
    assert.equal(symbolic.isSymbolic, true);
    assert.deepEqual(symbolic.variables, ['x']);
});

test('returns safe Arabic errors for division by zero, invalid syntax, domain violations, and rejects code injection', () => {
    const div0 = engine.evaluateExpression('15 / (3 - 3)');
    assert.equal(div0.ok, false);
    assert.equal(div0.errorType, 'division-by-zero');
    assert.match(div0.error, /الصفر|صفر/);

    const badParen = engine.evaluateExpression('sin(1 + 2');
    assert.equal(badParen.ok, false);
    assert.equal(badParen.errorType, 'syntax');

    const badLog = engine.evaluateExpression('ln(-5)');
    assert.equal(badLog.ok, false);
    assert.equal(badLog.errorType, 'domain');

    const badSqrt = engine.evaluateExpression('sqrt(-9)');
    assert.equal(badSqrt.ok, false);
    assert.equal(badSqrt.errorType, 'domain');

    const inject = engine.evaluateExpression('process.exit(1)');
    assert.equal(inject.ok, false);
    assert.equal(inject.errorType, 'syntax');
});

test('compiles graphing functions without eval and honors DEG/RAD mode', () => {
    const fRad = engine.compileFunction('2sin(x) + abs(x) - 1', 'RAD');
    assert.ok(fRad);
    approxEqual(fRad.evaluate(Math.PI / 2), 2 + Math.PI / 2 - 1);

    const fDeg = engine.compileFunction('sin(x)', 'DEG');
    assert.ok(fDeg);
    approxEqual(fDeg.evaluate(30), 0.5);

    const fBad = engine.compileFunction('1 / (x - x)', 'RAD');
    assert.ok(fBad);
    assert.ok(Number.isNaN(fBad.evaluate(5)));
});

test('formats clean math HTML and LaTeX previews and escapes unsafe characters', () => {
    const html = engine.formatMathHtml('sqrt(x^2 + 1) + abs(-3) * π');
    assert.match(html, /calc-rad/);
    assert.match(html, /<sup class="calc-sup">2<\/sup>/);
    assert.match(html, /calc-abs/);
    assert.match(html, /π/);

    const tex = engine.expressionToLatex('(x^2 + 1) / sqrt(x)');
    assert.match(tex, /\\frac\{/);
    assert.match(tex, /\\sqrt\{x\}/);

    const escaped = engine.formatMathHtml('<script>');
    assert.doesNotMatch(escaped, /<script>/);
    assert.match(escaped, /&lt;/);
});

test('addHistoryEntry deduplicates consecutive identical items and caps history length', () => {
    let h = [];
    h = engine.addHistoryEntry(h, { expression: '2+2', result: '4', angleMode: 'RAD' }, 3);
    h = engine.addHistoryEntry(h, { expression: '2+2', result: '4', angleMode: 'RAD' }, 3);
    assert.equal(h.length, 1);
    h = engine.addHistoryEntry(h, { expression: '3*3', result: '9', angleMode: 'RAD' }, 3);
    h = engine.addHistoryEntry(h, { expression: '4*4', result: '16', angleMode: 'RAD' }, 3);
    h = engine.addHistoryEntry(h, { expression: '5*5', result: '25', angleMode: 'RAD' }, 3);
    assert.equal(h.length, 3);
    assert.equal(h[0].expression, '5*5');
});

test('calculator workbench enforces 3-column icon-only rails, LTR scrolling display, sticky result footer, and mutually exclusive popovers', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '..', 'window-calc-graph.css'), 'utf8');
    const js = fs.readFileSync(path.join(__dirname, '..', 'win-calc-graph.js'), 'utf8');

    const startIdx = html.indexOf('id="subtab-calcGraph"');
    const endIdx = html.indexOf('id="subtab-notes"', startIdx);
    assert.ok(startIdx !== -1 && endIdx > startIdx, 'subtab-calcGraph section must exist');
    const section = html.slice(startIdx, endIdx);

    assert.match(section, /class="calc-workbench"/);
    assert.match(section, /id="calcScreen"[^>]*dir="ltr"/);
    assert.match(section, /id="calcMathPreview"/);
    assert.match(section, /id="calcResultFooter"/);
    assert.match(section, /id="calcDegBtn"/);
    assert.match(section, /id="calcRadBtn"/);
    assert.match(section, /id="calcHistoryList"/);
    assert.match(section, /id="calcGraphView"/);

    // All rail buttons must have aria-label and title
    const railButtons = [...section.matchAll(/<button[^>]*class="[^"]*calc-rail-btn[^"]*"[^>]*>/g)].map((m) => m[0]);
    assert.equal(railButtons.length, 9, 'expected 4 tool rail buttons + 5 action rail buttons');
    for (const tag of railButtons) {
        assert.match(tag, /aria-label="[^"]+"/);
        assert.match(tag, /title="[^"]+"/);
    }

    // Mutually exclusive drawer panes
    for (const key of ['fx', 'history', 'gpa']) {
        assert.match(section, new RegExp(`data-calc-drawer="${key}"`));
        assert.match(section, new RegExp(`data-calc-pane="${key}"`));
    }

    // CSS checks
    assert.match(css, /grid-template-columns:\s*64px\s+minmax\(0,\s*1fr\)\s+64px/);
    assert.match(css, /min-width:\s*48px;/);
    assert.match(css, /min-height:\s*48px;/);
    assert.match(css, /min-width:\s*44px;/);
    assert.match(css, /min-height:\s*44px;/);
    assert.match(css, /position:\s*sticky;/);

    // Zero eval / Function constructor in calculator & graphing engine
    assert.doesNotMatch(js, /\bnew\s+Function\b|\bFunction\s*\(/);
    assert.match(js, /function openCalcDrawer\(/);
    assert.match(js, /function closeCalcDrawer\(/);
    assert.match(js, /function toggleCalcGraphView\(/);
    assert.match(js, /function plotCurrentExpressionInGraph\(/);
    assert.match(js, /function renderCalcHistory\(/);
    assert.match(js, /e\.key === 'Escape'/);
});
