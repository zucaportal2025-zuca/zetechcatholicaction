const PDFDocument = require('pdfkit');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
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

const MM = 2.83465;
const PAGE_W = 210 * MM;
const PAGE_H = 297 * MM;
const PAD_V = 14 * MM;
const PAD_H = 12 * MM;
const COL_GAP = 7 * MM;

const COLORS = {
  ink: '#1a1a1a',
  sectionRed: '#c0392b',
  songTitle: '#2c3e50',
  lyrics: '#333333',
  chorusBrown: '#8b4513',
  chorusBg: '#fdf6e3',
  verseBlue: '#2980b9',
  pageNum: '#999999',
  headerBg: '#0a0a0a',
  tableAlt: '#f8fafc',
  tableBorder: '#e6eef9'
};

const SECTION_ORDER = [
  { key: 'entrance', label: 'ENTRANCE HYMN' },
  { key: 'mass', label: 'MASS HYMN' },
  { key: 'bible', label: 'BIBLE READING' },
  { key: 'offertory', label: 'OFFERTORY HYMN' },
  { key: 'procession', label: 'PROCESSION HYMN' },
  { key: 'mtakatifu', label: 'MTAKATIFU HYMN' },
  { key: 'signOfPeace', label: 'SIGN OF PEACE' },
  { key: 'communion', label: 'COMMUNION HYMN' },
  { key: 'thanksgiving', label: 'THANKSGIVING HYMN' },
  { key: 'exit', label: 'EXIT HYMN' }
];

const THEME_GRADIENTS = {
  emerald: ['#059669', '#0d9488', '#7c3aed'],
  sunset: ['#f97316', '#ef4444', '#be185d'],
  ocean: ['#0ea5e9', '#3b82f6', '#6366f1'],
  midnight: ['#0f172a', '#1e293b', '#334155'],
  royal: ['#7c3aed', '#a855f7', '#ec4899'],
  navy: ['#0c4a6e', '#075985', '#1e3a8a'],
  violet: ['#8b5cf6', '#a855f7', '#d946ef'],
  aurora: ['#06b6d4', '#8b5cf6', '#f43f5e'],
  ink: ['#1f2937', '#0f172a', '#000000'],
  forest: ['#15803d', '#166534', '#365314'],
  rose: ['#f43f5e', '#ec4899', '#d946ef'],
  amber: ['#f59e0b', '#f97316', '#ef4444']
};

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

