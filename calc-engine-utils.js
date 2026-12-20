/* ==========================================================================
   calc-engine-utils.js
   Pure, safe (zero-eval) recursive-descent scientific math engine for
   Mirsat Talib Calculator & Graphing. Works in both browser and Node tests.
   ========================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.CalcEngineUtils = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const DEFAULT_MAX_HISTORY = 40;
    const ZERO_EPS = 1e-12;

    const FUNCTIONS = {
        sin: { minArgs: 1, maxArgs: 1, trigIn: true },
        cos: { minArgs: 1, maxArgs: 1, trigIn: true },
        tan: { minArgs: 1, maxArgs: 1, trigIn: true },
        asin: { minArgs: 1, maxArgs: 1, trigOut: true },
        acos: { minArgs: 1, maxArgs: 1, trigOut: true },
        atan: { minArgs: 1, maxArgs: 1, trigOut: true },
        sinh: { minArgs: 1, maxArgs: 1 },
        cosh: { minArgs: 1, maxArgs: 1 },
        tanh: { minArgs: 1, maxArgs: 1 },
        ln: { minArgs: 1, maxArgs: 1 },
        log: { minArgs: 1, maxArgs: 1 },
        log2: { minArgs: 1, maxArgs: 1 },
        exp: { minArgs: 1, maxArgs: 1 },
        sqrt: { minArgs: 1, maxArgs: 1 },
        cbrt: { minArgs: 1, maxArgs: 1 },
        abs: { minArgs: 1, maxArgs: 1 },
        floor: { minArgs: 1, maxArgs: 1 },
        ceil: { minArgs: 1, maxArgs: 1 },
        round: { minArgs: 1, maxArgs: 1 }
    };

    const FUNC_NAMES = Object.keys(FUNCTIONS).sort((a, b) => b.length - a.length);

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normalizeAngleMode(mode) {
        return String(mode || 'RAD').toUpperCase() === 'DEG' ? 'DEG' : 'RAD';
    }

    function normalizeLocaleDigits(raw) {
        return String(raw == null ? '' : raw)
            .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
            .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06F0));
    }

    function replacePipesWithAbs(str) {
        // Convert paired |...| into abs(...) while respecting nesting heuristics:
        // Opening '|' when at start or after operator / '(' / ',' / '['
        const openAfter = new Set(['', '+', '-', '*', '/', '%', '^', '(', ',', '[']);
        let out = '';
        const stack = [];
        let lastNonSpace = '';

        for (let i = 0; i < str.length; i++) {
            const ch = str[i];
            if (ch === '|') {
                if (stack.length === 0 || openAfter.has(lastNonSpace)) {
                    out += 'abs(';
                    stack.push('abs');
                    lastNonSpace = '(';
                } else {
                    out += ')';
                    stack.pop();
                    lastNonSpace = ')';
                }
            } else {
                out += ch;
                if (ch.trim() !== '') lastNonSpace = ch;
            }
        }
        return out;
    }

    function normalizeExpression(raw) {
        let s = normalizeLocaleDigits(raw);
        s = s
            .replace(/[\u2212\u2013\u2014]/g, '-')
            .replace(/[\u00D7\u22C5\u00B7]/g, '*')
            .replace(/\u00F7/g, '/')
            .replace(/\u066B/g, '.')
            .replace(/\u060C/g, ',')
            .replace(/\u00B2/g, '^2')
            .replace(/\u00B3/g, '^3')
            .replace(/\u221A\s*\(/g, 'sqrt(')
            .replace(/\u221A\s*([a-zA-Z\u03C0]+|\d+(?:\.\d+)?)/g, 'sqrt($1)')
            .replace(/\u03C0/g, 'pi')
            .replace(/\u212F/g, 'e')
            .replace(/\[/g, '(')
            .replace(/\]/g, ')')
            .replace(/\{/g, '(')
            .replace(/\}/g, ')')
            .replace(/\s+/g, ' ')
            .trim();

        if (s.includes('|')) {
            s = replacePipesWithAbs(s);
        }
        return s;
    }

    function isDigit(ch) {
        return ch >= '0' && ch <= '9';
    }

    function isLetter(ch) {
        return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
    }

    function makeError(message, type) {
        const err = new Error(message);
        err.calcErrorType = type || 'syntax';
        return err;
    }

    function tokenize(raw) {
        const s = normalizeExpression(raw);
        if (!s) return [];

        const tokens = [];
        let i = 0;
        while (i < s.length) {
            const ch = s[i];
            if (ch === ' ') {
                i++;
                continue;
            }

            // Number (including decimal & scientific notation like 1.5e-3)
            if (isDigit(ch) || (ch === '.' && i + 1 < s.length && isDigit(s[i + 1]))) {
                let numStr = '';
                let hasDot = false;
                while (i < s.length && (isDigit(s[i]) || (s[i] === '.' && !hasDot))) {
                    if (s[i] === '.') hasDot = true;
                    numStr += s[i++];
                }
                if (i < s.length && (s[i] === 'e' || s[i] === 'E')) {
                    const next = s[i + 1];
                    const next2 = s[i + 2];
                    if (isDigit(next) || ((next === '+' || next === '-') && isDigit(next2))) {
                        numStr += s[i++];
                        if (s[i] === '+' || s[i] === '-') numStr += s[i++];
                        while (i < s.length && isDigit(s[i])) numStr += s[i++];
                    }
                }
                const numVal = Number(numStr);
                if (!Number.isFinite(numVal)) {
                    throw makeError('رقم غير صالح في المعادلة', 'syntax');
                }
                tokens.push({ type: 'number', value: numVal, raw: numStr });
                continue;
            }

            // Identifiers: functions, constants (pi, e), variables (x, y)
            if (isLetter(ch)) {
                let ident = '';
                while (i < s.length && (isLetter(s[i]) || isDigit(s[i]))) {
                    ident += s[i++];
                }
                const lower = ident.toLowerCase();
                if (FUNCTIONS[lower]) {
                    tokens.push({ type: 'func', value: lower });
                } else if (lower === 'pi') {
                    tokens.push({ type: 'const', value: 'pi' });
                } else if (lower === 'e') {
                    tokens.push({ type: 'const', value: 'e' });
                } else if (lower === 'x' || lower === 'y') {
                    tokens.push({ type: 'var', value: lower });
                } else if (lower === 'ans') {
                    tokens.push({ type: 'var', value: 'ans' });
                } else {
                    // Attempt smart splitting for concatenated math like 'sinx', 'xy', 'pix', '2e'
                    const matched = splitCompactIdentifier(lower);
                    if (!matched) {
                        throw makeError(`رمز غير معروف: ${ident}`, 'syntax');
                    }
                    tokens.push(...matched);
                }
                continue;
            }

            // Operators and punctuation
            if ('+-*/^%!(),'.includes(ch)) {
                if (ch === '(') tokens.push({ type: 'lparen', value: '(' });
                else if (ch === ')') tokens.push({ type: 'rparen', value: ')' });
                else if (ch === ',') tokens.push({ type: 'comma', value: ',' });
                else if (ch === '!') tokens.push({ type: 'postfix', value: '!' });
                else tokens.push({ type: 'op', value: ch });
                i++;
                continue;
            }

            throw makeError(`رمز غير مدعوم: ${ch}`, 'syntax');
        }

        return insertImplicitMultiplication(tokens);
    }

    function splitCompactIdentifier(lower) {
        const result = [];
        let pos = 0;
        while (pos < lower.length) {
            let found = false;
            for (const fn of FUNC_NAMES) {
                if (lower.startsWith(fn, pos)) {
                    result.push({ type: 'func', value: fn });
                    pos += fn.length;
                    found = true;
                    break;
                }
            }
            if (found) continue;
            if (lower.startsWith('pi', pos)) {
                result.push({ type: 'const', value: 'pi' });
                pos += 2;
                continue;
            }
            const c = lower[pos];
            if (c === 'e') {
                result.push({ type: 'const', value: 'e' });
                pos += 1;
                continue;
            }
            if (c === 'x' || c === 'y') {
                result.push({ type: 'var', value: c });
                pos += 1;
                continue;
            }
            return null;
        }
        return result.length ? result : null;
    }

    function isValueEndToken(tok) {
        return tok && (
            tok.type === 'number' ||
            tok.type === 'const' ||
            tok.type === 'var' ||
            tok.type === 'rparen' ||
            tok.type === 'postfix'
        );
    }

    function isValueStartToken(tok) {
        return tok && (
            tok.type === 'number' ||
            tok.type === 'const' ||
            tok.type === 'var' ||
            tok.type === 'func' ||
            tok.type === 'lparen'
        );
    }

    function insertImplicitMultiplication(tokens) {
        if (tokens.length < 2) return tokens;
        const out = [tokens[0]];
        for (let i = 1; i < tokens.length; i++) {
            const prev = tokens[i - 1];
            const curr = tokens[i];
            if (isValueEndToken(prev) && isValueStartToken(curr)) {
                out.push({ type: 'op', value: '*', implicit: true });
            }
            out.push(curr);
        }
        return out;
    }

    function parseToAst(tokens) {
        if (!tokens.length) throw makeError('أدخل معادلة رياضية أولاً', 'empty');
        let pos = 0;

        function peek() {
            return tokens[pos] || null;
        }

        function consume() {
            return tokens[pos++];
        }

        function parseExpression() {
            let left = parseTerm();
            while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
                const op = consume().value;
                const right = parseTerm();
                left = { type: 'binary', op, left, right };
            }
            return left;
        }

        function parseTerm() {
            let left = parseUnary();
            while (peek() && peek().type === 'op' && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
                const op = consume().value;
                const right = parseUnary();
                left = { type: 'binary', op, left, right };
            }
            return left;
        }

        function parseUnary() {
            if (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
                const op = consume().value;
                const operand = parseUnary();
                return { type: 'unary', op, operand };
            }
            return parsePower();
        }

        function parsePower() {
            let base = parsePostfix();
            if (peek() && peek().type === 'op' && peek().value === '^') {
                consume();
                const exponent = parseUnary();
                return { type: 'binary', op: '^', left: base, right: exponent };
            }
            return base;
        }

        function parsePostfix() {
            let node = parsePrimary();
            while (peek() && peek().type === 'postfix' && peek().value === '!') {
                consume();
                node = { type: 'postfix', op: '!', operand: node };
            }
            return node;
        }

        function parsePrimary() {
            const tok = peek();
            if (!tok) {
                throw makeError('المعادلة غير مكتملة', 'syntax');
            }

            if (tok.type === 'number') {
                consume();
                return { type: 'number', value: tok.value };
            }
            if (tok.type === 'const') {
                consume();
                return { type: 'const', name: tok.value };
            }
            if (tok.type === 'var') {
                consume();
                return { type: 'var', name: tok.value };
            }
            if (tok.type === 'func') {
                consume();
                const fnName = tok.value;
                const spec = FUNCTIONS[fnName];
                const args = [];
                if (peek() && peek().type === 'lparen') {
                    consume(); // '('
                    if (peek() && peek().type === 'rparen') {
                        throw makeError(`قيمة مفقودة داخل الدالة ${fnName}()`, 'syntax');
                    }
                    args.push(parseExpression());
                    while (peek() && peek().type === 'comma') {
                        consume();
                        args.push(parseExpression());
                    }
                    if (!peek() || peek().type !== 'rparen') {
                        throw makeError('أقواس غير متوازنة', 'syntax');
                    }
                    consume(); // ')'
                } else {
                    // Support sin x or sqrt x without parens when unambiguous
                    const next = peek();
                    if (!next) {
                        throw makeError(`قيمة مفقودة بعد الدالة ${fnName}`, 'syntax');
                    }
                    args.push(parsePower());
                }
                if (args.length < spec.minArgs || args.length > spec.maxArgs) {
                    throw makeError(`عدد معاملات غير صحيح للدالة ${fnName}`, 'syntax');
                }
                return { type: 'call', name: fnName, args };
            }
            if (tok.type === 'lparen') {
                consume();
                if (peek() && peek().type === 'rparen') {
                    throw makeError('أقواس فارغة ()', 'syntax');
                }
                const inner = parseExpression();
                if (!peek() || peek().type !== 'rparen') {
                    throw makeError('أقواس غير متوازنة', 'syntax');
                }
                consume();
                return inner;
            }

            throw makeError('صيغة رياضية غير صالحة', 'syntax');
        }

        const ast = parseExpression();
        if (pos < tokens.length) {
            const extra = tokens[pos];
            if (extra.type === 'rparen') {
                throw makeError('أقواس غير متوازنة', 'syntax');
            }
            throw makeError('صيغة رياضية غير صالحة', 'syntax');
        }
        return ast;
    }

    function factorial(n) {
        if (!Number.isFinite(n) || n < 0 || Math.floor(n) !== n) {
            throw makeError('المضروب (!) يتطلب عدداً صحيحاً غير سالب', 'domain');
        }
        if (n > 170) {
            throw makeError('قيمة المضروب كبيرة جداً', 'overflow');
        }
        let acc = 1;
        for (let k = 2; k <= n; k++) acc *= k;
        return acc;
    }

    function cleanZero(val) {
        return Math.abs(val) < ZERO_EPS ? 0 : val;
    }

    function evalAst(node, ctx) {
        const angleMode = ctx.angleMode;
        const vars = ctx.vars || {};
        const toRad = (v) => (angleMode === 'DEG' ? (v * Math.PI) / 180 : v);
        const fromRad = (v) => (angleMode === 'DEG' ? (v * 180) / Math.PI : v);

        switch (node.type) {
            case 'number':
                return node.value;
            case 'const':
                return node.name === 'pi' ? Math.PI : Math.E;
            case 'var': {
                if (Object.prototype.hasOwnProperty.call(vars, node.name) && Number.isFinite(vars[node.name])) {
                    return Number(vars[node.name]);
                }
                const err = makeError(`يحتوي التعبير على المتغير ${node.name} — استخدم 📈 للرسم`, 'symbolic');
                err.variableName = node.name;
                throw err;
            }
            case 'unary': {
                const v = evalAst(node.operand, ctx);
                return node.op === '-' ? -v : v;
            }
            case 'postfix': {
                const v = evalAst(node.operand, ctx);
                return factorial(v);
            }
            case 'binary': {
                const a = evalAst(node.left, ctx);
                const b = evalAst(node.right, ctx);
                if (node.op === '+') return a + b;
                if (node.op === '-') return a - b;
                if (node.op === '*') return a * b;
                if (node.op === '/') {
                    if (Math.abs(b) === 0) {
                        throw makeError('لا يمكن القسمة على صفر', 'division-by-zero');
                    }
                    return a / b;
                }
                if (node.op === '%') {
                    if (Math.abs(b) === 0) {
                        throw makeError('لا يمكن القسمة على صفر', 'division-by-zero');
                    }
                    return a % b;
                }
                if (node.op === '^') {
                    const out = Math.pow(a, b);
                    if (!Number.isFinite(out)) {
                        throw makeError(Number.isNaN(out) ? 'خارج نطاق الدالة' : 'نتيجة كبيرة جداً', Number.isNaN(out) ? 'domain' : 'overflow');
                    }
                    return out;
                }
                throw makeError('عملية غير مدعومة', 'syntax');
            }
            case 'call': {
                const a = evalAst(node.args[0], ctx);
                let out;
                switch (node.name) {
                    case 'sin':
                        out = cleanZero(Math.sin(toRad(a)));
                        break;
                    case 'cos':
                        out = cleanZero(Math.cos(toRad(a)));
                        break;
                    case 'tan': {
                        if (angleMode === 'DEG') {
                            const mod = ((a % 180) + 180) % 180;
                            if (Math.abs(mod - 90) < 1e-9) {
                                throw makeError('ظل الزاوية غير معرّف عند 90°', 'domain');
                            }
                        } else {
                            const cosVal = Math.cos(a);
                            if (Math.abs(cosVal) < 1e-12) {
                                throw makeError('ظل الزاوية غير معرّف عند هذه القيمة', 'domain');
                            }
                        }
                        out = cleanZero(Math.tan(toRad(a)));
                        break;
                    }
                    case 'asin':
                        if (a < -1 || a > 1) throw makeError('خارج نطاق asin (بين -1 و 1)', 'domain');
                        out = cleanZero(fromRad(Math.asin(a)));
                        break;
                    case 'acos':
                        if (a < -1 || a > 1) throw makeError('خارج نطاق acos (بين -1 و 1)', 'domain');
                        out = cleanZero(fromRad(Math.acos(a)));
                        break;
                    case 'atan':
                        out = cleanZero(fromRad(Math.atan(a)));
                        break;
                    case 'sinh': out = Math.sinh(a); break;
                    case 'cosh': out = Math.cosh(a); break;
                    case 'tanh': out = Math.tanh(a); break;
                    case 'ln':
                        if (a <= 0) throw makeError('اللوغاريتم الطبيعي يتطلب قيمة موجبة', 'domain');
                        out = Math.log(a);
                        break;
                    case 'log':
                        if (a <= 0) throw makeError('اللوغاريتم العشري يتطلب قيمة موجبة', 'domain');
                        out = Math.log10(a);
                        break;
                    case 'log2':
                        if (a <= 0) throw makeError('خارج نطاق الدالة', 'domain');
                        out = Math.log2(a);
                        break;
                    case 'exp': out = Math.exp(a); break;
                    case 'sqrt':
                        if (a < 0) throw makeError('الجذر التربيعي لعدد سالب غير حقيقي', 'domain');
                        out = Math.sqrt(a);
                        break;
                    case 'cbrt': out = Math.cbrt(a); break;
                    case 'abs': out = Math.abs(a); break;
                    case 'floor': out = Math.floor(a); break;
                    case 'ceil': out = Math.ceil(a); break;
                    case 'round': out = Math.round(a); break;
                    default:
                        throw makeError(`دالة غير مدعومة: ${node.name}`, 'syntax');
                }
                if (!Number.isFinite(out)) {
                    throw makeError('النتيجة غير معرّفة أو كبيرة جداً', 'overflow');
                }
                return out;
            }
            default:
                throw makeError('خطأ في تحليل المعادلة', 'syntax');
        }
    }

    function formatResultNumber(val) {
        if (!Number.isFinite(val)) return 'غير معرّف';
        const cleaned = Object.is(val, -0) || Math.abs(val) < 1e-13 ? 0 : val;
        if (cleaned === 0) return '0';
        const abs = Math.abs(cleaned);
        if (abs >= 1e12 || abs < 1e-7) {
            return cleaned.toExponential(6).replace(/\.?0+e/, 'e');
        }
        const rounded = parseFloat(cleaned.toPrecision(12));
        return String(rounded);
    }

    function collectVariables(ast, set) {
        if (!ast) return set;
        if (ast.type === 'var') set.add(ast.name);
        else if (ast.type === 'binary') {
            collectVariables(ast.left, set);
            collectVariables(ast.right, set);
        } else if (ast.type === 'unary' || ast.type === 'postfix') {
            collectVariables(ast.operand, set);
        } else if (ast.type === 'call') {
            ast.args.forEach((a) => collectVariables(a, set));
        }
        return set;
    }

    function evaluateExpression(raw, opts) {
        const options = opts || {};
        const angleMode = normalizeAngleMode(options.angleMode);
        const expression = String(raw == null ? '' : raw).trim();
        if (!expression) {
            return { ok: false, empty: true, expression: '', value: NaN, formatted: '', error: '', errorType: 'empty', angleMode, isSymbolic: false };
        }
        try {
            const tokens = tokenize(expression);
            const ast = parseToAst(tokens);
            const varsFound = Array.from(collectVariables(ast, new Set()));
            const suppliedVars = options.vars || {};
            const hasUnboundVar = varsFound.some((v) => !Object.prototype.hasOwnProperty.call(suppliedVars, v) || !Number.isFinite(suppliedVars[v]));
            if (hasUnboundVar) {
                return {
                    ok: false,
                    empty: false,
                    expression,
                    value: NaN,
                    formatted: '',
                    error: `معادلة بدلالة (${varsFound.join(', ')}) — اضغط 📈 للرسم`,
                    errorType: 'symbolic',
                    angleMode,
                    isSymbolic: true,
                    variables: varsFound
                };
            }
            const value = evalAst(ast, { angleMode, vars: suppliedVars });
            if (!Number.isFinite(value)) {
                return {
                    ok: false,
                    empty: false,
                    expression,
                    value: NaN,
                    formatted: '',
                    error: 'النتيجة خارج النطاق الرقمي',
                    errorType: 'overflow',
                    angleMode,
                    isSymbolic: false
                };
            }
            return {
                ok: true,
                empty: false,
                expression,
                value,
                formatted: formatResultNumber(value),
                error: '',
                errorType: '',
                angleMode,
                isSymbolic: false,
                variables: varsFound
            };
        } catch (err) {
            return {
                ok: false,
                empty: false,
                expression,
                value: NaN,
                formatted: '',
                error: err && err.message ? err.message : 'خطأ رياضي',
                errorType: (err && err.calcErrorType) || 'syntax',
                angleMode,
                isSymbolic: err && err.calcErrorType === 'symbolic'
            };
        }
    }

    function compileFunction(raw, angleMode) {
        const mode = normalizeAngleMode(angleMode);
        const normalized = normalizeExpression(raw);
        if (!normalized) return null;
        try {
            const tokens = tokenize(normalized);
            const ast = parseToAst(tokens);
            return {
                normalized,
                angleMode: mode,
                evaluate(xVal) {
                    if (!Number.isFinite(xVal)) return NaN;
                    try {
                        const val = evalAst(ast, { angleMode: mode, vars: { x: xVal, y: 0 } });
                        return Number.isFinite(val) ? val : NaN;
                    } catch (_) {
                        return NaN;
                    }
                }
            };
        } catch (_) {
            return null;
        }
    }

    // Extract balanced parenthesized argument starting right after '('
    function extractBalanced(str, startIdx) {
        let depth = 1;
        let i = startIdx;
        while (i < str.length && depth > 0) {
            if (str[i] === '(') depth++;
            else if (str[i] === ')') depth--;
            i++;
        }
        return { inner: str.slice(startIdx, depth === 0 ? i - 1 : i), endIdx: i, closed: depth === 0 };
    }

    function formatMathHtml(raw) {
        const src = normalizeExpression(raw);
        if (!src) return '';

        function renderSegment(seg) {
            let out = '';
            let i = 0;
            while (i < seg.length) {
                // sqrt(...)
                if (seg.startsWith('sqrt(', i)) {
                    const { inner, endIdx } = extractBalanced(seg, i + 5);
                    out += `<span class="calc-rad"><span class="calc-rad-sign">&radic;</span><span class="calc-rad-body">${renderSegment(inner)}</span></span>`;
                    i = endIdx;
                    continue;
                }
                // abs(...)
                if (seg.startsWith('abs(', i)) {
                    const { inner, endIdx } = extractBalanced(seg, i + 4);
                    out += `<span class="calc-abs">|${renderSegment(inner)}|</span>`;
                    i = endIdx;
                    continue;
                }
                // Exponent ^(...) or ^token
                if (seg[i] === '^') {
                    i++;
                    if (seg[i] === '(') {
                        const { inner, endIdx } = extractBalanced(seg, i + 1);
                        out += `<sup class="calc-sup">${renderSegment(inner)}</sup>`;
                        i = endIdx;
                    } else {
                        let expTok = '';
                        if (seg[i] === '-' || seg[i] === '+') expTok += seg[i++];
                        while (i < seg.length && (isDigit(seg[i]) || isLetter(seg[i]) || seg[i] === '.')) {
                            expTok += seg[i++];
                        }
                        out += expTok ? `<sup class="calc-sup">${escapeHtml(expTok)}</sup>` : '^';
                    }
                    continue;
                }
                // Simple fraction (a)/(b) or word/word preview
                if (seg[i] === '/') {
                    out += '<span class="calc-op">÷</span>';
                    i++;
                    continue;
                }
                if (seg[i] === '*') {
                    out += '<span class="calc-op">×</span>';
                    i++;
                    continue;
                }
                if (seg[i] === '-') {
                    out += '<span class="calc-op">−</span>';
                    i++;
                    continue;
                }
                if (seg.startsWith('pi', i) && !isLetter(seg[i - 1] || '') && !isLetter(seg[i + 2] || '')) {
                    out += '<span class="calc-sym">π</span>';
                    i += 2;
                    continue;
                }
                out += escapeHtml(seg[i]);
                i++;
            }
            return out;
        }

        return renderSegment(src);
    }

    function expressionToLatex(raw) {
        const src = normalizeExpression(raw);
        if (!src) return '';
        try {
            const tokens = tokenize(src);
            const ast = parseToAst(tokens);
            return astToLatex(ast);
        } catch (_) {
            // Best-effort partial LaTeX for incomplete typing
            return src
                .replace(/sqrt\(/g, '\\sqrt{')
                .replace(/pi/g, '\\pi ')
                .replace(/\*/g, '\\cdot ');
        }
    }

    function astToLatex(node, parentPrec) {
        const pPrec = parentPrec || 0;
        switch (node.type) {
            case 'number':
                return String(node.value);
            case 'const':
                return node.name === 'pi' ? '\\pi' : 'e';
            case 'var':
                return node.name;
            case 'unary': {
                const inner = astToLatex(node.operand, 3);
                return node.op === '-' ? `-${inner}` : `+${inner}`;
            }
            case 'postfix': {
                const inner = astToLatex(node.operand, 5);
                return `${inner}!`;
            }
            case 'call': {
                const arg = astToLatex(node.args[0], 0);
                if (node.name === 'sqrt') return `\\sqrt{${arg}}`;
                if (node.name === 'cbrt') return `\\sqrt[3]{${arg}}`;
                if (node.name === 'abs') return `\\left|${arg}\\right|`;
                if (node.name === 'exp') return `e^{${arg}}`;
                if (node.name === 'log2') return `\\log_{2}\\left(${arg}\\right)`;
                if (['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'ln', 'log'].includes(node.name)) {
                    const latexFn = node.name === 'asin' ? '\\arcsin'
                        : node.name === 'acos' ? '\\arccos'
                        : node.name === 'atan' ? '\\arctan'
                        : `\\${node.name}`;
                    return `${latexFn}\\left(${arg}\\right)`;
                }
                return `\\operatorname{${node.name}}\\left(${arg}\\right)`;
            }
            case 'binary': {
                if (node.op === '/') {
                    return `\\frac{${astToLatex(node.left, 0)}}{${astToLatex(node.right, 0)}}`;
                }
                if (node.op === '^') {
                    const baseNeedsParen = node.left.type === 'binary' || node.left.type === 'unary';
                    const base = astToLatex(node.left, 4);
                    const baseTex = baseNeedsParen ? `\\left(${base}\\right)` : base;
                    return `${baseTex}^{${astToLatex(node.right, 0)}}`;
                }
                const myPrec = (node.op === '+' || node.op === '-') ? 1 : 2;
                const left = astToLatex(node.left, myPrec);
                const right = astToLatex(node.right, node.op === '-' ? myPrec + 1 : myPrec);
                const opTex = node.op === '*' ? ' \\times ' : node.op === '-' ? ' - ' : node.op === '+' ? ' + ' : ' \\bmod ';
                const tex = `${left}${opTex}${right}`;
                return myPrec < pPrec ? `\\left(${tex}\\right)` : tex;
            }
            default:
                return '';
        }
    }

    function addHistoryEntry(history, entry, maxItems) {
        const limit = Math.max(1, Number(maxItems) || DEFAULT_MAX_HISTORY);
        const list = Array.isArray(history) ? history.slice() : [];
        if (!entry || !entry.expression || !String(entry.expression).trim()) return list;
        const clean = {
            id: entry.id || `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            expression: String(entry.expression).trim(),
            result: String(entry.result == null ? '' : entry.result).trim(),
            angleMode: normalizeAngleMode(entry.angleMode),
            timestamp: entry.timestamp || Date.now()
        };
        if (list.length > 0 && list[0].expression === clean.expression && list[0].result === clean.result && list[0].angleMode === clean.angleMode) {
            return list;
        }
        list.unshift(clean);
        return list.slice(0, limit);
    }

    return {
        normalizeExpression,
        tokenize,
        parseToAst,
        evaluateExpression,
        compileFunction,
        formatResultNumber,
        formatMathHtml,
        expressionToLatex,
        addHistoryEntry,
        escapeHtml,
        normalizeAngleMode
    };
}));
