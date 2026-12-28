import { randomInt } from 'node:crypto';

// ============================================================================
// CSPRNG & Dice Expression Engine (CoC 7th)
// ============================================================================

/**
 * Random integer generator returning an integer in [min, maxInclusive].
 * Defaults to Node's CSPRNG (`node:crypto` randomInt).
 */
export type RngFn = (min: number, maxInclusive: number) => number;

export function cryptoRandomInt(min: number, maxInclusive: number): number {
  if (!Number.isInteger(min) || !Number.isInteger(maxInclusive)) {
    throw new RangeError(`cryptoRandomInt bounds must be integers: [${min}, ${maxInclusive}]`);
  }
  if (maxInclusive < min) {
    throw new RangeError(`cryptoRandomInt maxInclusive (${maxInclusive}) < min (${min})`);
  }
  if (min === maxInclusive) {
    return min;
  }
  return randomInt(min, maxInclusive + 1);
}

export interface DiceTermRoll {
  expression: string;
  count: number;
  sides: number;
  rolls: number[];
  subtotal: number;
}

export interface DiceRollResult {
  formula: string;
  total: number;
  rawRolls: number[];
  terms: DiceTermRoll[];
  breakdown: string;
}

export interface D100RollOptions {
  bonusDice?: number;
  penaltyDice?: number;
  rng?: RngFn;
}

export interface D100RollResult {
  rolledValue: number;
  unitsDie: number;
  tensDice: number[];
  chosenTens: number;
  candidates: number[];
  /** Positive = net bonus dice, negative = net penalty dice, 0 = standard 1D100. */
  netModifier: number;
}

type Token =
  | { type: 'number'; value: number }
  | { type: 'dice'; count: number; sides: number; raw: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' }
  | { type: 'lparen' }
  | { type: 'rparen' };

function tokenizeDiceExpression(expr: string): Token[] {
  const cleaned = expr.replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('Dice expression cannot be empty');
  }

  const tokens: Token[] = [];
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i]!;

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }

    // Dice notation: [count]d<sides> or plain number
    const slice = cleaned.slice(i);
    const diceMatch = /^(\d*)[dD](\d+)/.exec(slice);
    if (diceMatch) {
      const countStr = diceMatch[1] ?? '';
      const sidesStr = diceMatch[2]!;
      const count = countStr === '' ? 1 : Number.parseInt(countStr, 10);
      const sides = Number.parseInt(sidesStr, 10);
      if (count < 0 || count > 1000) {
        throw new Error(`Invalid dice count in "${expr}": ${count}`);
      }
      if (sides < 1 || sides > 10000) {
        throw new Error(`Invalid dice sides in "${expr}": ${sides}`);
      }
      tokens.push({ type: 'dice', count, sides, raw: diceMatch[0] });
      i += diceMatch[0].length;
      continue;
    }

    const numMatch = /^\d+/.exec(slice);
    if (numMatch) {
      tokens.push({ type: 'number', value: Number.parseInt(numMatch[0], 10) });
      i += numMatch[0].length;
      continue;
    }

    throw new Error(`Unexpected token "${ch}" at position ${i} in dice expression "${expr}"`);
  }

  return tokens;
}

