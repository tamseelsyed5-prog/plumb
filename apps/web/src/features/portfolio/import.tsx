import { useMemo, useState } from 'react';
import { newId } from '../../lib/library.ts';
import { addTransactions, type PortfolioDoc } from '../../lib/portfolio.ts';
import { formatTime } from '../../lib/time.ts';
import { toast } from '../../lib/toast.ts';
import { Button, buttonClass } from '../../ui/button.tsx';
import { Field } from '../../ui/controls.tsx';
import { Dialog } from '../../ui/overlay.tsx';
import { readTransactions, withoutDuplicates } from './file.ts';

const MAX_BYTES = 5_000_000;
const SHOWN = 6;

export function ImportDialog({
  open,
  onClose,
  doc,
}: {
  open: boolean;
  onClose(): void;
  doc: PortfolioDoc | undefined;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Import transactions"
      description="From a CSV file made by this app, an exchange or another tracker. Nothing leaves this device."
      width="max-w-lg"
    >
      {open && <Form doc={doc} done={onClose} />}
    </Dialog>
  );
}

function Form({ doc, done }: { doc: PortfolioDoc | undefined; done(): void }) {
  const [text, setText] = useState('');
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reading = useMemo(() => (text.trim() ? readTransactions(text, newId) : null), [text]);
  const fresh = useMemo(
    () => (reading ? withoutDuplicates(doc?.data.transactions ?? [], reading.transactions) : []),
    [reading, doc],
  );
  const repeated = (reading?.transactions.length ?? 0) - fresh.length;
  const times = fresh.map((t) => t.time);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.size > MAX_BYTES) return setError('That file is larger than 5 MB.');
    try {
      setText(await file.text());
      setName(file.name);
    } catch {
      setError('That file could not be read.');
    }
  };
  return (
    <div className="grid gap-4">
      <label className={buttonClass('secondary', 'lg', 'cursor-pointer')}>
        {name ?? 'Choose a file'}
        <input
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          className="sr-only"
          onChange={(e) => void pick(e.target.files?.[0])}
        />
      </label>
      {error && (
        <p role="alert" className="text-down text-sm">
          {error}
        </p>
      )}
      <Field label="Or paste the rows here" hint="Columns: date, type, asset, quantity, price, fee, note.">
        {(f) => (
          <textarea
            {...f}
            rows={5}
            spellCheck={false}
            className="num w-full resize-y rounded-md border border-line-strong bg-paper px-2.5 py-2 text-sm outline-none placeholder:text-ink-3 focus-visible:border-focus"
            placeholder={'date,type,asset,quantity,price,fee\n2026-01-31 14:05,buy,BTC,0.25,41200,10.30'}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setName(null);
            }}
          />
        )}
      </Field>
      <div aria-live="polite" className="text-sm empty:hidden">
        {reading && (
          <>
            {fresh.length > 0 && (
              <p>
                {fresh.length} {fresh.length === 1 ? 'transaction' : 'transactions'}, from{' '}
                {formatTime(Math.min(...times), 'date')} to {formatTime(Math.max(...times), 'date')}.
              </p>
            )}
            {repeated > 0 && (
              <p className="text-ink-2">
                {repeated} more are already in this portfolio and will be left out.
              </p>
            )}
            {reading.problems.length > 0 && (
              <ul className="mt-2 border-l-2 border-warn pl-3 text-ink-2">
                {reading.problems.slice(0, SHOWN).map((p) => (
                  <li key={p}>{p}</li>
                ))}
                {reading.problems.length > SHOWN && (
                  <li>{reading.problems.length - SHOWN} more rows have a problem like these.</li>
                )}
              </ul>
            )}
          </>
        )}
      </div>
      <Button
        variant="primary"
        size="lg"
        disabled={!fresh.length}
        onClick={() => {
          addTransactions(doc, fresh);
          done();
          toast(`${fresh.length} ${fresh.length === 1 ? 'transaction' : 'transactions'} added`);
        }}
      >
        {fresh.length ? `Add ${fresh.length}` : 'Add'}
      </Button>
    </div>
  );
}
