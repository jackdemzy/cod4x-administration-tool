# UI Design A Implementation Plan

**Goal:** Apply the approved mockup A (current green, grouped sidebar, ripple) plus points 1-7 to the desktop UI.
**Spec:** mockup artifact "CoD4x Control – 5 UI-Entwürfe", variant A; Rafiki's choice 2027-01-02: "Ja A und 1 - 7".
**Execution:** native, in one session; tests at the end (user rule: build all, review once).

## Global Constraints
- No new dependency. Desktop CSP unchanged. Menu structure and German/English unchanged.
- Colours come from CSS variables with the dark value as fallback (remote web app has no theme sheet).
- Status is never colour alone (symbol + text). Respect prefers-reduced-motion.
- Demo Radar stays dark (canvas rendering).

## Tasks
- [ ] 1 Theme: variables in `src/styles.css` (dark, light), codemod of hex colours and small font sizes in desktop `.jsx`.
- [ ] 2 Look and click: SVG menu icons, calmer top bar, `lib/ui-feedback.js` (ripple; busy, done check and toast for the POST/PUT/DELETE a click starts, via `apiFetch`). Test: `test/ui-feedback.test.mjs`.
- [ ] 3 Points 1-4: `lib/ui-kit.jsx` (`StatusBadge`, `EmptyState`, `Skeleton`), primary/danger button classes.
- [ ] 4 Points 5-6: `Sparkline` of the last 6 h on monitor cards, `CodText` for `^0-^9` names. Test: `test/ui-kit.test.mjs`.
- [ ] 5 Point 7: light/dark and compact switches in the sidebar footer, kept in localStorage.
- [ ] 6 Full test suite, preflight, screenshots both themes, review, PR.

## Review Focus
- Light theme: unreadable text from a colour the codemod missed.
- Storage unavailable: app still starts in dark, comfortable.
- Failed request: no success check or toast.
