import { useState } from 'react';
import { Button } from './button.tsx';
import { Field, Input } from './controls.tsx';
import { Dialog } from './overlay.tsx';

/** Asks for a name. */
export function NameDialog({
  title,
  initial,
  onClose,
  onSave,
}: {
  title: string;
  initial: string;
  onClose(): void;
  onSave(name: string): void;
}) {
  const [name, setName] = useState(initial);
  const clean = name.trim();
  const save = () => {
    if (!clean) return;
    onSave(clean);
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      width="max-w-sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!clean} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Name">
          {(f) => (
            <Input
              {...f}
              value={name}
              maxLength={60}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
      </form>
    </Dialog>
  );
}
