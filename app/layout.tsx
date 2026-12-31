import PasswordUpdatedNotice from '../components/PasswordUpdatedNotice';
import ShopifyErrorNotice from '../components/ShopifyErrorNotice';
import SupportWidget from '../components/SupportWidget';
import TrybePixel from "../components/marketing/TrybePixel";
import ChatbaseIdentity from "../components/ChatbaseIdentity";
import './globals.css';
import React from 'react';
import Providers from './Providers';
import ThemeWrapper from '@/components/ThemeWrapper';
import NettmarkOfferTracker from '../components/marketing/NettmarkOfferTracker';
import BusinessProductAnalytics from '../components/analytics/BusinessProductAnalytics';
import MarketingTrackerGate from '../components/marketing/MarketingTrackerGate';
import { Toaster } from 'react-hot-toast';
import Script from 'next/script';
import { META_PIXEL_ID } from '@/../utils/marketing/metaPixel';

const REDDIT_PIXEL_ID = 'a2_jpxi5jrkyvlx';
const TIKTOK_PIXEL_ID = 'DAOA0D3C77U5VV2VBMNG';

const themeInitScript = `
(function () {
  try {
    var storedTheme = window.localStorage.getItem('nettmark.theme');
    var storedThemeSource = window.localStorage.getItem('nettmark.themeSource');
    var theme =
      storedThemeSource === 'manual' && (storedTheme === 'light' || storedTheme === 'dark')
        ? storedTheme
        : 'dark';
    var root = document.documentElement;
    var body = document.body;

    root.classList.remove('light', 'dark');
    root.classList.add(theme);
    root.style.colorScheme = theme;

    if (body) {
      body.classList.remove('light', 'dark');
      body.classList.add(theme);
      body.style.colorScheme = theme;
    }
  } catch (error) {}
})();
`;

const mobileInputZoomGuard = `
@media (max-width: 768px), (pointer: coarse) {
  input:not([type='checkbox']):not([type='radio']):not([type='range']):not([type='color']),
  select,
  textarea {
    font-size: 16px !important;
  }
}
`;

export const metadata = {
  title: 'Nettmark',
  description: 'Nettmark – The Fastest Growing Affiliate Platform on the Planet',
  metadataBase: new URL('https://www.nettmark.com'),
  icons: {
    icon: '/Nettmark-icon.png',
    apple: '/apple-touch-icon.png',
  },
  appleWebApp: {
    capable: true,
    title: 'Nettmark',
    statusBarStyle: 'black-translucent',
  },
  openGraph: {
    title: 'Nettmark',
    description: 'Join the future of performance marketing.',
    url: 'https://www.nettmark.com',
    siteName: 'Nettmark',
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Nettmark Preview',
      },
    ],
    type: 'website',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // Production marketing trackers, including the Meta pixel, stay off Preview/staging deployments.
  const marketingTrackersEnabled = process.env.VERCEL_ENV === 'production';
  return (
    <html lang="en" className="dark bg-[#0b0b0b] text-white" suppressHydrationWarning>
      <body className="dark min-h-screen bg-gradient-to-b from-[#0b0b0b] to-[#0e0e0e] antialiased">
        <script id="theme-init" dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <style id="mobile-input-zoom-guard" dangerouslySetInnerHTML={{ __html: mobileInputZoomGuard }} />
        <Providers>
          <ThemeWrapper>
            {children}
            <BusinessProductAnalytics />
            <Toaster
              position="top-center"
              gutter={10}
              toastOptions={{
                duration: 3500,
                style: {
                  fontSize: "14px",
                  borderRadius: "14px",
                },
              }}
            />
            {marketingTrackersEnabled && <MarketingTrackerGate enabled={marketingTrackersEnabled}>
            <TrybePixel />
            <Script
              id="reddit-pixel-base"
              strategy="afterInteractive"
              dangerouslySetInnerHTML={{
                __html: `
!function(w,d){if(!w.rdt){var p=w.rdt=function(){p.sendEvent?p.sendEvent.apply(p,arguments):p.callQueue.push(arguments)};p.callQueue=[];var t=d.createElement("script");t.src="https://www.redditstatic.com/ads/pixel.js?pixel_id=${REDDIT_PIXEL_ID}",t.async=!0;var s=d.getElementsByTagName("script")[0];s.parentNode.insertBefore(t,s)}}(window,document);
rdt('init','${REDDIT_PIXEL_ID}');
rdt('track','PageVisit');
(function(){
  try {
    var clickId = new URLSearchParams(window.location.search).get('rdt_cid');
    if (clickId) {
      window.localStorage.setItem('nettmark.redditClickId', clickId);
    }
  } catch (e) {}
})();
`
              }}
            />
            <Script
              id="tiktok-pixel-base"
              strategy="afterInteractive"
              dangerouslySetInnerHTML={{
                __html: `
!function (w, d, t) {
  w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e},ttq.load=function(e,n){var r="https://analytics.tiktok.com/i18n/pixel/events.js",o=n&&n.partner;ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=r,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};n=document.createElement("script");n.type="text/javascript",n.async=!0,n.src=r+"?sdkid="+e+"&lib="+t;e=document.getElementsByTagName("script")[0];e.parentNode.insertBefore(n,e)};
  ttq.load('${TIKTOK_PIXEL_ID}');
  ttq.page();
}(window, document, 'ttq');
`
              }}
            />
            </MarketingTrackerGate>}
            {/* Meta pixel (incl. browser Lead with CAPI dedupe) loads on production deployments only. */}
            {marketingTrackersEnabled && <>
            <Script
              id="meta-pixel-base"
              strategy="afterInteractive"
              dangerouslySetInnerHTML={{
                __html: `
!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '${META_PIXEL_ID}');
fbq('track', 'PageView');
`
              }}
            />
            <noscript>
              <img
                height="1"
                width="1"
                style={{ display: 'none' }}
                src={`https://www.facebook.com/tr?id=${META_PIXEL_ID}&ev=PageView&noscript=1`}
                alt=""
              />
            </noscript>
            </>}
            <PasswordUpdatedNotice />
            <ShopifyErrorNotice />
            <SupportWidget />
            <ChatbaseIdentity />
            <Script
              id="data-minimisation-footer-link"
              strategy="afterInteractive"
              dangerouslySetInnerHTML={{
                __html: `
(function(){
  function addPolicyLink(){
    var footer = document.querySelector('footer');
    if(!footer || footer.querySelector('a[href="/legal/privacy/data-minimisation"]')) return;
    var privacy = footer.querySelector('a[href="/legal/privacy"]');
    if(!privacy || !privacy.parentElement) return;
    var link = document.createElement('a');
    link.href = '/legal/privacy/data-minimisation';
    link.textContent = 'Data Minimisation';
    link.className = privacy.className;
    privacy.parentElement.insertBefore(link, privacy.nextSibling);
  }
  addPolicyLink();
  var observer = new MutationObserver(addPolicyLink);
  observer.observe(document.body, { childList: true, subtree: true });
})();
`
              }}
            />
            {marketingTrackersEnabled && <MarketingTrackerGate enabled={marketingTrackersEnabled}>
              <NettmarkOfferTracker />
            </MarketingTrackerGate>}
          </ThemeWrapper>
        </Providers>
      </body>
    </html>
  );
}
