import {
  formatMoney,
  formatPrice,
  formatQuantity,
  MINUTE,
  quantityHeld,
  type Transaction,
} from '@plumb/core';
import { useEffect, useState } from 'react';
import { newId } from '../../lib/library.ts';
import { usePriceAt } from '../../lib/market.ts';
import {
  addTransactions,
  deleteTransaction,
  type PortfolioDoc,
  replaceTransaction,
  useQuote,
} from '../../lib/portfolio.ts';
import { fromInput, toInput, useUtc, zoneName } from '../../lib/time.ts';
import { AssetPicker } from '../../ui/asset-picker.tsx';
import { Button } from '../../ui/button.tsx';
import { Field, Input, NumberInput, Segmented } from '../../ui/controls.tsx';
import { Dialog } from '../../ui/overlay.tsx';
import { isIncoming, TYPE_NAMES } from './file.ts';

/** What the dialog is for: a new entry, perhaps for one asset, or a change to an existing one. */
export type Editing = { base?: string; transaction?: Transaction };

export function TransactionDialog({
  editing,
  onClose,
  doc,
}: {
  editing: Editing | null;
  onClose(): void;
  doc: PortfolioDoc | undefined;
}) {
  return (
    <Dialog
      open={editing !== null}
      onOpenChange={(o) => !o && onClose()}
      title={editing?.transaction ? 'Edit transaction' : 'Add a transaction'}
    >
      {editing && <Form key={editing.transaction?.id} editing={editing} doc={doc} done={onClose} />}
    </Dialog>
  );
}

/** Closer to now than this, a trade is taken to be happening at the live price. */
const RECENT = 2 * MINUTE;

