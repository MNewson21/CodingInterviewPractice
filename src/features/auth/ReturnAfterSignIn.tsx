import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { takeReturn } from './returnTo';

/**
 * Finishes a Google or GitHub sign-in, which lands on the home page, by going on to the
 * page it was started from. Renders nothing.
 */
export function ReturnAfterSignIn() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!user || pathname !== '/') return;
    const path = takeReturn();
    if (path) navigate(path, { replace: true });
  }, [user, pathname, navigate]);

  return null;
}