type AstNode =
  | { kind: 'number'; value: number }
  | { kind: 'dice'; count: number; sides: number; raw: string }
  | { kind: 'unary'; op: '+' | '-'; operand: AstNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/'; left: AstNode; right: AstNode };

class DiceParser {
  private pos = 0;
  constructor(private readonly tokens: Token[], private readonly original: string) {}

  parse(): AstNode {
    const node = this.parseAddSub();
    if (this.pos < this.tokens.length) {
      throw new Error(`Unexpected trailing tokens in dice expression "${this.original}"`);
    }
    return node;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    const tok = this.tokens[this.pos];
    if (!tok) {
      throw new Error(`Unexpected end of dice expression "${this.original}"`);
    }
    this.pos += 1;
    return tok;
  }

  private parseAddSub(): AstNode {
    let left = this.parseMulDiv();
    while (true) {
      const next = this.peek();
      if (next?.type === 'op' && (next.value === '+' || next.value === '-')) {
        this.consume();
        const right = this.parseMulDiv();
        left = { kind: 'binary', op: next.value, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseMulDiv(): AstNode {
    let left = this.parseUnary();
    while (true) {
      const next = this.peek();
      if (next?.type === 'op' && (next.value === '*' || next.value === '/')) {
        this.consume();
        const right = this.parseUnary();
        left = { kind: 'binary', op: next.value, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): AstNode {
    const next = this.peek();
    if (next?.type === 'op' && (next.value === '+' || next.value === '-')) {
      this.consume();
      return { kind: 'unary', op: next.value, operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): AstNode {
    const tok = this.consume();
    if (tok.type === 'number') {
      return { kind: 'number', value: tok.value };
    }
    if (tok.type === 'dice') {
      return { kind: 'dice', count: tok.count, sides: tok.sides, raw: tok.raw };
    }
    if (tok.type === 'lparen') {
      const expr = this.parseAddSub();
      const close = this.peek();
      if (close?.type !== 'rparen') {
        throw new Error(`Missing closing parenthesis in dice expression "${this.original}"`);
      }
      this.consume();
      return expr;
    }
    throw new Error(`Unexpected token in dice expression "${this.original}"`);
  }
}

export function validateDiceExpression(expr: string): boolean {
  try {
    const tokens = tokenizeDiceExpression(expr);
    new DiceParser(tokens, expr).parse();
    return true;
  } catch {
    return false;
  }
}

function evaluateAst(
  node: AstNode,
  mode: 'roll' | 'max' | 'min',
  rng: RngFn,
  rawRolls: number[],
  terms: DiceTermRoll[]
): { value: number; text: string } {
  switch (node.kind) {
    case 'number':
      return { value: node.value, text: String(node.value) };

    case 'dice': {
      const rolls: number[] = [];
      let subtotal = 0;
      for (let i = 0; i < node.count; i += 1) {
        const v = mode === 'roll' ? rng(1, node.sides) : mode === 'max' ? node.sides : 1;
        rolls.push(v);
        rawRolls.push(v);
        subtotal += v;
      }
      terms.push({
        expression: `${node.count}d${node.sides}`,
        count: node.count,
        sides: node.sides,
        rolls,
        subtotal,
      });
      return { value: subtotal, text: `[${rolls.join('+')}]` };
    }

    case 'unary': {
      const inner = evaluateAst(node.operand, mode, rng, rawRolls, terms);
      if (node.op === '-') {
        return { value: -inner.value, text: `(-${inner.text})` };
      }
      return inner;
    }

    case 'binary': {
      const l = evaluateAst(node.left, mode, rng, rawRolls, terms);
      const r = evaluateAst(node.right, mode, rng, rawRolls, terms);
      switch (node.op) {
        case '+':
          return { value: l.value + r.value, text: `${l.text} + ${r.text}` };
        case '-':
          return { value: l.value - r.value, text: `${l.text} - ${r.text}` };
        case '*':
          return { value: l.value * r.value, text: `(${l.text} * ${r.text})` };
        case '/':
          if (r.value === 0) {
            throw new Error('Division by zero in dice expression');
          }
          return { value: Math.floor(l.value / r.value), text: `(${l.text} / ${r.text})` };
      }
    }
  }
}

/**
 * Evaluates a dice expression such as '1d100', '2d6+6', '3d6*5', '(2d6+6)*5', '1d3', '1d4+1d6', '+1D4', '0'.
 */
export function rollDiceExpression(formula: string, rng: RngFn = cryptoRandomInt): DiceRollResult {
  const trimmed = formula.trim();
  const tokens = tokenizeDiceExpression(trimmed);
  const ast = new DiceParser(tokens, trimmed).parse();
  const rawRolls: number[] = [];
  const terms: DiceTermRoll[] = [];
  const evaluated = evaluateAst(ast, 'roll', rng, rawRolls, terms);
  return {
    formula: trimmed,
    total: evaluated.value,
    rawRolls,
    terms,
    breakdown: `${evaluated.text} = ${evaluated.value}`,
  };
}

/**
 * Returns the maximum possible integer value of a dice expression (used for SAN fumbles & impale).
 */
export function maxDiceExpression(formula: string): number {
  const trimmed = formula.trim();
  const tokens = tokenizeDiceExpression(trimmed);
  const ast = new DiceParser(tokens, trimmed).parse();
  return evaluateAst(ast, 'max', cryptoRandomInt, [], []).value;
}

/**
 * Returns the minimum possible integer value of a dice expression.
 */
export function minDiceExpression(formula: string): number {
  const trimmed = formula.trim();
  const tokens = tokenizeDiceExpression(trimmed);
  const ast = new DiceParser(tokens, trimmed).parse();
  return evaluateAst(ast, 'min', cryptoRandomInt, [], []).value;
}

/**
 * Converts a tens digit (0..9) and units digit (0..9) into a CoC 7th 1D100 value (1..100).
 * Per CoC 7th rules: tens=0 & units=0 yields 100; tens=0 & units=1 yields 1.
 */
export function combinePercentileDice(tensDigit: number, unitsDigit: number): number {
  if (tensDigit < 0 || tensDigit > 9 || unitsDigit < 0 || unitsDigit > 9) {
    throw new RangeError(`Percentile dice digits must be 0..9: tens=${tensDigit}, units=${unitsDigit}`);
  }
  const value = tensDigit * 10 + unitsDigit;
  return value === 0 ? 100 : value;
}

/**
 * Rolls 1D100 with CoC 7th bonus/penalty dice rules.
 * Bonus and penalty dice cancel 1-for-1. Multiple tens dice are rolled alongside a single units die;
 * bonus dice pick the lowest resulting 1..100 roll, penalty dice pick the highest resulting 1..100 roll.
 */
export function rollD100(options: D100RollOptions = {}): D100RollResult {
  const bonusDice = Math.max(0, Math.trunc(options.bonusDice ?? 0));
  const penaltyDice = Math.max(0, Math.trunc(options.penaltyDice ?? 0));
  const rng = options.rng ?? cryptoRandomInt;

  const netModifier = bonusDice - penaltyDice;
  const tensCount = 1 + Math.abs(netModifier);

  const unitsDie = rng(0, 9);
  const tensDice: number[] = [];
  for (let i = 0; i < tensCount; i += 1) {
    tensDice.push(rng(0, 9));
  }

  const candidates = tensDice.map((t) => combinePercentileDice(t, unitsDie));

  let bestIndex = 0;
  for (let i = 1; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    const currentBest = candidates[bestIndex]!;
    if (netModifier > 0 && candidate < currentBest) {
      bestIndex = i;
    } else if (netModifier < 0 && candidate > currentBest) {
      bestIndex = i;
    }
  }

  return {
    rolledValue: candidates[bestIndex]!,
    unitsDie,
    tensDice,
    chosenTens: tensDice[bestIndex]!,
    candidates,
    netModifier,
  };
}