function Form({ editing, doc, done }: { editing: Editing; doc: PortfolioDoc | undefined; done(): void }) {
  const old = editing.transaction;
  const utc = useUtc();
  const quote = useQuote();
  const [type, setType] = useState<Transaction['type']>(old?.type ?? 'buy');
  const [base, setBase] = useState(old?.base ?? editing.base ?? 'BTC');
  const [when, setWhen] = useState(() => toInput(old?.time ?? Date.now(), utc));
  const [quantity, setQuantity] = useState<number | null>(old?.quantity ?? null);
  const [price, setPrice] = useState<number | null>(old?.price ?? null);
  const [fee, setFee] = useState<number | null>(old?.fee || null);
  const [note, setNote] = useState(old?.note ?? '');
  /** The market's price is filled in until the person types their own. */
  const [typed, setTyped] = useState(old !== undefined);
  const [tried, setTried] = useState(false);

  const entered = fromInput(when, utc);
  // The field has no seconds, so an untouched one keeps the exact time.
  const time = old && when === toInput(old.time, utc) ? old.time : entered;
  const recent = time !== null && Math.abs(Date.now() - time) < RECENT;
  const past = usePriceAt(base, time, !recent);
  const market = recent ? (quote(base)?.price ?? null) : (past.data ?? null);
  useEffect(() => {
    if (!typed) setPrice(market === null ? null : Number(market.toPrecision(8)));
  }, [market, typed]);

  const others = (doc?.data.transactions ?? []).filter((t) => t.id !== old?.id);
  const held = quantityHeld(others, base, time ?? undefined);
  const out = !isIncoming(type);
  const moved = type === 'transfer-in' || type === 'transfer-out';
  const errors = {
    when:
      time === null ? 'Enter a date and time' : time > Date.now() + MINUTE ? 'That is in the future' : null,
    quantity: !(quantity && quantity > 0)
      ? 'Enter how much'
      : out && quantity > held * (1 + 1e-9)
        ? held > 0
          ? `Only ${formatQuantity(held)} ${base} was held then`
          : `No ${base} was held then`
        : null,
    price: price === null || price < 0 || (price === 0 && !moved) ? 'Enter a price' : null,
    fee: fee !== null && fee < 0 ? 'Enter zero or more' : null,
  };
  // An impossible sale is worth saying at once. An empty field is not an error until someone tries to save it.
  const show = (k: keyof typeof errors) => (tried || (k === 'quantity' && quantity) ? errors[k] : null);
  const total = (quantity ?? 0) * (price ?? 0) + (isIncoming(type) ? 1 : -1) * (fee ?? 0);

  const save = () => {
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    const tx: Transaction = {
      id: old?.id ?? newId(),
      base,
      type,
      quantity: quantity!,
      price: price!,
      fee: fee ?? 0,
      time: Math.min(time!, Date.now()),
      ...(note.trim() && { note: note.trim() }),
    };
    if (old && doc) replaceTransaction(doc, tx);
    else addTransactions(doc, [tx]);
    done();
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <Segmented
        label="Kind"
        value={type}
        onChange={setType}
        className="flex"
        options={(Object.keys(TYPE_NAMES) as Transaction['type'][]).map((t) => ({
          value: t,
          label: TYPE_NAMES[t],
        }))}
      />
      <div className="grid grid-cols-2 gap-x-3 gap-y-4">
        <div className="min-w-0 max-sm:col-span-2">
          <span className="mb-1 block text-ink-2 text-xs">Asset</span>
          <AssetPicker
            value={base}
            onChange={setBase}
            className="h-9! w-full justify-start px-2.5! coarse:h-11! [&>svg]:ml-auto"
          />
        </div>
        <Field label={`Date and time, ${zoneName(utc)}`} error={show('when')} className="max-sm:col-span-2">
          {(f) => (
            <Input
              {...f}
              type="datetime-local"
              value={when}
              max={toInput(Date.now(), utc)}
              onChange={(e) => setWhen(e.target.value)}
            />
          )}
        </Field>
        <Field
          label="Quantity"
          error={show('quantity')}
          hint={
            out && held > 0 ? (
              <button
                type="button"
                className="hit underline underline-offset-2"
                onClick={() => setQuantity(held)}
              >
                All {formatQuantity(held)}
              </button>
            ) : undefined
          }
        >
          {(f) => (
            <NumberInput
              {...f}
              value={quantity}
              onChange={setQuantity}
              unit={base}
              placeholder="0"
              autoFocus={!old}
            />
          )}
        </Field>
        <Field
          label={moved ? 'Value of one coin then' : 'Price of one coin'}
          error={show('price')}
          hint={
            typed && market !== null && price !== null && Math.abs(price / market - 1) > 0.0005 ? (
              <button
                type="button"
                className="hit underline underline-offset-2"
                onClick={() => setTyped(false)}
              >
                The market was at {formatPrice(market)}
              </button>
            ) : !typed && market !== null ? (
              'From market data. Type your own to replace it.'
            ) : past.isFetching ? (
              'Looking up the price then'
            ) : market === null && !recent ? (
              'There is no price data for that time.'
            ) : undefined
          }
        >
          {(f) => (
            <NumberInput
              {...f}
              value={price}
              onChange={(v) => {
                setTyped(true);
                setPrice(v);
              }}
              unit="USD"
              placeholder="0.00"
            />
          )}
        </Field>
        <Field label="Fee" error={show('fee')}>
          {(f) => <NumberInput {...f} value={fee} onChange={setFee} unit="USD" placeholder="0.00" />}
        </Field>
        <div>
          <span className="mb-1 block text-ink-2 text-xs">
            {type === 'buy' ? 'Paid in total' : type === 'sell' ? 'Received' : 'Value'}
          </span>
          <output className="num flex h-9 items-center font-medium coarse:h-11">
            {quantity && price !== null ? formatMoney(total) : '–'}
          </output>
        </div>
      </div>
      <Field label="Note">
        {(f) => (
          <Input
            {...f}
            value={note}
            maxLength={200}
            autoComplete="off"
            placeholder="Optional"
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </Field>
      <div className="flex gap-2">
        {old && doc && (
          <Button
            variant="danger"
            size="lg"
            onClick={() => {
              deleteTransaction(doc, old.id);
              done();
            }}
          >
            Delete
          </Button>
        )}
        <Button type="submit" variant="primary" size="lg" className="flex-1">
          {old ? 'Save changes' : 'Add transaction'}
        </Button>
      </div>
    </form>
  );
}
