// Deployment configuration (ADR-0015). A deployment replaces this file at start-up with
// `window.__LAP_ENV__ = { ... }` written from its environment (MobileAI deploy/), so one built
// bundle serves any deployment without rebuilding. Empty here: the defaults in index.html apply.
// Never a secret (I-12): everything in this file is readable by anyone who can open the page.
