import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { usePageTitle } from '../../hooks/usePageTitle';
import { HomeMenu } from '../phone/HomeMenu';
import { PageBar } from '../phone/PageBar';

/** Shared layout for the /legal pages. */
export function LegalPage({ title, effective, children }: { title: string; effective?: string; children: ReactNode }) {
  usePageTitle(`${title} · Practice Portal`);

  return (
    <div className="min-h-screen bg-page text-gray-300">
      {/* Phones: the main menu has the way home and the other legal pages. */}
      <PageBar lead={<HomeMenu />} title={title} />
      <div className="max-w-2xl mx-auto px-6 pt-2 pb-12 md:pt-12 space-y-8 leading-relaxed text-[15px]">
        <header className={`space-y-2 ${effective ? '' : 'max-md:hidden'}`}>
          <Link to="/" className="text-sm text-gray-500 hover:text-gray-300 max-md:hidden">← Practice Portal</Link>
          <h1 className="text-3xl font-bold text-gray-100 max-md:hidden">{title}</h1>
          {effective && <p className="text-sm text-gray-500">Effective {effective}</p>}
        </header>
        {children}
        <LegalLinks className="max-md:hidden" />
      </div>
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-gray-100">{title}</h2>
      {children}
    </section>
  );
}

/** A heading inside a Section, for a long one like "Paid plans". */
export function SubSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-3">
      <h3 className="font-semibold text-gray-100">{title}</h3>
      {children}
    </div>
  );
}

export function Mail({ to }: { to: string }) {
  return <a href={`mailto:${to}`} className="text-blue-400 hover:text-blue-300">{to}</a>;
}

/**
 * The line under a sign-up button. Signing in from a button that shows it
 * records the terms version the user agreed to (`signInHref(next, true)`).
 */
export function AgreeNotice({ action = 'signing up', className = '' }: { action?: string; className?: string }) {
  return (
    <p className={`text-xs text-gray-500 ${className}`}>
      By {action}, you agree to the{' '}
      <Link to="/legal/terms" className="text-gray-300 hover:text-white underline underline-offset-2">Terms of Service</Link>
      {' '}and{' '}
      <Link to="/legal/privacy" className="text-gray-300 hover:text-white underline underline-offset-2">Privacy Policy</Link>.
    </p>
  );
}

/** "Help · Privacy · Terms · Licenses", for page footers. */
export function LegalLinks({ className = '' }: { className?: string }) {
  return (
    <nav className={`flex justify-center gap-3 text-xs text-gray-600 ${className}`}>
      <Link to="/help" className="hover:text-gray-400">Help</Link>
      <span aria-hidden>·</span>
      <Link to="/legal/privacy" className="hover:text-gray-400">Privacy</Link>
      <span aria-hidden>·</span>
      <Link to="/legal/terms" className="hover:text-gray-400">Terms</Link>
      <span aria-hidden>·</span>
      <Link to="/legal/licenses" className="hover:text-gray-400">Licenses</Link>
    </nav>
  );
}
