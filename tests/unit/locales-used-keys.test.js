import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import en from '../../public/locales/en.json';

// Unit symbols returned through i18n() by helpers/tollgate.js are intentionally
// language-neutral and not part of the translation catalogue.
const NON_TRANSLATED_UNIT_KEYS = new Set(['B', 'MiB', 'GiB']);

const srcDir = path.resolve(process.cwd(), 'src');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'test' || entry.name === 'tests') return [];
      return walk(fullPath);
    }
    return /\.(js|jsx)$/.test(entry.name) ? [fullPath] : [];
  });
}

function literalKeysUsedInSource() {
  const used = new Map();
  for (const file of walk(srcDir)) {
    const source = fs.readFileSync(file, 'utf8');
    const pattern = /\b(?:t|i18n)\(\s*['"]([A-Za-z0-9_]+)['"]/g;
    for (const match of source.matchAll(pattern)) {
      const key = match[1];
      if (NON_TRANSLATED_UNIT_KEYS.has(key)) continue;
      if (!used.has(key)) used.set(key, path.relative(srcDir, file));
    }
  }
  return used;
}

describe('translation keys used by the guest portal', () => {
  it('every literal t()/i18n() key exists in public/locales/en.json', () => {
    const used = literalKeysUsedInSource();
    const missing = [...used.entries()]
      .filter(([key]) => typeof en[key] !== 'string' || en[key].trim().length === 0)
      .map(([key, file]) => `${key} (used in ${file})`);

    expect(missing).toEqual([]);
  });

  it('defines every key used by the balance page', () => {
    const balanceKeys = [
      'balance_active_label',
      'balance_active_message',
      'balance_no_session_message',
      'balance_remaining',
      'balance_used',
      'balance_total',
      'balance_metric',
      'balance_data',
      'balance_time',
      'balance_started_at',
      'refresh_balance',
      'return_to_portal',
    ];
    for (const key of balanceKeys) {
      expect(en[key], `${key} must be defined`).toBeTypeOf('string');
      expect(en[key].trim().length).toBeGreaterThan(0);
    }
    // active-session wording must not claim a token is unredeemed
    expect(en.balance_active_message).not.toMatch(/not been redeemed/i);
  });
});
