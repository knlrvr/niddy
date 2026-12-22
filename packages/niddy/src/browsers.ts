// Browser-specific code. niddy records coverage in Chromium only, so a map can't see code that
// only runs in Firefox or WebKit. Selection makes up for it in two ways (applied in expand.ts):
//
// - A test selected in a Chromium project is also selected in every non-Chromium project that
//   has the same test.
// - A changed file that branches on the browser (reads the user agent, checks for an engine's
//   globals, uses vendor-prefixed APIs or CSS, or feature-tests with @supports or CSS.supports)
//   runs every test in the non-Chromium projects: Chromium's coverage says nothing about the
//   branches it didn't take.
//
// This module finds the second kind, by a plain scan of the file's text.

import { stripComments } from './expand.ts';

const CHECKS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/\bnavigator\s*\.\s*(userAgentData|userAgent|vendor|appVersion|appName)\b/, (m) => `it reads navigator.${m[1]}`],
  [/\b(?:window|globalThis|self)\s*\.\s*(chrome|safari|opera|InstallTrigger|MSStream)\b/, (m) => `it checks window.${m[1]}`],
  [/['"](chrome|safari|opera|InstallTrigger|MSStream)['"]\s+in\s+(?:window|globalThis|self)\b/, (m) => `it checks for window.${m[1]}`],
  [/\bInstallTrigger\b/, () => 'it checks InstallTrigger'],
  [/\bdocument\s*\.\s*documentMode\b/, () => 'it checks document.documentMode'],
  [/\bCSS\s*\.\s*supports\s*\(/, () => 'it calls CSS.supports()'],
  [/@supports\b/, () => 'it uses @supports'],
  [/-(webkit|moz)-[a-z]/, (m) => `it uses the -${m[1]}- prefix`],
  // Prefixed DOM APIs (webkitRequestFullscreen) and style keys (WebkitLineClamp, MozAppearance).
  [/\b(?:webkit|moz|Webkit|WebKit|Moz)[A-Z]\w*/, (m) => `it uses ${m[0]}`],
];

/** How a file's code branches on the browser, or null if it doesn't seem to. */
export function engineSpecific(text: string): string | null {
  const src = stripComments(text);
  for (const [pattern, why] of CHECKS) {
    const m = pattern.exec(src);
    if (m) return why(m);
  }
  return null;
}
