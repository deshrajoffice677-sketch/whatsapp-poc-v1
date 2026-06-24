import { makeWASocket, useMultiFileAuthState, DisconnectReason, Browsers } from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { HttpsProxyAgent } from 'https-proxy-agent';
import dotenv from 'dotenv';
import http from 'http';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 1. Session Setup
const args = process.argv.slice(2);
const sessionId = args[0] || 'session_a';
console.log(`\n======================================================`);
console.log(`Starting WhatsApp Sync POC for Session: [${sessionId}]`);
console.log(`======================================================\n`);

// Setup proxy agent
const proxyUrl = process.env.PROXY_URL;
const agent = proxyUrl ? new HttpsProxyAgent(proxyUrl) : undefined;
if (proxyUrl) {
  console.log(`[${sessionId}] Routing traffic through proxy: ${proxyUrl}\n`);
}

// Setup directories
const baseDir = path.join(__dirname, '..');
const authDir = path.join(baseDir, 'auth', sessionId);
const logDir = path.join(baseDir, 'logs', sessionId);
const msgLogDir = path.join(logDir, 'message');
const callLogDir = path.join(logDir, 'calls');

fs.mkdirSync(authDir, { recursive: true });
fs.mkdirSync(msgLogDir, { recursive: true });
fs.mkdirSync(callLogDir, { recursive: true });

// Initialize LID Mappings file
const mappingsFilePath = path.join(logDir, 'lid_mappings.json');
let lidMappings = {};
if (fs.existsSync(mappingsFilePath)) {
  try {
    lidMappings = JSON.parse(fs.readFileSync(mappingsFilePath, 'utf-8'));
  } catch (err) {
    console.error('Error reading existing lid_mappings.json:', err.message);
  }
}

function saveLidMappings() {
  fs.writeFileSync(mappingsFilePath, JSON.stringify(lidMappings, null, 2), 'utf-8');
}

// Memory cache to track active calls
// Structure: { [callId]: { start: number, accept?: number, end?: number, from: string, direction: string, isVideo: boolean } }
const callCache = new Map();

// Configure Pino Logger (reduce noise for terminal readability, log queries to file or warn)
const logger = pino({ level: 'warn' });

