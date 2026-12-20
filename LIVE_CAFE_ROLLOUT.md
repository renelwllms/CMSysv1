# BrewPoint live café rollout

## Prepare staff access and contact delivery

1. Use a production database snapshot for staging. Review the production staff list by email and verify that at least one named administrator has a private password. The migration disables the old shared seed accounts and leaves order attribution intact. To create the first named administrator from the server, use a private terminal with the intended database configured.

   ```bash
   cd /home/epladmin/CMS/backend
   read -r -s -p 'Named administrator password: ' BREWPOINT_ADMIN_PASSWORD
   printf '\n'
   printf '%s\n' "$BREWPOINT_ADMIN_PASSWORD" | ./node_modules/.bin/ts-node prisma/create-admin.ts 'owner@your-domain.example' 'Café owner'
   unset BREWPOINT_ADMIN_PASSWORD
   ```

2. Set `AUTH_MFA_ENCRYPTION_KEY` to a stable, securely stored 32-byte hex key. Generate it once with `openssl rand -hex 32` and keep a recoverable protected copy alongside production secrets. A replacement key requires staff to enroll their authenticators again. Set `TABLE_ORDER_BASE_URL=https://cms.edgepoint.co.nz` and confirm the POS API and WebSocket URLs point to the production origin.
3. Configure a Cloudflare Turnstile widget for `cms.edgepoint.co.nz`. Set its backend `TURNSTILE_SECRET_KEY` and `TURNSTILE_HOSTNAME` and the frontend build variable `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. Configure `RESEND_API_KEY` and `CONTACT_MAIL_FROM` with a verified sending domain. Requests go to `support@edgepoint.co.nz`. Set `TRUSTED_PROXY_CIDRS` to the actual controlled proxy addresses, configure the edge to establish or replace the client IP forwarding chain, and verify that direct access cannot spoof it.
4. Use a confirmed closed-hours window. Back up the live database and uploads and record the release and restore points. Run `prisma generate` and build the frontend and backend in staging. On the established production database, apply the checked-in SQL in a transaction, then record the migration with `prisma migrate resolve --applied 20261212010000_live_cafe` if your production migration workflow applies SQL directly. Install the staged release and restart the application. Confirm an administrator can enroll and save their recovery codes. Add or check named staff under **Settings → User Management**. Confirm logout, password re-entry, browser trust, and revoked demo access. Send a demo test from a production browser and verify receipt at the support inbox.

## Kitchen Display and printers

Apply migration `20261218010000_order_flow` and regenerate Prisma Client before launching the updated services. Existing printer credentials remain assigned to the kitchen. In Settings, check the global Branding logo. Both printers use the same logo via the updated ESC/POS agent.

Run one agent per destination. Give each its own credential, printer address and persistent `PRINT_JOURNAL` path. Use the independent test and enable controls for Kitchen and Reception. Verify that a paid sale prints one reception receipt and that the preparation ticket arrives only after any required cashier approval. The display should show the order source. Mark it ready before completing pickup.

Use the [WhatsApp setup guide](docs/qr-checkout/implementation-and-rollout.md) to configure the approved templates. Pickup alerts default to off. The ready template takes the customer name and order number in that order.


- In **Settings → System → Kitchen settings**, verify a fresh authenticator code and create a pairing code. Open `https://cms.edgepoint.co.nz/dashboard/kitchen` on the kitchen device without a staff session and enter the code. The pairing lasts 90 days. Reboot the display and briefly interrupt its network connection to verify automatic recovery. Revoke an old pairing from Settings when replacing a device.
- Automatic printing starts off. When an ESC/POS LAN printer is available, reserve its private IPv4 address. Install Node.js 20 or newer on an always-on café computer and run the print agent as a single service under a dedicated account. Keep its journal in a writable, persistent private directory and configure restart on service or machine restart.
- In Kitchen settings, create the print service credential after verification. Configure the local service with `BREWPOINT_PRINT_TOKEN`, `PRINTER_HOST`, `PRINTER_PORT` (default `9100`), `PRINTER_COLUMNS` (default `42`, or `32` for many 58 mm printers), and `PRINT_JOURNAL`. The default `BREWPOINT_API_URL` is `https://cms-api.edgepoint.co.nz/api/`.

  ```bash
  node tools/kitchen-print-agent.mjs
  ```

- Print a test ticket, check the paper, then enable automatic printing in Settings. Submit one order and confirm one ticket while two displays are open and one reconnects. Test printer downtime and manual reprint. A **Check printer** result means the service could not confirm dispatch. Inspect the actual printer before reprinting. Keep printing off until the physical test passes.

## Replace table signs and check both ordering flows

1. Open **Tables → Regenerate and print active table QRs**. Download and open the printable sheet. Confirm each active table has a label. Replace and scan each physical sign in place and record it on the checklist.
2. Use a guest phone to place a test order from a production QR and confirm the correct table, guest contact validation, and appearance on the Kitchen Display. Then create and pay for a staff POS walk-in with both contact fields blank. Verify the kitchen ticket and order-number lookup.
3. Monitor sign-in errors, queued contact delivery failures, kitchen reconnection, and order/payment submissions through opening. For a release failure, pause rollout before reopening and restore from the verified release and backup point. Keep named-account and demo restrictions in force during recovery. Preserve any orders accepted after the backup before restoring data.
