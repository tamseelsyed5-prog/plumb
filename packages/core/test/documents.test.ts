import { describe, expect, it } from 'vitest';
import {
  type AlertRule,
  createAccount,
  DOC_KINDS,
  isDocId,
  isDocKind,
  isDocument,
  isWebhookUrl,
  submitOrder,
} from '../src/index.ts';

const alert: AlertRule = {
  id: 'a1',
  base: 'BTC',
  metric: 'price',
  condition: 'crosses-above',
  value: 50_000,
  repeat: 'once',
  cooldownMs: 0,
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
  expiresAt: null,
};
const buy = { id: 't', base: 'BTC', type: 'buy', quantity: 1, price: 100, fee: 0, time: 5 };

describe('isDocument', () => {
  it('accepts what the app itself makes', () => {
    const opened = submitOrder(
      createAccount(),
      { base: 'BTC', side: 'buy', type: 'market', quantity: 0.01, leverage: 5, stopLoss: 90 },
      { price: 100, time: 1 },
    );
    const resting = opened.ok
      ? submitOrder(
          opened.account,
          { base: 'ETH', side: 'sell', type: 'limit', quantity: 1, leverage: 5, price: 200 },
          { price: 100, time: 2 },
        )
      : opened;
    if (!resting.ok) throw new Error(resting.error);
    expect(isDocument('paper', resting.account)).toBe(true);
    expect(isDocument('watchlist', { name: 'Majors', bases: ['BTC', '1INCH', 'kPEPE'] })).toBe(true);
    // All of these are listed somewhere.
    const odd = ['QNT.STOCK', 'USD.INFRA', 'FIGR_HELOC', '币安人生', '$MICHI'];
    expect(isDocument('watchlist', { name: 'Odd', bases: odd })).toBe(true);
    expect(isDocument('portfolio', { name: 'Mine', transactions: [buy, { ...buy, note: 'x' }] })).toBe(true);
    expect(isDocument('alert', alert)).toBe(true);
    expect(isDocument('alert', { ...alert, webhookUrl: 'https://example.com/hook' })).toBe(true);
    expect(
      isDocument('screen', {
        id: 's',
        name: 'Hot',
        filters: [{ field: 'change24h', op: 'gt', value: 0.05 }],
        sort: { field: 'marketCap', dir: 'desc' },
      }),
    ).toBe(true);
    expect(isDocument('layout', { name: 'Four', state: { a: 1 } })).toBe(true);
    expect(isDocument('drawing', { base: 'BTC', document: { items: [] } })).toBe(true);
  });

  it('refuses anything else', () => {
    for (const kind of DOC_KINDS)
      for (const bad of [null, undefined, 3, 'x', [], {}]) expect(isDocument(kind, bad)).toBe(false);
    expect(isDocument('portfolio', { name: 'x', transactions: [{ ...buy, quantity: Number.NaN }] })).toBe(
      false,
    );
    expect(isDocument('portfolio', { name: 'x', transactions: [{ ...buy, quantity: '1' }] })).toBe(false);
    expect(isDocument('portfolio', { name: 'x', transactions: [{ ...buy, type: 'steal' }] })).toBe(false);
    expect(isDocument('watchlist', { name: 'x'.repeat(61), bases: [] })).toBe(false);
    expect(isDocument('watchlist', { name: 'x', bases: ['<img>'] })).toBe(false);
    expect(isDocument('alert', { ...alert, metric: 'constructor' })).toBe(false);
    expect(isDocument('alert', { ...alert, webhookUrl: 'http://example.com' })).toBe(false);
    expect(
      isDocument('screen', { id: 's', name: 'x', filters: [{ field: 'toString', op: 'gt', value: 1 }] }),
    ).toBe(false);
  });
});

it('ids are safe as object keys and in addresses', () => {
  expect(isDocId('0f8a-12')).toBe(true);
  // Drawings are stored under the name of their asset.
  expect(['QNT.STOCK', '币安人生', '$MICHI'].every(isDocId)).toBe(true);
  expect(isDocId('../etc')).toBe(false);
  expect(isDocId('')).toBe(false);
  expect(isDocId('a'.repeat(65))).toBe(false);
  expect(isDocKind('alert')).toBe(true);
  expect(isDocKind('__proto__')).toBe(false);
});

it('webhooks need https and carry no password', () => {
  expect(isWebhookUrl('https://hooks.example.com/a?b=c')).toBe(true);
  expect(isWebhookUrl('https://user:pw@example.com')).toBe(false);
  expect(isWebhookUrl('ftp://example.com')).toBe(false);
  expect(isWebhookUrl('nonsense')).toBe(false);
});
