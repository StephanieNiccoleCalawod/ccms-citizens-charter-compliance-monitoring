import { DM_Serif_Display, Inter, JetBrains_Mono } from 'next/font/google';
import { ClerkProvider } from '@clerk/nextjs';
import './globals.css';
import ClerkRegistrar from '../components/auth/ClerkRegistrar.js';
import { BRAND, BRAND_MAROON } from '../lib/constants/brand.js';
import { CLERK_SIGN_IN_PATH, PASSWORD_SIGN_IN_PATH, clerkEnabled, clerkPublishableKey } from '../lib/auth/provider.js';
import PrintLetterhead from '../components/print/PrintLetterhead.js';

// Inter is the one CCCMS typeface (every page, heading, button, form, table, sidebar, modal and public page). next/font
// downloads it at build time and serves it from this app (no request to Google from the browser), and its size-adjusted
// fallback keeps the text from shifting when the font arrives. It is Tailwind's --font-sans token (see globals.css). It is a
// variable font, so no weight list is needed.
const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-inter' });

// The one display exception: DM Serif Display for the public landing hero headline only (font-display utility in
// LandingHero.js). It has a single weight; italic is loaded for the highlighted words.
const dmSerifDisplay = DM_Serif_Display({ weight: '400', style: ['normal', 'italic'], subsets: ['latin'], display: 'swap', variable: '--font-dm-serif' });

// The font stack handed to third-party widgets (Clerk) that do not inherit the page font on their own.
const FONT_STACK = 'var(--font-inter), Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

// Clerk's widgets (the hosted sign-in form) in the CCCMS look: Inter, and the brand maroon for the primary
// "Continue" button and links. Clerk derives its hover/pressed shades from colorPrimary.
const CLERK_APPEARANCE = { variables: { fontFamily: FONT_STACK, colorPrimary: BRAND_MAROON, colorPrimaryForeground: '#ffffff' } };

// DEF-07: JetBrains Mono is for identifiers people read out or copy (tracking number, complaint reference, rating code,
// OR number, student number, queue ticket number) via the font-code utility. It tells 0/O and 1/l/I apart. Other
// numbers use the body font with tabular-nums (the browser default monospace is not used).
const jetBrainsMono = JetBrains_Mono({ subsets: ['latin'], display: 'swap', variable: '--font-jetbrains-mono' });

export const metadata = {
  title: `${BRAND.system} | ${BRAND.campus}`,
  description: "Citizen's Charter Compliance/Monitoring System",
};

// Clerk sign-in (Landas 1): Clerk is loaded only when NEXT_PUBLIC_AUTH_PROVIDER is dual or clerk AND a publishable key is
// set (lib/auth/provider.js). Otherwise the page is exactly as before and no Clerk script is requested. Passing the key
// explicitly also keeps Clerk's "keyless" development mode from ever starting.
export default function RootLayout({ children }) {
  const content = clerkEnabled() ? (
    <ClerkProvider publishableKey={clerkPublishableKey()} signInUrl={CLERK_SIGN_IN_PATH} afterSignOutUrl={PASSWORD_SIGN_IN_PATH} appearance={CLERK_APPEARANCE}>
      <ClerkRegistrar />
      {children}
    </ClerkProvider>
  ) : (
    children
  );
  return (
    <html lang="en" className={`${inter.variable} ${dmSerifDisplay.variable} ${jetBrainsMono.variable}`}>
      {/* Mounted once, as a direct sibling of the page content rather than inside any report/slip article: Chrome's
          print engine only repeats a `position: fixed` element on every printed page when nothing between it and
          the page root is itself positioned (relative/absolute/fixed/sticky) - nesting it inside each report's own
          (position: absolute) print area stopped it from repeating past page 1. See globals.css for which pages
          show it (CSS keyed off .report-print-area/.doc-print-area existing anywhere in the document). */}
      <body>
        {content}
        <PrintLetterhead />
      </body>
    </html>
  );
}
