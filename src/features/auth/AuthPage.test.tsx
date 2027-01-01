/**
 * Where signing in leaves you. The two ways in differ: email stays inside the app, while
 * Google and GitHub leave it and come back to the home page as a new page load.
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

let user: { id: string } | null = null;
vi.mock('../../lib/auth', () => ({
  useAuth: () => ({ user, loading: false }),
  signIn: vi.fn(async () => {}),
  signUp: vi.fn(async () => {}),
  signInWithGoogle: vi.fn(async () => {}),
  signInWithGitHub: vi.fn(async () => {}),
}));

import { AuthPage } from './AuthPage';
import { ReturnAfterSignIn } from './ReturnAfterSignIn';
import { SignInLink } from './SignInLink';
import { signIn } from '../../lib/auth';

const PROBLEM = '/session/two-sum?session=sess-7';

function Here() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

function renderApp(at: string | { pathname: string; state: unknown }) {
  render(
    <MemoryRouter initialEntries={[at]}>
      <ReturnAfterSignIn />
      <Here />
      <Routes>
        <Route path="/auth" element={<AuthPage />} />
        <Route path="*" element={<SignInLink />} />
      </Routes>
    </MemoryRouter>,
  );
}

const here = () => document.querySelector('output')!.textContent;

function signInByEmail() {
  // By label: the placeholder disappears as soon as something is typed.
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret-enough' } });
  fireEvent.submit(screen.getByLabelText('Email').closest('form')!);
}

beforeEach(() => {
  user = null;
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('signing in', () => {
  it('returns to the page the link was on, query included', async () => {
    renderApp(PROBLEM);
    fireEvent.click(screen.getByRole('link', { name: 'Sign in' }));
    expect(here()).toBe('/auth');
    signInByEmail();
    await waitFor(() => expect(here()).toBe(PROBLEM));
  });

  it('goes home when there is nowhere to return to', async () => {
    renderApp('/auth');
    signInByEmail();
    await waitFor(() => expect(here()).toBe('/'));
  });

  it('does not follow an address outside the site', async () => {
    renderApp({ pathname: '/auth', state: { from: '//elsewhere.example' } });
    signInByEmail();
    await waitFor(() => expect(here()).toBe('/'));
  });

  it('says what went wrong and stays put', async () => {
    vi.mocked(signIn).mockRejectedValueOnce(new Error('Invalid login credentials'));
    renderApp({ pathname: '/auth', state: { from: PROBLEM } });
    signInByEmail();
    expect((await screen.findByRole('alert')).textContent).toBe('Invalid login credentials');
    expect(here()).toBe('/auth');
  });

  it('returns after Google too, once', async () => {
    renderApp({ pathname: '/auth', state: { from: PROBLEM } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    cleanup();

    user = { id: 'user-1' };
    renderApp('/');
    await waitFor(() => expect(here()).toBe(PROBLEM));
    cleanup();

    // Opening the home page later must not bounce back to the problem again.
    renderApp('/');
    expect(here()).toBe('/');
  });

  it('forgets a Google attempt that was given up on', async () => {
    renderApp({ pathname: '/auth', state: { from: PROBLEM } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    cleanup();

    renderApp('/auth');
    signInByEmail();
    await waitFor(() => expect(here()).toBe('/'));
    cleanup();
    user = { id: 'user-1' };
    renderApp('/');
    expect(here()).toBe('/');
  });
});
