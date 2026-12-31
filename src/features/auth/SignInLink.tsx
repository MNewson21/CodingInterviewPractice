import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';

/** A link to the sign-in page that comes back to the current page afterwards. */
export function SignInLink({
  className = 'text-blue-400 hover:underline',
  children = 'Sign in',
}: {
  className?: string;
  children?: ReactNode;
}) {
  const { pathname, search } = useLocation();
  return (
    <Link to="/auth" state={{ from: pathname + search }} className={className}>
      {children}
    </Link>
  );
}
