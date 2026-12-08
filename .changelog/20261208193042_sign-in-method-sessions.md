---
type: security
---

A session from before multi-factor authentication or OpenID Connect was turned on kept full access, and a session cookie alone could create an ETAPI token. Changing the sign-in method now logs out the other sessions, and creating a token asks for the password.