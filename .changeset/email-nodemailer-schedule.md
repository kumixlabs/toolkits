---
"@kumix/email": patch
---

Reject `scheduledAt` in the Nodemailer provider with `{ success: false }` instead of silently ignoring it and sending immediately. Use the Resend provider for scheduled sends.
