import { StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import '@fontsource/hanken-grotesk/latin-700.css'
import './index.css'
import { BandPicker } from './components/band/BandPicker.tsx'
import { InvitePage } from './components/account/InvitePage.tsx'
import { AccountPage } from './components/account/AccountPage.tsx'
import { AppSignInPage } from './components/account/AppSignInPage.tsx'
import { SignInHandoff } from './components/account/SignInHandoff.tsx'
import { EmailUnsubscribe } from './components/account/EmailUnsubscribe.tsx'
import { RequireCan } from './components/account/RequireCan.tsx'
import { NotFound } from './components/NotFound.tsx'
import { DialogHost } from './components/ui/DialogHost.tsx'
import { PageLoader } from './components/ui/Loading.tsx'
import { ScreenTransition } from './components/ui/ScreenTransition.tsx'
import { startSync } from './offline/sync'

import { AddSongWizard, AlignSongPage, EditSongPage, NewBandPage, SiteAdminPage } from './admin/lazyPages.ts'
import { App, BandApp, BillingPage, HelpGuide, HelpIndex, Licenses, PrivacyPolicy, TermsOfService } from './lazyPages.ts'
import { setupOfflineCache } from './offline/offline.ts'
import { prefetchFromUrl } from './data/prefetch.ts'

// A band page's documents start downloading now, before its code arrives.
prefetchFromUrl()

const adminFallback = <PageLoader label="Loading admin" />;

const pageFallback = <PageLoader />;

const basename = import.meta.env.BASE_URL.replace(/\/$/, '') || '/';

// The offline cache (on only in builds with VITE_OFFLINE_CACHE=1).
setupOfflineCache();
// Edits made offline: send what's waiting, and keep trying while anything is.
startSync();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename={basename}>
      <ScreenTransition>
      <Routes>
        <Route path="/" element={<BandPicker />} />
        <Route path="/invite/:token" element={<InvitePage />} />
        <Route path="/app-sign-in" element={<AppSignInPage />} />
        <Route path="/account" element={<RequireCan need="signedIn"><AccountPage /></RequireCan>} />
        <Route path="/email/unsubscribe" element={<EmailUnsubscribe />} />
        <Route path="/help" element={<Suspense fallback={pageFallback}><HelpIndex /></Suspense>} />
        <Route path="/help/:slug" element={<Suspense fallback={pageFallback}><HelpGuide /></Suspense>} />
        <Route path="/legal/privacy" element={<Suspense fallback={pageFallback}><PrivacyPolicy /></Suspense>} />
        <Route path="/legal/terms" element={<Suspense fallback={pageFallback}><TermsOfService /></Suspense>} />
        <Route path="/legal/licenses" element={<Suspense fallback={pageFallback}><Licenses /></Suspense>} />
        <Route path="/admin" element={<Suspense fallback={pageFallback}><SiteAdminPage /></Suspense>} />
        <Route
          path="/admin/new-band"
          element={
            <Suspense fallback={adminFallback}>
              <RequireCan need="signedIn"><NewBandPage /></RequireCan>
            </Suspense>
          }
        />
        <Route path="/:bandSlug" element={<Suspense fallback={pageFallback}><BandApp /></Suspense>}>
          <Route index element={<Suspense fallback={pageFallback}><App /></Suspense>} />
          <Route
            path="billing"
            element={
              <Suspense fallback={pageFallback}>
                <RequireCan need="band.billing"><BillingPage /></RequireCan>
              </Suspense>
            }
          />
          <Route
            path="admin/add-song"
            element={
              <Suspense fallback={adminFallback}>
                <RequireCan need="song.create"><AddSongWizard /></RequireCan>
              </Suspense>
            }
          />
          <Route
            path="admin/edit-song/:songId"
            element={
              <Suspense fallback={adminFallback}>
                <RequireCan need="song.content.write"><EditSongPage /></RequireCan>
              </Suspense>
            }
          />
          <Route
            path="admin/align/:songId"
            element={
              <Suspense fallback={adminFallback}>
                <RequireCan need="song.audio.write"><AlignSongPage /></RequireCan>
              </Suspense>
            }
          />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
      </ScreenTransition>
      <DialogHost />
      <SignInHandoff />
    </BrowserRouter>
  </StrictMode>,
)
