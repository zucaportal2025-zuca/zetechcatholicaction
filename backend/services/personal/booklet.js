const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const JWT_SECRET = process.env.JWT_SECRET || 'zuca_super_secret_key';
const PORT = process.env.PORT || 5000;


const safeFilePart = (value) =>
  String(value || "")
    .replace(/[\\/?%*:|"<>]/g, "-")
    .replace(/[\r\n]+/g, " ")
    .trim() || "Mass";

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

async function generateMassBooklet(query) {
  const mass = await findMassByQuery(query);
  if (!mass) throw new Error(`No mass program found matching "${query}".`);

  if (!mass.bookletPdfUrl) {
    throw new Error(
      `Booklet for "${query}" has not been generated yet. Ask an admin to open the program and save it.`
    );
  }

  const response = await fetch(mass.bookletPdfUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch booklet PDF: ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());

  const formattedDate = new Date(mass.date).toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const venueName = safeFilePart(mass.venue || "Mass");
  const datePart = safeFilePart(formattedDate);

  return {
    buffer,
    fileName: `${venueName} PROG BOOKLET ${datePart}.A4.pdf`,
    program: mass,
  };
}

module.exports = { generateMassBooklet };