import type { ReactNode } from 'react';
import { Link } from 'react-router';

/** The main action as a Swiss cycle-route sign: red, pointing the way. */
export function SignLink({
  to,
  children,
  note,
  testId,
}: {
  to: string;
  children: ReactNode;
  note?: string;
  testId?: string;
}) {
  return (
    <Link to={to} className="sign" data-testid={testId}>
      <span>{children}</span>
      {note && <small>{note}</small>}
    </Link>
  );
}
