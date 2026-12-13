import { describe, expect, it } from 'vitest';
import { readReceipt } from './receipt';

const NOW = '2026-12-13';

describe('readReceipt', () => {
  it('reads a Google Pay screenshot', () => {
    const r = readReceipt('₹500\nPaid to RAVI KUMAR\nravikumar@okaxis\nCompleted\n12 Dec 2026, 8:41 pm\nUPI transaction ID\n634512345678\nTo: RAVI KUMAR', NOW);
    expect(r).toMatchObject({ amount: 50000, cur: 'INR', payee: 'RAVI KUMAR', date: '2026-12-12' });
  });
  it('reads the message PhonePe shares with its receipt', () => {
    const r = readReceipt('Hey! I just paid ₹250 to Swiggy using PhonePe. Transaction ID: T2612121234567890', NOW);
    expect(r).toMatchObject({ amount: 25000, payee: 'Swiggy', cat: 'food', date: NOW });
  });
  it('takes a misread ₹ on its own line', () => {
    const r = readReceipt('Paid Successfully to\nZomato\n& 1,249\n11 Dec 2026 01:15 PM\nUPI Ref No: 634599991234', NOW);
    expect(r).toMatchObject({ amount: 124900, payee: 'Zomato', cat: 'food', date: '2026-12-11' });
  });
  it('reads a bank SMS', () => {
    const r = readReceipt('Rs.350.00 debited from A/c XX1234 on 10-12-26 to VPA uber.rides@hdfcbank. UPI Ref 634512345678. Avl Bal Rs 12,000.00', NOW);
    expect(r).toMatchObject({ amount: 35000, cur: 'INR', date: '2026-12-10', payee: 'uber rides', cat: 'cab' });
  });
  it('takes the amount under its label, not a reference or a year', () => {
    const r = readReceipt('Payment successful\nAmount\n780\nTo\nSharma Dairy\nRef no 2026\n2026', NOW);
    expect(r).toMatchObject({ amount: 78000, payee: 'Sharma Dairy' });
  });
  it('leaves what it cannot find', () => {
    expect(readReceipt('hello there', NOW)).toEqual({ amount: 0, cur: '', payee: '', date: NOW, cat: 'other' });
  });
});
