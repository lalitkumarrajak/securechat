import { describe, expect, it } from 'vitest';
import { withRupee } from './ocr';

const syms = (s: string, first: number, rest = 99) => [...s].map((text, i) => ({ text, confidence: i ? rest : first }));

describe('withRupee', () => {
  it('puts back a ₹ read as an unsure digit', () => {
    expect(withRupee(syms('3500', 92))).toBe('₹500');
    expect(withRupee(syms('31,250', 89))).toBe('₹1,250');
  });
  it('leaves a sure number alone', () => expect(withRupee(syms('31,250', 99))).toBe('31,250'));
  it('leaves words, ids and short numbers alone', () => {
    expect(withRupee(syms('Paid', 50))).toBe('Paid');
    expect(withRupee(syms('634512345678', 80))).toBe('634512345678');
    expect(withRupee(syms('11', 80))).toBe('11');
  });
});
