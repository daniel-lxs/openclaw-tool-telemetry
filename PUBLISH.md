# Publish to ClawHub

Run these in a fresh clone of this repository, on `main`, with Node 24.16 or newer.

1. Install:

   ```bash
   npm ci
   ```

2. Check and preview:

   ```bash
   npm run release:check
   ```

   You should see the tests pass, `"valid": true`, and then
   `Dry run - nothing will be published.` with `Name: @openclaw/tool-telemetry`
   and `Version:` the version to publish.

3. Sign in to ClawHub (only the first time on this computer):

   ```bash
   npx clawhub login
   ```

   Approve the sign-in in the browser page it opens.

4. Publish:

   ```bash
   npm run release
   ```

   It waits until ClawHub finishes its checks and says the version is published.

If any step prints an error, stop and send the output to Dan.
