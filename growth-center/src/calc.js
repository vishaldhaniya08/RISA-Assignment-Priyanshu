// Safe arithmetic evaluator for the AI analyst (no eval). Supports numbers, + - * / % ^,
// parentheses, unary minus and functions: round(x[,d]) min max abs sqrt sum avg pct(a,b) ln log10.

const FUNCS = {
  round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d,
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  abs: (x) => Math.abs(x),
  sqrt: (x) => Math.sqrt(x),
  sum: (...a) => a.reduce((s, x) => s + x, 0),
  avg: (...a) => a.reduce((s, x) => s + x, 0) / a.length,
  pct: (a, b) => (a / b) * 100,
  ln: (x) => Math.log(x),
  log10: (x) => Math.log10(x),
};

export function evaluate(expr) {
  if (typeof expr !== 'string' || expr.length > 500) throw new Error('Expression must be a string under 500 characters');
  // Commas are argument separators, so numbers must be written without thousands separators.
  const src = expr.replace(/(\d)_(?=\d)/g, '$1').replace(/₹/g, '');
  let i = 0;
  const peek = () => { while (src[i] === ' ') i++; return src[i]; };
  const eat = (c) => { if (peek() === c) { i++; return true; } return false; };
  function primary() {
    const c = peek();
    if (c === '(') { i++; const v = add(); if (!eat(')')) throw new Error('Missing )'); return v; }
    if (c === '-') { i++; return -power(); }
    if (c === '+') { i++; return power(); }
    const num = src.slice(i).match(/^\d+(\.\d+)?([eE][-+]?\d+)?/);
    if (num) { i += num[0].length; return Number(num[0]); }
    const id = src.slice(i).match(/^[a-zA-Z_][a-zA-Z0-9_]*/);
    if (id) {
      i += id[0].length;
      const fn = FUNCS[id[0].toLowerCase()];
      if (!fn) throw new Error(`Unknown function "${id[0]}"`);
      if (!eat('(')) throw new Error(`Expected ( after ${id[0]}`);
      const args = [];
      if (!eat(')')) {
        do { args.push(add()); } while (eat(','));
        if (!eat(')')) throw new Error('Missing ) after arguments');
      }
      return fn(...args);
    }
    throw new Error(`Unexpected "${c ?? 'end of input'}" at position ${i}`);
  }
  function power() { const b = primary(); if (eat('^')) return b ** power(); return b; }
  function mul() {
    let v = power();
    for (;;) {
      if (eat('*')) v *= power();
      else if (eat('/')) { const d = power(); if (d === 0) throw new Error('Division by zero'); v /= d; }
      else if (eat('%')) v %= power();
      else return v;
    }
  }
  function add() {
    let v = mul();
    for (;;) {
      if (eat('+')) v += mul();
      else if (eat('-')) v -= mul();
      else return v;
    }
  }
  const v = add();
  if (peek() !== undefined) throw new Error(`Unexpected "${peek()}" at position ${i}`);
  if (!Number.isFinite(v)) throw new Error('Result is not a finite number');
  return v;
}
