const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const puppeteer = require('puppeteer');
const path = require('path');
const os = require('os');
const prisma = new PrismaClient();

const JWT_SECRET = process.env.JWT_SECRET || 'zuca_super_secret_key';
const PORT = process.env.PORT || 5000;
const BACKEND =
  process.env.BACKEND_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  `http://localhost:${PORT}`;

const DOMAIN_CLEAN = (process.env.DOMAIN || 'www.zetechcatholicaction.com').replace(/^https?:\/\//, '');
const PROTOCOL = process.env.NODE_ENV === 'production' ? 'https' : 'http';
const FRONTEND = `${PROTOCOL}://${DOMAIN_CLEAN}`;

const fmtDate = (dt) =>
  dt
    ? new Date(dt).toLocaleDateString('en-US', {
        timeZone: 'Africa/Nairobi',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      })
    : '';

function internalToken() {
  return jwt.sign(
    { userId: 'bot-internal', role: 'admin', specialRole: 'admin' },
    JWT_SECRET,
    { expiresIn: '2m' }
  );
}

function levenshtein(a, b) {
  a = a.toLowerCase();
  b = b.toLowerCase();
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const matrix = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      matrix[i][j] =
        b.charAt(i - 1) === a.charAt(j - 1)
          ? matrix[i - 1][j - 1]
          : Math.min(
              matrix[i - 1][j - 1] + 1,
              matrix[i][j - 1] + 1,
              matrix[i - 1][j] + 1
            );
    }
  }
  return matrix[b.length][a.length];
}

async function findMassByQuery(query) {
  const q = String(query || '').trim();
  if (!q) return null;

  const all = await prisma.massProgram.findMany({
    include: { jumuia: { select: { name: true } } },
    orderBy: { date: 'desc' },
    take: 100
  });

  const ql = q.toLowerCase();
  const words = ql.split(/\s+/).filter((w) => w.length > 2);

  let exact = all.find(
    (m) =>
      (m.venue || '').toLowerCase().includes(ql) ||
      (m.jumuia?.name || '').toLowerCase().includes(ql) ||
      fmtDate(m.date).toLowerCase().includes(ql)
  );
  if (exact) return exact;

  const asDate = new Date(q);
  if (!isNaN(asDate.getTime())) {
    const start = new Date(asDate); start.setHours(0, 0, 0, 0);
    const end = new Date(asDate); end.setHours(23, 59, 59, 999);
    exact = all.find((m) => m.date >= start && m.date <= end);
    if (exact) return exact;
  }

  const dateMatch = ql.match(/(\d{1,2})\s*(?:st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/);
  if (dateMatch) {
    const day = parseInt(dateMatch[1]);
    const monthMap = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    const month = monthMap[dateMatch[2]];
    exact = all.find((m) => {
      const d = new Date(m.date);
      return d.getDate() === day && d.getMonth() === month;
    });
    if (exact) return exact;
  }

  let best = null;
  let bestScore = Infinity;
  for (const m of all) {
    const venue = (m.venue || '').toLowerCase();
    const jumuia = (m.jumuia?.name || '').toLowerCase();
    const haystack = `${venue} ${jumuia}`;
    let score = 0;
    let matchedWords = 0;
    for (const w of words) {
      if (haystack.includes(w)) {
        matchedWords++;
      } else {
        const tokens = haystack.split(/\s+/);
        let wordBest = Infinity;
        for (const tok of tokens) {
          const dist = levenshtein(w, tok);
          if (dist < wordBest) wordBest = dist;
        }
        if (wordBest <= 2) matchedWords++;
        score += wordBest;
      }
    }
    if (matchedWords > 0 && score < bestScore) {
      bestScore = score;
      best = m;
    }
  }

  return best;
}

function getChromePath() {
  if (process.platform === 'win32') {
    return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  }
  return undefined;
}

/* =========================================================
   SHARED BROWSER — launched once, reused for every booklet.
   Saves ~300MB per request (only a page is opened/closed).
========================================================= */
let sharedBrowser = null;
let browserLaunching = null;

async function getSharedBrowser() {
  // If we have a browser, probe it by opening & closing a page.
  // If the probe fails, the browser is dead — relaunch.
  if (sharedBrowser) {
    try {
      const probe = await sharedBrowser.newPage();
      await probe.close();
      return sharedBrowser;
    } catch (err) {
      console.log('[booklet] Shared browser dead, relaunching:', err.message);
      sharedBrowser = null;
    }
  }

  if (browserLaunching) return browserLaunching;

  browserLaunching = puppeteer
    .launch({
      executablePath: getChromePath(),
      headless: 'new',
      userDataDir: path.join(os.tmpdir(), 'zuca-puppeteer-profile'),
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-extensions',
        '--disable-accelerated-2d-canvas',
        '--disable-background-networking',
        '--disable-background-timer-throttling',
        '--disable-features=Translate,BackForwardCache,AcceptCHFrame,MediaRouter,OptimizationHints',
        '--no-zygote',
        '--single-process',
        '--memory-pressure-off',
        '--js-flags=--max-old-space-size=96',
      ],
    })
    .then((b) => {
      sharedBrowser = b;
      browserLaunching = null;

      b.on('disconnected', () => {
        console.log('[booklet] Browser disconnected');
        sharedBrowser = null;
      });

      return b;
    })
    .catch((err) => {
      browserLaunching = null;
      throw err;
    });

  return browserLaunching;
}

async function generateMassBooklet(query) {
  const mass = await findMassByQuery(query);
  if (!mass) throw new Error(`No mass program found matching "${query}".`);

  const token = internalToken();
  const url = `${FRONTEND}/booklet/${mass.id}/print?token=${encodeURIComponent(token)}&paper=A4&cols=2`;

  let browser;
  try {
    browser = await getSharedBrowser();
  } catch (err) {
    // If shared browser fails to launch, fall back to a one-off browser
    console.error('[booklet] shared browser failed, falling back:', err.message);
    browser = await puppeteer.launch({
      executablePath: getChromePath(),
      headless: 'new',
      userDataDir: path.join(os.tmpdir(), `zuca-puppeteer-fallback-${Date.now()}`),
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-extensions',
        '--memory-pressure-off',
'--js-flags=--max-old-space-size=128',
      ],
    });
  }

  const page = await browser.newPage();

  try {
    page.setDefaultNavigationTimeout(30000);

    await page.goto(url, { waitUntil: 'networkidle0' });

    await page.waitForFunction(
      () => document.documentElement.getAttribute('data-booklet-ready') === 'true',
      { timeout: 20000 }
    );

    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
    });

    const dateStr = new Date(mass.date).toISOString().slice(0, 10);
    return {
      buffer: Buffer.from(pdfBuffer),
      fileName: `ZUCA-Mass-Booklet-${dateStr}.pdf`,
      program: mass,
    };
  } finally {
    await page.close().catch(() => {});
  }
}

module.exports = { generateMassBooklet };