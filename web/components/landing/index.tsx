import type { ReactNode } from 'react';
import { ClosingCta } from './closing-cta';
import { DashboardFeatures } from './dashboard-features';
import { Faq } from './faq';
import { Hero } from './hero';
import { HowItWorks } from './how-it-works';
import { MobileCta } from './mobile-cta';
import { Pricing } from './pricing';
import { SiteFooter } from './site-footer';
import { SiteNav } from './site-nav';
import { StructuredData } from './structured-data';

/**
 * The public page, from the website repo (community-manager-website). It uses Tailwind's default
 * type scale (`landing-type`) instead of the app's dense one. `notices` are sign-in errors and
 * similar messages; they show under the nav. `stars` is the repository's GitHub star count for
 * the nav (`githubStars()`), fetched on the server. Signing in is on /sign-in.
 */
export function Landing({ notices, stars }: { notices?: ReactNode; stars?: number | null }) {
  return (
    <div className="landing-type">
      <StructuredData />
      <SiteNav stars={stars ?? null} />
      <main id="main" tabIndex={-1} className="outline-none">
        <Hero notices={notices} />
        <HowItWorks />
        <DashboardFeatures />
        <Pricing />
        <Faq />
        <ClosingCta />
      </main>
      <SiteFooter />
      <MobileCta />
    </div>
  );
}
