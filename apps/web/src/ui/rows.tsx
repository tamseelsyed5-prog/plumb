import type { ReactNode } from 'react';

/** A titled list of rows. Settings, the account and the admin pages are made of these. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="mb-1 text-lg">{title}</h2>
      <div className="border-t">{children}</div>
    </section>
  );
}

/** A control with its name on the left. Switches bring their own name. */
export function Row({
  label,
  detail,
  children,
}: {
  label?: ReactNode;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  if (!label) return <div className="border-b py-3">{children}</div>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2.5 border-b py-3">
      <div className="min-w-52 flex-1">
        <p className="text-sm">{label}</p>
        {detail && <p className="mt-0.5 text-ink-3 text-xs">{detail}</p>}
      </div>
      <div className="flex max-w-full flex-wrap gap-2">{children}</div>
    </div>
  );
}