async function connectToWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState(authDir);

  const sock = makeWASocket({
    auth: state,
    logger,
    browser: Browsers.macOS('Desktop'),
    agent,
    // Add default sync options
    syncFullHistory: false,
    // Add connection settings to prevent 408 timeouts
    keepAliveIntervalMs: 25000,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000
  });

  const usePairingCode = !!process.env.PHONE_NUMBER;

  // Save credentials on update (critical for reconnect logic)
  sock.ev.on('creds.update', saveCreds);

  // Request pairing code if registration is needed and phone number is set
  if (usePairingCode && !sock.authState.creds.registered) {
    const phoneNumber = process.env.PHONE_NUMBER.replace(/[^0-9]/g, '');
    console.log(`[${sessionId}] Pairing mode enabled. Requesting code for: ${phoneNumber}`);
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(phoneNumber);
        console.log(`\n======================================================`);
        console.log(`[${sessionId}] PAIRING CODE GENERATED: ${code}`);
        console.log(`Enter this code in your WhatsApp app under:`);
        console.log(`Settings > Linked Devices > Link with phone number instead`);
        console.log(`======================================================\n`);
        
        // Also save to file for easy remote retrieval
        fs.writeFileSync(path.join(logDir, 'pairing_code.txt'), code, 'utf-8');
      } catch (err) {
        console.error('Error requesting pairing code:', err);
      }
    }, 6000);
  }

  // 2. Connection Lifecycle
  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr && !usePairingCode) {
      console.log(`[${sessionId}] QR Code received. Scan it with your phone's WhatsApp Web:`);
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      
      console.log(`[${sessionId}] Connection closed. Status: ${statusCode}. Reconnecting: ${shouldReconnect}`);
      if (shouldReconnect) {
        setTimeout(connectToWhatsApp, 3000);
      } else {
        console.log(`[${sessionId}] Logged out. Delete auth/${sessionId} to scan again.`);
      }
    } else if (connection === 'open') {
      console.log(`[${sessionId}] SUCCESS: Connection opened successfully!`);
      const userJid = sock.user.id.split(':')[0] + '@s.whatsapp.net';
      console.log(`[${sessionId}] Connected User JID: ${userJid}`);
    }
  });

  // 3. Message Event Capture
  sock.ev.on('messages.upsert', async (upsert) => {
    // upsert.type is 'notify' or 'append'
    if (upsert.type === 'notify' || upsert.type === 'append') {
      for (const msg of upsert.messages) {
        // Skip status updates and ephemeral protocol messages if needed, but POC requires capturing all
        console.log(`\n[${sessionId}] --- MESSAGE DETECTED ---`);
        
        const messageId = msg.key.id;
        const fromMe = msg.key.fromMe;
        const remoteJid = msg.key.remoteJid;
        const participant = msg.key.participant;
        const pushName = msg.pushName;
        const timestamp = msg.messageTimestamp; // unix timestamp

        // Determine sender and recipient details
        const direction = fromMe ? 'outgoing' : 'incoming';
        const selfJid = sock.user.id.split(':')[0] + '@s.whatsapp.net';
        const sender = fromMe ? selfJid : (participant || remoteJid);
        const recipient = fromMe ? remoteJid : selfJid;

        // Extract message content
        let textContent = '';
        if (msg.message) {
          textContent = msg.message.conversation || 
                        msg.message.extendedTextMessage?.text || 
                        msg.message.imageMessage?.caption || 
                        msg.message.videoMessage?.caption || 
                        '';
        }

        console.log(`Session: ${sessionId}`);
        console.log(`Direction: ${direction}`);
        console.log(`Sender JID: ${sender}`);
        console.log(`Recipient JID: ${recipient}`);
        console.log(`Timestamp: ${new Date(timestamp * 1000).toISOString()}`);
        console.log(`Content: "${textContent}"`);

        // Check for LID mappings in the message payload
        // Sometimes, messages contain both the LID and the traditional phone JID in different fields
        if (remoteJid.endsWith('@lid')) {
          // If we have a push name or we can extract the JID, log it
          console.log(`[LID Detected in message JID: ${remoteJid}]`);
        }

        // Save raw message payload to file
        const payloadFilename = path.join(msgLogDir, `${direction}_${messageId}_${timestamp}.json`);
        const payloadData = {
          sessionId,
          direction,
          sender,
          recipient,
          timestamp,
          messageId,
          pushName,
          content: textContent,
          raw: msg
        };

        fs.writeFileSync(payloadFilename, JSON.stringify(payloadData, null, 2), 'utf-8');
        console.log(`Saved raw message log to: ${path.basename(payloadFilename)}`);
      }
    }
  });

  // 4. Call Event Capture
  sock.ev.on('call', async (callsList) => {
    const timestamp = Math.floor(Date.now() / 1000);
    
    for (const call of callsList) {
      const callId = call.id;
      const fromJid = call.from;
      const status = call.status; // 'offer', 'ringing', 'timeout', 'reject', 'accept', 'terminate'
      const isVideo = call.isVideo;
      const callDateStr = call.date;

      console.log(`\n[${sessionId}] --- CALL EVENT DETECTED ---`);
      console.log(`Call ID: ${callId}`);
      console.log(`Caller: ${fromJid}`);
      console.log(`Status: ${status}`);
      console.log(`Video: ${isVideo}`);
      console.log(`Date: ${callDateStr}`);

      // Save raw call event payload
      const rawCallFilename = path.join(callLogDir, `raw_${callId}_${status}_${timestamp}.json`);
      fs.writeFileSync(rawCallFilename, JSON.stringify({ sessionId, timestamp, event: call }, null, 2), 'utf-8');
      console.log(`Saved raw call event to: ${path.basename(rawCallFilename)}`);

      // Determine call direction
      // By default, if the call is in 'offer' and the caller JID matches our self JID (or is fromMe), it's outbound.
      // However, usually Baileys only gets 'offer' for incoming calls. Let's try to verify.
      const selfJid = sock.user.id.split(':')[0] + '@s.whatsapp.net';
      const direction = fromJid.split('@')[0] === selfJid.split('@')[0] ? 'outbound' : 'inbound';

      // Update callCache in memory
      if (!callCache.has(callId)) {
        callCache.set(callId, {
          id: callId,
          from: fromJid,
          direction,
          isVideo,
          startTime: Date.now(),
          acceptTime: null,
          endTime: null,
          statuses: [status]
        });
      } else {
        const cached = callCache.get(callId);
        cached.statuses.push(status);
        if (status === 'accept' && !cached.acceptTime) {
          cached.acceptTime = Date.now();
        }
      }

      // Check if call terminated
      if (status === 'terminate') {
        const cached = callCache.get(callId);
        cached.endTime = Date.now();
        
        // Calculate durations
        const connectionDurationMs = cached.endTime - cached.startTime;
        const talkDurationMs = cached.acceptTime ? (cached.endTime - cached.acceptTime) : 0;

        const summary = {
          sessionId,
          callId,
          fromJid,
          direction,
          isVideo,
          startTime: new Date(cached.startTime).toISOString(),
          acceptTime: cached.acceptTime ? new Date(cached.acceptTime).toISOString() : null,
          endTime: new Date(cached.endTime).toISOString(),
          connectionDurationSeconds: Math.round(connectionDurationMs / 1000),
          talkDurationSeconds: Math.round(talkDurationMs / 1000),
          finalStatus: 'terminated',
          allStatuses: cached.statuses
        };

        const summaryFilename = path.join(callLogDir, `summary_${callId}.json`);
        fs.writeFileSync(summaryFilename, JSON.stringify(summary, null, 2), 'utf-8');
        console.log(`[${sessionId}] Call completed. Talk Duration: ${summary.talkDurationSeconds}s. Saved summary to: ${path.basename(summaryFilename)}`);
        
        // Remove from memory cache to save memory
        callCache.delete(callId);
      }
    }
  });

  // 5. Contact & LID Sync / Updates
  sock.ev.on('contacts.upsert', (contacts) => {
    handleContacts(contacts, 'upsert');
  });

  sock.ev.on('contacts.update', (contacts) => {
    handleContacts(contacts, 'update');
  });

  // Helper to process contact details for LID mapping
  function handleContacts(contacts, eventType) {
    let updated = false;
    for (const contact of contacts) {
      const id = contact.id; // Could be xxx@s.whatsapp.net or xxx@lid
      
      // Sometimes contact updates contain lid/pn pairs
      // If we see an LID and it contains information, or if we can cross-reference it
      // Let's print details to help map them
      if (id.endsWith('@lid') || id.endsWith('@s.whatsapp.net')) {
        // Look for any alternative identifiers or phone numbers in the contact object
        // Depending on Baileys version, contact properties might contain 'phone', 'lid', 'pn'
        const name = contact.name || contact.verifiedName || contact.notify;
        
        if (contact.lid && contact.id) {
          // If the contact contains both lid and normal JID
          const lid = contact.lid;
          const pn = contact.id;
          if (lidMappings[lid] !== pn) {
            lidMappings[lid] = pn;
            updated = true;
            console.log(`[${sessionId}] Contact Mapping Discovered: ${lid} -> ${pn} (${name || 'Unknown'})`);
          }
        }
        
        // Also log contact structures for manual inspect
        const contactLogFile = path.join(logDir, 'contacts_raw.log');
        fs.appendFileSync(contactLogFile, JSON.stringify({ eventType, timestamp: new Date().toISOString(), contact }, null, 2) + '\n', 'utf-8');
      }
    }
    
    // Check if the signalRepository has maps we can dump
    // In Baileys, we can query internal mapping databases if available
    try {
      if (sock.signalRepository?.lidMapping) {
        // Query some maps if possible and update mapping file
        // Since we want this to be robust, let's log the existence of this repository
      }
    } catch (e) {
      // ignore
    }

    if (updated) {
      saveLidMappings();
    }
  }

  // Also dump signalRepository mapping periodically to mappings file
  setInterval(() => {
    try {
      if (sock.signalRepository?.lidMapping?.store) {
        const internalStore = sock.signalRepository.lidMapping.store;
        // internalStore is typically a Map or similar object
        let updated = false;
        for (const [key, val] of Object.entries(internalStore)) {
          if (lidMappings[key] !== val) {
            lidMappings[key] = val;
            updated = true;
          }
        }
        if (updated) {
          saveLidMappings();
          console.log(`[${sessionId}] Updated LID mappings from Signal Repository`);
        }
      }
    } catch (e) {
      // ignore
    }
  }, 10000);
}

// Start connection
connectToWhatsApp().catch(err => {
  console.error('Fatal error starting WhatsApp connection:', err);
});

// 6. Built-in HTTP Server for Port Binding (Required for Render Free Web Service)
const PORT = process.env.PORT || 3000;
const server = http.createServer((req, res) => {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');

  if (req.url === '/' || req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('WhatsApp Sync POC is active and running.');
  } else if (req.url === '/code') {
    // Read the pairing code file
    const pairingCodePath = path.join(logDir, 'pairing_code.txt');
    if (fs.existsSync(pairingCodePath)) {
      const code = fs.readFileSync(pairingCodePath, 'utf-8');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(code);
    } else {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('Pairing code not generated yet, or already paired.');
    }
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  }
});

server.listen(PORT, () => {
  console.log(`HTTP Server listening on port ${PORT}`);
});
