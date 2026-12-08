# IT Asset Checkout Portal

A local DWP interview demo for checking out workplace devices, recording returns, and tracing who handled each handover. The interface uses Shards Dashboard Lite, HTML, CSS, and browser JavaScript. Express serves the UI and API, and PostgreSQL stores the inventory and history.

## Run

From this folder, start Docker and run:

```sh
docker compose up -d --build --wait
```

Open [the homepage](http://127.0.0.1:3090) to see the employee walkthrough, then select **Open workspace**. The walkthrough uses sample screens. The workspace includes fictional employees, devices, and sample loans. The local demo uses a single fixed audit actor, **Demo technician**, and binds to loopback. Add authentication and derive the actor from the signed-in account before using it as a shared staff tool. PostgreSQL is available to the app on the Compose network. On a Mac using the default Colima profile, if the container is healthy and the browser cannot reach it, forward the loopback port through Colima's SSH socket:

```sh
ssh -S ~/.colima/_lima/colima/ssh.sock -O forward -L 127.0.0.1:3090:127.0.0.1:3090 localhost
```

`docker compose down` stops the app and preserves the data.

## Demo in two minutes

1. Open **Dell Latitude 5440**, expand **QR label**, and download the PNG. Close the record, select **Scan QR**, and upload it to reopen the device. A webcam can scan the same label from another screen or a printout. You can also enter **IT-1001**. Camera access requires browser permission on localhost or HTTPS.
2. Pick a demo employee and a **Return by** date, then click **Assign device**. An empty due date creates a 14-day loan.
3. Open **Returns** and filter for **Overdue**. Open a loan and click **Copy follow-up** to copy a reminder for manual use. Click **Return device** to close the loan. The device leaves the queue and the event appears in **Audit history**.
4. To demonstrate concurrent checkout, open the same available device in two tabs, select a different employee in each, and submit both. The first request assigns it. The second receives HTTP **409 Conflict** and refreshes to show the current assignee.

## How to explain it

> “A QR label contains only the asset tag. The browser reads it and asks Express for the device record. When a technician assigns or returns a device, Express locks that device row in PostgreSQL. The assignment and its audit event commit together. A unique index also enforces one open assignment per device.”

- **Inventory status** comes from the presence of an assignment with no return timestamp.
- **Loan status** is calculated in PostgreSQL from the due date and current office date (Asia/Kolkata).
- **Transactions** keep assignments and audit events in sync. If either write fails, both roll back.
- **QR scanning** looks up the record. The separate assign or return action changes it.

## Verify

Run integration tests against a disposable instance so the interview demo keeps its own history. Install Node.js 24 or newer and Docker first.

```sh
npm ci
npx playwright install chromium
ASSET_PORT=3091 docker compose -p it-asset-checkout-test up -d --build --wait
npm test
ASSET_PORT=3091 docker compose -p it-asset-checkout-test down
```

The tests exercise concurrent checkout and return, persisted audit events, return deadlines, overdue filtering, the employee walkthrough, and and lookup from a QR image and a simulated camera stream. Set `PLAYWRIGHT_CHROME` to a Chrome executable to use an existing browser.

Shards Dashboard Lite is by DesignRevision. Its MIT license is bundled in [public/vendor/LICENSE-Shards.txt](public/vendor/LICENSE-Shards.txt). The app uses Bootstrap and the Shards dashboard stylesheet, with its own inventory layout and workflow.
