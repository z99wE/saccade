# Security Policy

Saccade is a client-side BYOK eval harness: provider API keys and uploaded images are
meant to stay in the user's browser. If you find a way to break that, please tell us
privately first.

## Reporting a vulnerability

Email the maintainer via the contact form at https://saccade.festiya.workers.dev/#/contact
or open a private security advisory on GitHub. Do **not** open a public issue with
exploit details. We aim to acknowledge within 72 hours.

## Scope & posture

- **Client:** keys live only in the run-form input (no localStorage/cookies); CSP
  `connect-src` allowlists exactly the supported provider APIs, so keys/images cannot be
  sent anywhere else. All styling is class-based because `style-src 'self'` blocks inline
  styles.
- **Server (Cloudflare Worker + D1, free tier):** parameterized SQL only; strict input
  allowlists and length caps on every endpoint; per-IP in-memory rate limits; org keys
  stored as SHA-256 hashes (plaintext shown once); feedback IPs stored hashed; no request
  bodies or headers are logged; security headers via `public/_headers`.
- **Data:** the DB stores aggregate run scores, hashed keys, and contact-form messages —
  never provider keys or user images. BYO runs are never posted to the leaderboard.

## Out of scope

- The hosted instance's availability, or issues in third-party provider APIs.
- Findings that require already having the victim's key (the key never leaves their
  browser by design).
