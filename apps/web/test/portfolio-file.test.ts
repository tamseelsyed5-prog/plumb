import { describe, expect, it } from 'vitest';
import { readTransactions, withoutDuplicates, writeTransactions } from '../src/features/portfolio/file.ts';
import { csvCell, parseCsv, toCsv } from '../src/lib/csv.ts';

let n = 0;
const id = () => `t${n++}`;
const NOW = Date.parse('2026-12-22T12:00:00Z');
const read = (text: string) => readTransactions(text, id, NOW);

describe('csv', () => {
  it('reads quotes, line breaks inside cells and Windows line endings', () => {
    expect(parseCsv('a,b\r\n"x, ""y""","two\nlines"\r\n\r\n1,\r\n')).toEqual([
      ['a', 'b'],
      ['x, "y"', 'two\nlines'],
      ['1', ''],
    ]);
  });

  it('tells semicolons and tabs apart from commas', () => {
    expect(parseCsv('a;b\n1,5;2')).toEqual([
      ['a', 'b'],
      ['1,5', '2'],
    ]);
    expect(parseCsv('a\tb\n1\t2')[1]).toEqual(['1', '2']);
    expect(parseCsv('only')).toEqual([['only']]);
    expect(parseCsv('')).toEqual([]);
  });

  it('never lets a cell become a formula', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('@cmd')).toBe("'@cmd");
    expect(csvCell('-2.5%')).toBe('-2.5%');
    expect(toCsv(['a'], [['x,y'], [Number.NaN], [3]])).toBe('a\r\n"x,y"\r\n\r\n3');
  });
});

describe('readTransactions', () => {
  it('reads back what the app writes', () => {
    const { transactions } = read(
      'date,type,asset,quantity,price,fee,note\n2026-01-02T03:04:05.000Z,Buy,BTC,0.5,40000,12.5,"first, one"',
    );
    const again = read(writeTransactions(transactions));
    expect(again.problems).toEqual([]);
    expect(again.transactions.map(({ id: _, ...t }) => t)).toEqual([
      {
        base: 'BTC',
        type: 'buy',
        quantity: 0.5,
        price: 40_000,
        fee: 12.5,
        time: Date.parse('2026-01-02T03:04:05Z'),
        note: 'first, one',
      },
    ]);
  });

  it('understands the names and formats other tools use', () => {
    const { transactions, problems } = read(
      [
        'Timestamp (UTC),Side,Pair,Qty,Price (USD),Commission',
        '2026-01-31 14:05:00 UTC,SELL,ETH/USDT,"1,250.5",$2300.10,-3 USDT',
        '1767225600,Deposit,sol-usd,10,120,',
      ].join('\n'),
    );
    expect(problems).toEqual([]);
    expect(transactions).toMatchObject([
      {
        base: 'ETH',
        type: 'sell',
        quantity: 1250.5,
        price: 2300.1,
        fee: 3,
        time: Date.UTC(2026, 0, 31, 14, 5),
      },
      { base: 'SOL', type: 'transfer-in', quantity: 10, price: 120, fee: 0, time: 1_767_225_600_000 },
    ]);
  });

  it('keeps names with dots and underscores, and drops the currency behind one', () => {
    const { transactions, problems } = read(
      [
        'date,type,asset,quantity,price',
        ...['QNT.STOCK', 'FIGR_HELOC', 'btc_usdt', '币安人生/USDT', 'ETH_BTC'].map(
          (a) => `2026-01-01,buy,${a},1,100`,
        ),
      ].join('\n'),
    );
    expect(problems).toEqual([]);
    expect(transactions.map((t) => t.base)).toEqual(['QNT.STOCK', 'FIGR_HELOC', 'BTC', '币安人生', 'ETH']);
    expect(
      read(writeTransactions(transactions))
        .transactions.map((t) => t.base)
        .sort(),
    ).toEqual(transactions.map((t) => t.base).sort());
  });

  it('takes the direction from the sign when there is no type column', () => {
    const { transactions } = read('date,coin,amount,price\n2026-01-01,BTC,-1,100\n2026-01-01,BTC,2,100');
    expect(transactions.map((t) => [t.type, t.quantity])).toEqual([
      ['sell', 1],
      ['buy', 2],
    ]);
  });

  it('says which rows it could not use and keeps the rest', () => {
    const { transactions, problems } = read(
      [
        'date,type,asset,quantity,price',
        'soon,buy,BTC,1,1',
        '2027-01-01,buy,BTC,1,1',
        '2026-01-01,swap,BTC,1,1',
        '2026-01-01,buy,,1,1',
        '2026-01-01,buy,BTC,0,1',
        '2026-01-01,buy,BTC,1,',
        '2026-01-01,buy,BTC,1,1',
      ].join('\n'),
    );
    expect(transactions).toHaveLength(1);
    expect(problems).toHaveLength(6);
    expect(problems[0]).toBe('Row 2: “soon” is not a date.');
  });

  it('explains what is wrong with the whole file', () => {
    expect(read('').problems).toEqual(['The file is empty.']);
    expect(read('foo,bar\n1,2').problems[0]).toContain('Missing: date, asset, quantity, price');
    expect(read('date,asset,quantity,price').problems[0]).toContain('no rows');
  });
});

it('withoutDuplicates drops trades that are already there', () => {
  const file = 'date,type,asset,quantity,price\n2026-01-01,buy,BTC,1,1\n2026-01-02,buy,BTC,1,1';
  const before = read(file).transactions.slice(0, 1);
  expect(withoutDuplicates(before, read(file).transactions)).toHaveLength(1);
});