async function fetchBookletData(massId) {
  const url = `${BACKEND}/api/mass-programs/${massId}/booklet-data`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${internalToken()}` }
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`booklet-data ${res.status}: ${text.slice(0, 160)}`);
  }
  return res.json();
}

function sanitizeLyrics(text) {
  if (!text) return '';
  let s = String(text);
  if (s === '[Lyrics not available yet]' || s === '[Pending - Add lyrics]') return '';
  s = s.replace(/<[^>]*>/g, '');
  s = s.replace(/\\n/g, '\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

function drawGradient(doc, theme) {
  const colors = THEME_GRADIENTS[theme] || THEME_GRADIENTS.navy;
  const steps = 60;
  const stripeH = PAGE_H / steps;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    let c;
    if (t < 0.5) {
      const k = t * 2;
      c = blendColor(colors[0], colors[1], k);
    } else {
      const k = (t - 0.5) * 2;
      c = blendColor(colors[1], colors[2], k);
    }
    doc.rect(0, i * stripeH, PAGE_W, stripeH).fill(c);
  }
}

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16)
  ];
}

function rgbToHex(rgb) {
  return '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

function blendColor(a, b, t) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  return rgbToHex([
    ca[0] + (cb[0] - ca[0]) * t,
    ca[1] + (cb[1] - ca[1]) * t,
    ca[2] + (cb[2] - ca[2]) * t
  ]);
}

function drawCoverPage(doc, program, theme) {
  doc.addPage();
  drawGradient(doc, theme);

  const boxW = PAGE_W * 0.7;
  const boxH = 150 * MM;
  const boxX = (PAGE_W - boxW) / 2;
  const boxY = PAGE_H - boxH - 30 * MM;

  const boxColor = program.coverTextColor || '#FFD700';
  doc.save();
  doc.rect(boxX, boxY, boxW, boxH).fill(boxColor);
  doc.restore();

  doc.save();
  doc.rect(boxX + 3, boxY + 3, boxW - 6, boxH - 6).lineWidth(1).strokeColor('#ffffff').stroke();
  doc.restore();

  const innerX = boxX + 12 * MM;
  const innerW = boxW - 24 * MM;
  let y = boxY + 18 * MM;

  const org = program.org || program.parish || 'ZETECH CATHOLIC ACTION';
  doc.fontSize(20).font('Helvetica-Bold').fillColor('#ffffff')
    .text(org.toUpperCase(), innerX, y, { width: innerW, align: 'center' });
  y += 30;

  doc.moveTo(innerX + innerW * 0.25, y).lineTo(innerX + innerW * 0.75, y)
    .lineWidth(1).strokeColor('#ffffff').stroke();
  y += 12;

  if (program.season) {
    doc.fontSize(13).font('Times-Italic').fillColor('#ffffff')
      .text(program.season, innerX, y, { width: innerW, align: 'center' });
    y += 22;
  }

  doc.fontSize(20).font('Helvetica-Bold').fillColor('#ffffff')
    .text(program.formattedDate || fmtDate(program.date), innerX, y, { width: innerW, align: 'center' });
  y += 32;

  doc.fontSize(15).font('Helvetica-Bold').fillColor('#ffffff')
    .text((program.venue || '').toUpperCase(), innerX, y, { width: innerW, align: 'center', underline: true });
}

function drawTOCPage(doc, program, sections) {
  doc.addPage();

  const centerX = PAGE_W / 2;
  let y = PAD_V + 15 * MM;

  doc.fontSize(9).font('Helvetica-Bold').fillColor('#64748b')
    .text('ZETECH CATHOLIC ACTION', 0, y, { width: PAGE_W, align: 'center' });
  y += 14;

  doc.moveTo(centerX - 35, y).lineTo(centerX + 35, y).lineWidth(1).strokeColor('#cbd5e1').stroke();
  y += 14;

  doc.fontSize(10).font('Times-Italic').fillColor('#64748b')
    .text(program.formattedDate || fmtDate(program.date), 0, y, { width: PAGE_W, align: 'center' });
  y += 22;

  doc.fontSize(22).font('Helvetica-Bold').fillColor('#1a1a1a')
    .text('PROGRAM', 0, y, { width: PAGE_W, align: 'center', characterSpacing: 3 });
  y += 40;

  const tableX = PAD_H;
  const tableW = PAGE_W - PAD_H * 2;
  const colTimeW = tableW * 0.32;
  const colPageW = tableW * 0.12;
  const colSongW = tableW - colTimeW - colPageW;

  doc.rect(tableX, y, tableW, 28).fill(COLORS.headerBg);
  doc.fontSize(9).font('Helvetica-Bold').fillColor('#ffffff');
  doc.text('TIME', tableX + 10, y + 10, { width: colTimeW - 20 });
  doc.text('SONG', tableX + colTimeW + 10, y + 10, { width: colSongW - 20 });
  doc.text('PAGE', tableX + colTimeW + colSongW, y + 10, { width: colPageW, align: 'right' });
  y += 28;

  let pageNum = 1;
  let rowIdx = 0;

  sections.forEach((section) => {
    const songs = section.songs || [];
    if (!songs.length) return;

    const songTitles = songs.map((s) => s.title || '—').join('\n');
    const songHeight = songs.length * 14 + 6;

    if (y + songHeight > PAGE_H - PAD_V) {
      doc.addPage();
      y = PAD_V;
    }

    if (rowIdx % 2 === 1) {
      doc.rect(tableX, y, tableW, songHeight).fill(COLORS.tableAlt);
    }

    doc.save();
    doc.rect(tableX, y, 3, songHeight).fill(COLORS.sectionRed);
    doc.restore();

    doc.fontSize(9).font('Helvetica-Bold').fillColor(COLORS.sectionRed)
      .text(section.label || section.key || '', tableX + 10, y + 5, { width: colTimeW - 20 });

    doc.fontSize(9).font('Times-Roman').fillColor(COLORS.songTitle);
    songs.forEach((song, i) => {
      const label = songs.length === 1 ? (song.title || '—') : `${i + 1}. ${song.title || '—'}`;
      doc.text(label, tableX + colTimeW + 10, y + 5 + i * 14, { width: colSongW - 20 });
    });

    doc.fontSize(10).font('Helvetica-Bold').fillColor('#1a1a1a')
      .text(String(pageNum), tableX + colTimeW + colSongW, y + 5, { width: colPageW, align: 'right' });

    doc.moveTo(tableX, y + songHeight).lineTo(tableX + tableW, y + songHeight)
      .lineWidth(0.5).strokeColor(COLORS.tableBorder).stroke();

    y += songHeight;
    rowIdx++;
    pageNum++;
  });
}

function parseLyricLine(doc, line, x, y, width) {
  const t = line.trim();
  if (!t) {
    doc.moveDown(0.5);
    return y + 6;
  }

  const chorusMatch = t.match(/\*\*\{([^}]+)\}\*\*/) || t.match(/\{([^}]+)\}/);
  if (chorusMatch) {
    const text = chorusMatch[1].replace(/\\\*/g, '*');
    const textHeight = doc.fontSize(9).font('Times-Italic').heightOfString(text, { width: width - 15 });
    doc.save();
    doc.rect(x, y - 2, 3, textHeight + 6).fill(COLORS.chorusBrown);
    doc.rect(x + 3, y - 2, width - 3, textHeight + 6).fill(COLORS.chorusBg);
    doc.restore();
    doc.fontSize(9).font('Times-Italic').fillColor(COLORS.chorusBrown)
      .text(text, x + 10, y + 1, { width: width - 15 });
    return y + textHeight + 8;
  }

  const verseMatch = t.match(/^(\d+)\.\s+(.*)/);
  if (verseMatch) {
    doc.fontSize(9.5).font('Helvetica-Bold').fillColor(COLORS.verseBlue)
      .text(verseMatch[1] + '.', x, y, { width: 20 });
    doc.fontSize(9.5).font('Times-Roman').fillColor(COLORS.lyrics)
      .text(verseMatch[2], x + 20, y, { width: width - 20 });
    return y + doc.heightOfString(verseMatch[2], { width: width - 20 }) + 4;
  }

  const voiceMatch = t.match(/\*\*(Sop|Alto|Tenor|Bass)\*\*\s*(.*)/i);
  if (voiceMatch) {
    const voiceColors = { sop: '#e74c3c', alto: '#27ae60', tenor: '#2980b9', bass: '#8e44ad' };
    const voice = voiceMatch[1];
    const color = voiceColors[voice.toLowerCase()] || COLORS.lyrics;
    doc.fontSize(9).font('Helvetica-Bold').fillColor(color)
      .text(voice + ':', x, y, { width: 40 });
    doc.fontSize(9).font('Times-Roman').fillColor(COLORS.lyrics)
      .text(voiceMatch[2], x + 40, y, { width: width - 40 });
    return y + doc.heightOfString(voiceMatch[2], { width: width - 40 }) + 3;
  }

  const sectionTitleMatch = t.match(/^#+\s+(.*)/);
  if (sectionTitleMatch) {
    doc.fontSize(10).font('Helvetica-Bold').fillColor(COLORS.songTitle)
      .text(sectionTitleMatch[1].toUpperCase(), x, y, { width });
    return y + doc.heightOfString(sectionTitleMatch[1], { width }) + 4;
  }

  const bolded = t.replace(/\*\*([^*]+)\*\*/g, '$1');
  doc.fontSize(9).font('Times-Roman').fillColor(COLORS.lyrics)
    .text(bolded, x, y, { width });
  return y + doc.heightOfString(bolded, { width }) + 3;
}

function drawLyricsPages(doc, sections, startPageNum) {
  const colW = (PAGE_W - PAD_H * 2 - COL_GAP) / 2;
  const col1X = PAD_H;
  const col2X = PAD_H + colW + COL_GAP;

  let pageNum = startPageNum;
  let colIdx = 0;
  let y = PAD_V;

  doc.addPage();

  const getX = () => (colIdx === 0 ? col1X : col2X);

  const newColumn = () => {
    colIdx++;
    if (colIdx > 1) {
      doc.fontSize(7.5).font('Helvetica').fillColor(COLORS.pageNum)
        .text(`PAGE ${pageNum}`, 0, PAGE_H - 8 * MM, { width: PAGE_W, align: 'center', characterSpacing: 1.5 });
      doc.addPage();
      pageNum++;
      colIdx = 0;
    }
    y = PAD_V;
  };

  const ensureSpace = (needed) => {
    if (y + needed > PAGE_H - PAD_V - 10 * MM) {
      newColumn();
    }
  };

  sections.forEach((section) => {
    const songs = section.songs || [];
    if (!songs.length) return;

    ensureSpace(30);

    const x = getX();
    doc.fontSize(10).font('Helvetica-Bold').fillColor(COLORS.sectionRed)
      .text((section.label || section.key || '').toUpperCase(), x + 8, y, { width: colW - 8 });
    doc.save();
    doc.rect(x, y - 1, 3, 14).fill(COLORS.sectionRed);
    doc.restore();
    y += 20;

    songs.forEach((song) => {
      ensureSpace(30);

      const sx = getX();
      doc.fontSize(10.5).font('Helvetica-Bold').fillColor(COLORS.songTitle)
        .text(song.title || 'Untitled', sx, y, { width: colW });
      const titleH = doc.heightOfString(song.title || '', { width: colW });
      doc.moveTo(sx, y + titleH + 2).lineTo(sx + colW, y + titleH + 2)
        .lineWidth(1).strokeColor('#e0e0e0').stroke();
      y += titleH + 8;

      if (song.reference) {
        ensureSpace(12);
        doc.fontSize(7.5).font('Times-Italic').fillColor('#888888')
          .text(song.reference, sx, y, { width: colW });
        y += 10;
      }

      const lyrics = sanitizeLyrics(song.lyrics);
      if (!lyrics) {
        ensureSpace(12);
        doc.fontSize(8).font('Times-Italic').fillColor('#999999')
          .text('Lyrics not available', sx, y, { width: colW });
        y += 14;
        return;
      }

      const lines = lyrics.split('\n');
      for (const line of lines) {
        ensureSpace(14);
        const newY = parseLyricLine(doc, line, getX(), y, colW);
        y = newY;
      }
      y += 6;
    });
    y += 6;
  });

  doc.fontSize(7.5).font('Helvetica').fillColor(COLORS.pageNum)
    .text(`PAGE ${pageNum}`, 0, PAGE_H - 8 * MM, { width: PAGE_W, align: 'center', characterSpacing: 1.5 });
}

async function generateMassBooklet(query) {
  const mass = await findMassByQuery(query);
  if (!mass) throw new Error(`No mass program found matching "${query}".`);

  const data = await fetchBookletData(mass.id);
  const program = data.program || {};
  const sections = data.sections || [];

  const theme = program.theme || 'navy';

  const doc = new PDFDocument({
    size: [PAGE_W, PAGE_H],
    margin: 0,
    autoFirstPage: false
  });

  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  drawCoverPage(doc, program, theme);
  drawTOCPage(doc, program, sections);
  drawLyricsPages(doc, sections, 1);

  doc.end();
  const buffer = await done;

  const dateStr = new Date(program.date || mass.date).toISOString().slice(0, 10);
  return {
    buffer,
    fileName: `ZUCA-Mass-Booklet-${dateStr}.pdf`,
    program
  };
}

module.exports = { generateMassBooklet };