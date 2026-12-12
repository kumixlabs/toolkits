---
"@kumix/utils": patch
---

Fix the declaration build of the JWT helpers by importing `jsonwebtoken` as a namespace instead of relying on its default export.
