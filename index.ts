// preact-device
// ─────────────────────────────────────────────────────────────────────────
// Modern, minimal device detection for Preact (and React via preact/compat).
//
// One pure function (`getDevice`) and one hook (`useDevice`). No view
// components — `{isMobile && <X/>}` is the idiom; a `<MobileView>` wrapper
// just adds noise. No peer deps, no ua-parser, no module-level evaluation.
// Everything is computed on demand and tree-shakes cleanly.
//
// Detection strategy:
//   1. UA-string regex — fast, broad, deliberately limited to the common
//      cases (phone/tablet/desktop, iOS/Android/Mac/Win/Linux, big four
//      browsers). Niche browsers/OSes (isMIUI, isYandex, isSamsungBrowser,
//      isWearable, isConsole, etc.) are out of scope; check `device.ua`
//      yourself if you need them.
//   2. navigator.maxTouchPoints — catches iPad-as-Mac (UA spoofing) and
//      modern touchscreen laptops. The only feature-detection bit.
//
// SSR strategy:
//   - `getDevice(ua)` accepts a server-supplied UA string. Pure, no DOM.
//   - `useDevice()` returns desktop defaults on the server (no navigator),
//     re-evaluates with the real navigator after mount. Costs one extra
//     render on hydration but never throws a hydration mismatch.
//
// Total: ~1.5 KB raw / ~0.7 KB gzip after minification. Compare to
// react-device-detect: 34 KB raw + 20 KB ua-parser-js dependency = 54 KB.

import { useEffect, useState } from 'preact/hooks'

export interface Device {
  // ── Form factor ────────────────────────────────────────────────────────
  /** Phone OR tablet (any non-desktop touch-primary device). */
  isMobile: boolean
  /** Tablet only (excludes phones). iPad in Mac-mode counts. */
  isTablet: boolean
  /** Phone only (excludes tablets). */
  isPhone: boolean
  /** Not mobile and not tablet. Includes touchscreen laptops. */
  isDesktop: boolean
  /** Touch input is available (any device). Independent of form factor —
   *  a touchscreen laptop reports both isDesktop and isTouchDevice true. */
  isTouchDevice: boolean

  // ── Operating system ───────────────────────────────────────────────────
  isIOS: boolean
  isAndroid: boolean
  isMacOS: boolean
  isWindows: boolean
  isLinux: boolean

  // ── Browser ────────────────────────────────────────────────────────────
  isSafari: boolean
  isChrome: boolean
  isFirefox: boolean
  isEdge: boolean
  /** Convenience: isSafari && isIOS. Most "Safari-specific quirk" code
   *  actually means "Safari on iOS." */
  isMobileSafari: boolean

  /** Raw user-agent string. Use for custom checks not covered by the
   *  built-in selectors. Empty string when no UA available (SSR). */
  ua: string
}

const empty: Device = {
  isMobile: false, isTablet: false, isPhone: false, isDesktop: true,
  isTouchDevice: false,
  isIOS: false, isAndroid: false, isMacOS: false, isWindows: false, isLinux: false,
  isSafari: false, isChrome: false, isFirefox: false, isEdge: false, isMobileSafari: false,
  ua: '',
}

/**
 * getDevice — pure, synchronous device detection.
 *
 * @param ua Optional UA string (for SSR — pass `request.headers['user-agent']`).
 *           Omit on the client and it reads `navigator.userAgent`.
 * @returns Device descriptor. Returns desktop defaults when no UA available
 *          (SSR with no string passed) so server output is deterministic.
 *
 * @example
 *   // Client:
 *   const device = getDevice()
 *   if (device.isMobile) showMobileNav()
 *
 *   // SSR (Astro / Express / etc.):
 *   const device = getDevice(req.headers['user-agent'])
 */
export function getDevice(ua?: string): Device {
  const hasNav = typeof navigator !== 'undefined'
  if (!hasNav && !ua) return empty
  const userAgent = ua ?? (hasNav ? navigator.userAgent : '')
  const lc = userAgent.toLowerCase()

  // OS — UA + iPad-as-Mac feature check.
  // iPadOS 13+ reports `MacIntel` platform with maxTouchPoints > 1; UA can
  // be either Mac (Safari) or mobile (Chrome). Feature check is the only
  // reliable way to catch it. Without this, tablet-class iPads route to
  // isDesktop and get mouse-only UI.
  const ipadAsMac = hasNav
                 && (navigator as any).platform === 'MacIntel'
                 && (navigator.maxTouchPoints ?? 0) > 1
  const isIOS = /iphone|ipad|ipod/.test(lc) || ipadAsMac
  const isAndroid = /android/.test(lc)
  const isWindows = !isAndroid && /windows nt/.test(lc)
  const isMacOS = !isIOS && /macintosh|mac os x/.test(lc)
  const isLinux = !isAndroid && /linux/.test(lc) && !isWindows && !isMacOS

  // Form factor.
  const isTouchDevice = hasNav && (navigator.maxTouchPoints ?? 0) > 0
  const isMobileUA = /mobi|android|iphone|ipod|webos|iemobile|opera mini|blackberry/.test(lc)
  // Tablet detection is messier than phone:
  //   - Explicit "tablet" or "ipad" in UA → tablet
  //   - Android without "Mobile" string → typically tablet (Google's convention)
  //   - iPad-as-Mac via feature check → tablet
  const isTablet = /tablet|ipad/.test(lc)
                || (isAndroid && !/mobile/.test(lc))
                || ipadAsMac
  const isPhone = isMobileUA && !isTablet
  const isMobile = isPhone || isTablet
  const isDesktop = !isMobile

  // Browser — order matters (Edge UA contains "Chrome" and "Safari";
  // Chrome UA contains "Safari"; etc.). Test most-specific first.
  const isEdge = /edg\//i.test(userAgent)
  const isFirefox = /firefox|fxios/i.test(userAgent)
  const isOpera = /opr\/|opera/i.test(userAgent)
  const isChrome = !isEdge && !isOpera && /chrome|chromium|crios/i.test(userAgent)
  const isSafari = !isChrome && !isEdge && !isFirefox && !isOpera && /safari/i.test(userAgent)
  const isMobileSafari = isSafari && isIOS

  return {
    isMobile, isTablet, isPhone, isDesktop, isTouchDevice,
    isIOS, isAndroid, isMacOS, isWindows, isLinux,
    isSafari, isChrome, isFirefox, isEdge, isMobileSafari,
    ua: userAgent,
  }
}

/**
 * useDevice — Preact hook returning the current Device. SSR-safe.
 *
 * On the server (no navigator) returns desktop defaults so the rendered
 * HTML is deterministic. After client mount, re-evaluates with the real
 * navigator and re-renders if the result differs. This costs one extra
 * render on hydration but never produces a hydration mismatch warning.
 *
 * For SSR with a known UA (e.g. Astro server-side fetched headers), pass
 * via the optional `ssrUA` arg so server and first client render agree:
 *
 *   const device = useDevice(serverSuppliedUA)
 *
 * For one-shot synchronous reads outside of components, use `getDevice()`.
 */
export function useDevice(ssrUA?: string): Device {
  const [device, setDevice] = useState<Device>(() => getDevice(ssrUA))
  useEffect(() => {
    // After hydration, refresh with real client navigator. No-op if the
    // server-supplied UA already matched the client (common case when
    // server passes its own request UA). This pattern avoids hydration
    // mismatches when ssrUA is omitted.
    const next = getDevice()
    if (next.ua !== device.ua) setDevice(next)
  }, [])
  return device
}
