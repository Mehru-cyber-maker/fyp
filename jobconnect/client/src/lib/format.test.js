import { describe, expect, it } from 'vitest';
import { fmtSalary, label } from './format.js';

describe('format helpers', () => {
  it('labels enum values', () => { expect(label('UNDER_REVIEW')).toBe('Under Review'); expect(label(null)).toBe(''); });
  it('formats salary ranges and open ends', () => {
    expect(fmtSalary({})).toBeNull();
    expect(fmtSalary({ salaryMin: 1000, salaryMax: 2000, salaryCurrency: 'USD' })).toBe('$1,000 – $2,000');
    expect(fmtSalary({ salaryMin: 1000, salaryCurrency: 'USD' })).toMatch(/^From/);
    expect(fmtSalary({ salaryMax: 2000, salaryCurrency: 'USD' })).toMatch(/^Up to/);
  });
});
