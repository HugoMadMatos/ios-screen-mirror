const express = require('express');
const { spawn, execSync, spawnSync } = require('child_process');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const IDB = process.env.IDB || `${process.env.HOME}/idb-env/bin/idb`;
const IDB_COMPANION = process.env.IDB_COMPANION || '/usr/local/bin/idb_companion';

// Resolve UDID: env var > first booted simulator
function resolveUdid() {
  if (process.env.UDID) return process.env.UDID;
  try {
    const out = execSync(`xcrun simctl list devices | grep Booted | head -1`).toString();
    const match = out.match(/\(([A-F0-9-]{36})\)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

const UDID = resolveUdid();

if (!UDID) {
  console.error('No booted simulator found. Boot a simulator and try again.');
  process.exit(1);
}

console.log(`Using simulator: ${UDID}`);

// ── Companion management ───────────────────────────────────────────────────
let companionProcess = null;

function ensureCompanion() {
  return new Promise((resolve) => {
    // Test if companion is already reachable
    const test = spawnSync(IDB, ['list-targets', '--only', 'simulator'], { timeout: 3000 });
    if (test.status === 0 && test.stdout.toString().includes(UDID)) {
      console.log('Companion already running.');
      return resolve();
    }

    console.log('Starting idb_companion...');
    companionProcess = spawn(IDB_COMPANION, ['--udid', UDID], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });

    // Wait for companion to announce its port, then connect the client
    companionProcess.stdout.on('data', async (chunk) => {
      if (chunk.toString().includes('grpc_port')) {
        console.log('Companion up. Connecting idb client...');
        spawnSync(IDB, ['connect', UDID], { timeout: 5000 });
        resolve();
      }
    });

    companionProcess.on('close', (code) => {
      console.log(`Companion exited (${code})`);
      companionProcess = null;
    });

    // Fallback resolve after 5s
    setTimeout(resolve, 5000);
  });
}

// ── Stream management ──────────────────────────────────────────────────────

const clients = new Set();
let streamProcess = null;

function startStream() {
  console.log('Starting idb video-stream...');
  streamProcess = spawn(IDB, [
    'video-stream',
    '--udid', UDID,
    '--format', 'mjpeg',
    '--fps', '30',
  ]);

  streamProcess.stdout.on('data', (chunk) => {
    for (const res of clients) {
      try {
        res.write(chunk);
      } catch {
        clients.delete(res);
      }
    }
  });

  streamProcess.stderr.on('data', (d) => {
    const msg = d.toString().trim();
    if (msg) console.error('[idb]', msg);
  });

  streamProcess.on('close', (code) => {
    console.log(`Stream process exited (${code}), restarting in 2s...`);
    streamProcess = null;
    // Re-ensure companion before restarting stream
    setTimeout(() => ensureCompanion().then(startStream), 2000);
  });
}

// ── Boot sequence ──────────────────────────────────────────────────────────
ensureCompanion().then(startStream);

// ── Middleware ─────────────────────────────────────────────────────────────

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── Routes ─────────────────────────────────────────────────────────────────

// MJPEG stream — browsers display natively via <img src="/stream">
app.get('/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  });

  clients.add(res);
  console.log(`Client connected (${clients.size} total)`);

  req.on('close', () => {
    clients.delete(res);
    console.log(`Client disconnected (${clients.size} total)`);
  });
});

// Target info
app.get('/info', (req, res) => {
  res.json({ udid: UDID, idb: IDB });
});

// UI: tap
app.post('/tap', (req, res) => {
  const { x, y } = req.body;
  if (x == null || y == null) return res.status(400).json({ error: 'x and y required' });

  const proc = spawn(IDB, ['ui', 'tap', '--udid', UDID, String(Math.round(x)), String(Math.round(y))]);
  proc.on('close', (code) => res.json({ ok: code === 0, x, y }));
});

// UI: swipe
app.post('/swipe', (req, res) => {
  const { x1, y1, x2, y2, delta } = req.body;
  const args = ['ui', 'swipe', '--udid', UDID,
    String(Math.round(x1)), String(Math.round(y1)),
    String(Math.round(x2)), String(Math.round(y2)),
  ];
  if (delta) args.push(String(delta));

  const proc = spawn(IDB, args);
  proc.on('close', (code) => res.json({ ok: code === 0 }));
});

// UI: type text
app.post('/text', (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ error: 'text required' });

  const proc = spawn(IDB, ['ui', 'text', '--udid', UDID, text]);
  proc.on('close', (code) => res.json({ ok: code === 0 }));
});

// UI: hardware button
app.post('/button', (req, res) => {
  const { name } = req.body;
  const allowed = ['APPLE_PAY', 'HOME', 'LOCK', 'SIDE_BUTTON', 'SIRI'];
  if (!allowed.includes(name)) return res.status(400).json({ error: 'invalid button', allowed });

  const proc = spawn(IDB, ['ui', 'button', '--udid', UDID, name]);
  proc.on('close', (code) => res.json({ ok: code === 0 }));
});

// UI: key
app.post('/key', (req, res) => {
  const { keycode } = req.body;
  if (keycode == null) return res.status(400).json({ error: 'keycode required' });

  const proc = spawn(IDB, ['ui', 'key', '--udid', UDID, String(keycode)]);
  proc.on('close', (code) => res.json({ ok: code === 0 }));
});

// Memory warning
app.post('/memwarn', (req, res) => {
  const proc = spawn(IDB, ['simulate-memory-warning', '--udid', UDID]);
  proc.on('close', (code) => res.json({ ok: code === 0 }));
});

// Screenshot
app.get('/screenshot', (req, res) => {
  const proc = spawn(IDB, ['screenshot', '--udid', UDID, '-']);
  res.setHeader('Content-Type', 'image/png');
  proc.stdout.pipe(res);
  proc.on('close', (code) => { if (code !== 0) res.end(); });
});

// ── Start ──────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`ios-mirror running at http://localhost:${PORT}`);
  console.log(`Stream: http://localhost:${PORT}/stream`);
});
