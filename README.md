# WhatsApp Web Integration POC

This repository contains a Proof of Concept (POC) to validate whether WhatsApp Web (via Baileys) can reliably sync messages, detect and log calls (incoming, outgoing, duration), resolve contacts using LIDs, and support multi-session authentication.

## Table of Contents
1. [Installation](#installation)
2. [How to Run](#how-to-run)
3. [Testing Protocol](#testing-protocol)
   - [Phase 1: Authentication & Reconnect](#phase-1-authentication--reconnect)
   - [Phase 2: Message Capture](#phase-2-message-capture)
   - [Phase 3: Call Event Capture](#phase-3-call-event-capture)
   - [Phase 4: LID Mapping Analysis](#phase-4-lid-mapping-analysis)
   - [Phase 5: Multi-Session Validation](#phase-5-multi-session-validation)
4. [File Log Structure](#file-log-structure)

---

## Installation

Ensure you have [Node.js](https://nodejs.org/) installed (v18+ recommended).

1. Clone or open the project folder in your terminal.
2. Navigate to the project root:
   ```bash
   cd whatsapp-poc
   ```
3. Install dependencies:
   ```bash
   npm install
   ```
4. **Corporate Proxy Setup (If your network blocks WhatsApp Web)**:
   - Copy the `.env.example` file to `.env`:
     ```powershell
     copy .env.example .env
     ```
   - Open `.env` in a text editor and set the `PROXY_URL` to your corporate proxy server:
     ```env
     PROXY_URL=http://your-proxy-server-address:port
     # e.g., PROXY_URL=http://proxy.company.com:8080
     ```

---

## How to Run

The POC supports running sessions independently by passing a session name as a command-line argument. By default, it runs `session_a`.

*   To start **Session A**:
    ```bash
    node src/app.js session_a
    ```
*   To start **Session B** (for multi-session validation):
    ```bash
    node src/app.js session_b
    ```

---

## Testing Protocol

To execute the POC verification successfully, perform the following steps:

### Phase 1: Authentication & Reconnect
1. Run `node src/app.js session_a`.
2. A QR code will print in your terminal. Scan it using the WhatsApp app on your phone (under **Settings > Linked Devices**).
3. Once connected, stop the process in the terminal (`Ctrl + C`).
4. Restart it: `node src/app.js session_a`.
5. Verify that it logs back in automatically without showing a new QR code.

### Phase 2: Message Capture
1. Keep `node src/app.js session_a` running.
2. **Test Case 1 (Inbound)**: Send a message from another phone (Phone A) to the connected WhatsApp account.
   - Verify that the terminal prints the message details.
   - Open the directory `logs/session_a/message/` and locate the JSON file starting with `incoming_...`.
3. **Test Case 2 (Outbound)**: Send a message from the connected WhatsApp account to Phone A.
   - Verify that the terminal prints the message details.
   - Locate the JSON file starting with `outgoing_...` in `logs/session_a/message/`.

### Phase 3: Call Event Capture
1. Keep `node src/app.js session_a` running.
2. **Test Case 1 (Incoming Call)**: Call the connected WhatsApp account from Phone A.
   - Verify that call events print in the terminal.
   - Verify that JSON payloads are saved to `logs/session_a/calls/` (starting with `raw_...`).
3. **Test Case 2 (Outgoing Call)**: Initiate a call from the connected WhatsApp account's phone to Phone A.
   - Note if any events print in the terminal, and verify if any `raw_...` call log files are created.
4. **Test Case 3 (Completed Call)**: Call the connected WhatsApp account, answer the call, keep it active for **30 seconds**, and hang up.
   - Check `logs/session_a/calls/` for a file starting with `summary_...`.
   - Verify the `talkDurationSeconds` and `connectionDurationSeconds` inside the summary file.

### Phase 4: LID Mapping Analysis
1. Inspect the file `logs/session_a/lid_mappings.json`.
2. Verify if any LIDs (e.g. `xxxxxxxx@lid`) have been mapped to their corresponding phone number JIDs (e.g. `xxxxxxxx@s.whatsapp.net`).

### Phase 5: Multi-Session Validation
1. Open a new terminal window.
2. Run `node src/app.js session_b`.
3. Scan the QR code using a **different** WhatsApp account (Account B).
4. Verify that:
   - Credentials for Session B are saved under `auth/session_b/`.
   - Logs for Session B are saved under `logs/session_b/`.
   - Both terminals can run simultaneously and capture events independently.

---

## File Log Structure

The application creates logs organized by session:

```text
whatsapp-poc/
├── auth/
│   ├── session_a/           # Credentials for session A
│   └── session_b/           # Credentials for session B
├── logs/
│   ├── session_a/
│   │   ├── message/        # Incoming/outgoing message raw payloads
│   │   ├── calls/          # Raw call events and duration summaries
│   │   └── lid_mappings.json  # LID-to-phone mapping table
│   └── session_b/
│       ├── message/
│       ├── calls/
│       └── lid_mappings.json
```
