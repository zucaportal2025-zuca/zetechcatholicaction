// backend/services/treasuryReportPDF.js
const PDFDocument = require('pdfkit');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

const ZUCA_LOGO_URL =
  'https://dcxuxitorpfujfbtyhhn.supabase.co/storage/v1/object/public/profiles/profile_c2dd6c54-4576-41b1-a85d-1af90d88254a_1777067617594.jpg';

const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const FONTS = {
  Regular: 'Montserrat-Regular.ttf',
  Medium: 'Montserrat-Medium.ttf',
  SemiBold: 'Montserrat-SemiBold.ttf',
  Bold: 'Montserrat-Bold.ttf',
  ExtraBold: 'Montserrat-ExtraBold.ttf',
  Italic: 'Montserrat-Italic.ttf',
  BoldItalic: 'Montserrat-BoldItalic.ttf',
};

const COLORS = {
  navy: '#172554',
  blue: '#1d4ed8',
  green: '#059669',
  amber: '#d97706',
  red: '#dc2626',
  text: '#1e293b',
  muted: '#64748b',
  light: '#f8fafc',
  border: '#e2e8f0',
  white: '#ffffff',
  inBg: '#f0fdf4',
  outBg: '#fef2f2',
};

const PAGE_MARGIN = 42;
const KENYA_TZ = 'Africa/Nairobi';

const fmt = (n) => Number(n || 0).toLocaleString('en-KE');
const fmtKES = (n) => `KES ${fmt(n)}`;
const fmtDate = (v) => {
  if (!v) return 'N/A';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return 'N/A';
  return d.toLocaleDateString('en-GB', { timeZone: KENYA_TZ, day: 'numeric', month: 'long', year: 'numeric' });
};
const fmtShort = (v) => {
  if (!v) return 'N/A';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return 'N/A';
  return d.toLocaleDateString('en-GB', { timeZone: KENYA_TZ, day: '2-digit', month: 'short' });
};

async function downloadImage(url, timeout = 8000) {
  if (!url) return null;
  try {
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout,
      maxContentLength: 10 * 1024 * 1024,
      maxBodyLength: 10 * 1024 * 1024,
    });
    return Buffer.from(res.data);
  } catch {
    return null;
  }
}

// Cache the ZUCA logo once per process so we don't re-download on every report.
let CACHED_LOGO = null;
let CACHED_LOGO_AT = 0;
const LOGO_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

async function getLogo() {
  if (CACHED_LOGO && Date.now() - CACHED_LOGO_AT < LOGO_TTL_MS) {
    return CACHED_LOGO;
  }
  const buf = await downloadImage(ZUCA_LOGO_URL, 8000);
  if (buf) {
    CACHED_LOGO = buf;
    CACHED_LOGO_AT = Date.now();
    console.log('[treasuryPDF] logo cached:', buf.length, 'bytes');
  } else {
    console.log('[treasuryPDF] logo download FAILED — will retry next report');
  }
  return buf;
}

/* ------------------------------------------------------------------ */
/* Narrative builder — mirrors the frontend buildNarrative()          */
/* ------------------------------------------------------------------ */
function buildNarrative(report) {
  const { balances, projects, generalIn, generalOut, semester } = report;

  // Flatten all entries into a single transaction list
  const transactions = [];
  for (const g of generalIn || []) {
    for (const e of g.entries || []) transactions.push({ ...e, type: 'IN', project: null });
  }
  for (const g of generalOut || []) {
    for (const e of g.entries || []) transactions.push({ ...e, type: 'OUT', project: null });
  }
  for (const p of projects || []) {
    for (const e of p.contributionsIn || []) {
      transactions.push({ ...e, type: 'IN', project: { id: p.projectId, name: p.projectName } });
    }
    for (const e of p.expensesOut || []) {
      transactions.push({ ...e, type: 'OUT', project: { id: p.projectId, name: p.projectName } });
    }
  }
  transactions.sort((a, b) => new Date(a.date) - new Date(b.date));

  const totalIn = balances.totalIn || 0;
  const totalOut = balances.totalOut || 0;
  const netChange = balances.netChange ?? (totalIn - totalOut);
  const openingBalance = balances.opening || 0;
  const closingBalance = balances.closing ?? (openingBalance + netChange);

  // Group by project → category
  const projectMap = {};
  for (const t of transactions) {
    const key = t.project?.id || '__general__';
    const name = t.project?.name || 'General (unassigned)';
    if (!projectMap[key]) {
      projectMap[key] = { name, totalIn: 0, totalOut: 0, inCats: {}, outCats: {}, entries: [] };
    }
    const p = projectMap[key];
    if (t.type === 'IN') p.totalIn += Number(t.amount);
    else p.totalOut += Number(t.amount);
    const catMap = t.type === 'IN' ? p.inCats : p.outCats;
    if (!catMap[t.category]) catMap[t.category] = { category: t.category, total: 0, entries: [] };
    catMap[t.category].total += Number(t.amount);
    catMap[t.category].entries.push(t);
    p.entries.push(t);
  }

  const projectList = Object.values(projectMap).map((p) => {
    const inCats = Object.values(p.inCats).sort((a, b) => b.total - a.total)
      .map((g) => ({ ...g, entries: [...g.entries].sort((x, y) => Number(y.amount) - Number(x.amount)) }));
    const outCats = Object.values(p.outCats).sort((a, b) => b.total - a.total)
      .map((g) => ({ ...g, entries: [...g.entries].sort((x, y) => Number(y.amount) - Number(x.amount)) }));
    const net = p.totalIn - p.totalOut;
    const verdictLine = net > 0
      ? `This project ended the semester with a surplus of ${fmtKES(net)}.`
      : net < 0
        ? `This project ended the semester with a deficit of ${fmtKES(Math.abs(net))}.`
        : `This project broke even. Every shilling received was spent.`;
    const inLines = inCats.map((g) => `${g.category} (${fmtKES(g.total)})`);
    const outLines = outCats.map((g) => `${g.category} (${fmtKES(g.total)})`);
    const summary =
      `This project received ${fmtKES(p.totalIn)} from ${inLines.length || 0} source${inLines.length === 1 ? '' : 's'}` +
      ` and spent ${fmtKES(p.totalOut)} on ${outLines.length || 0} categor${outLines.length === 1 ? 'y' : 'ies'}. ` +
      verdictLine;
    return { ...p, inCats, outCats, net, verdictLine, summary, entryCount: p.entries.length };
  }).sort((a, b) => (b.totalIn + b.totalOut) - (a.totalIn + a.totalOut));

  // Month by month
  const byMonth = {};
  for (const t of transactions) {
    const d = new Date(t.date);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!byMonth[key]) byMonth[key] = { in: 0, out: 0, label: d.toLocaleDateString('en-GB', { timeZone: KENYA_TZ, month: 'long', year: 'numeric' }) };
    if (t.type === 'IN') byMonth[key].in += Number(t.amount);
    else byMonth[key].out += Number(t.amount);
  }
  const months = Object.entries(byMonth).sort((a, b) => a[0].localeCompare(b[0]));

  // Category totals (all projects combined)
  const incomeByCategory = {};
  const expenseByCategory = {};
  for (const t of transactions) {
    if (t.type === 'IN') incomeByCategory[t.category] = (incomeByCategory[t.category] || 0) + Number(t.amount);
    else expenseByCategory[t.category] = (expenseByCategory[t.category] || 0) + Number(t.amount);
  }

  const verdict =
    netChange > 0
      ? `The period recorded a surplus of ${fmtKES(netChange)}: income exceeded expenses and reserves grew from ${fmtKES(openingBalance)} to ${fmtKES(closingBalance)}.`
      : netChange < 0
        ? `The period recorded a deficit of ${fmtKES(Math.abs(netChange))}: expenses exceeded income and reserves were drawn down from ${fmtKES(openingBalance)} to ${fmtKES(closingBalance)}.`
        : `The period was break even: income and expenses matched, leaving the balance unchanged at ${fmtKES(closingBalance)}.`;

  return {
    period: `${fmtDate(semester.startDate)} to ${fmtDate(semester.endDate)}`,
    scopeLabel: semester.title,
    totalIn, totalOut, netChange, openingBalance, closingBalance,
    transactionCount: transactions.length,
    transactions, projectList, months,
    incomeByCategory, expenseByCategory, verdict,
  };
}

/* ------------------------------------------------------------------ */
/* PDF renderer                                                        */
/* ------------------------------------------------------------------ */
async function generateTreasuryReportPDF(report, options = {}) {
  const narrative = buildNarrative(report);
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: PAGE_MARGIN, bottom: PAGE_MARGIN, left: PAGE_MARGIN, right: PAGE_MARGIN },
    bufferPages: true,
    autoFirstPage: true,
  });

  const buffers = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (c) => buffers.push(c));
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', reject);
  });

  const fontNames = {};
  for (const [key, file] of Object.entries(FONTS)) {
    const p = path.join(FONT_DIR, file);
    if (fs.existsSync(p)) {
      const name = `M-${key}`;
      doc.registerFont(name, p);
      fontNames[key] = name;
    } else {
      fontNames[key] = key === 'Bold' || key === 'ExtraBold' ? 'Helvetica-Bold' : 'Helvetica';
    }
  }
  const F = (k) => fontNames[k] || 'Helvetica';

  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;
  const contentWidth = pageWidth - PAGE_MARGIN * 2;
  const left = PAGE_MARGIN;
  const right = pageWidth - PAGE_MARGIN;
  const bottomLimit = pageHeight - PAGE_MARGIN - 30;

  function ensureSpace(needed, y) {
    if (y + needed > bottomLimit) { doc.addPage(); return PAGE_MARGIN; }
    return y;
  }

  function sectionTitle(title, y) {
    y = ensureSpace(40, y);
    doc.font(F('Bold')).fontSize(11).fillColor(COLORS.navy)
      .text(title.toUpperCase(), left, y, { width: contentWidth, lineBreak: false });
    doc.moveTo(left, y + 18).lineTo(right, y + 18)
      .lineWidth(0.8).strokeColor(COLORS.border).stroke();
    return y + 28;
  }

  // Mix bold/normal inline text segments. Each segment = { text, bold, color }
  function richText(segments, x, y, width, { size = 8.5, lineGap = 2 } = {}) {
    let cx = x;
    let cy = y;
    const maxX = x + width;
    for (const seg of segments) {
      const text = String(seg.text ?? '');
      if (!text) continue;
      const font = seg.bold ? F('Bold') : F('Regular');
      doc.font(font).fontSize(size).fillColor(seg.color || COLORS.text);
      const words = text.split(/(\s+)/);
      for (const w of words) {
        if (!w) continue;
        const wWidth = doc.widthOfString(w);
        if (cx + wWidth > maxX && w.trim()) {
          cx = x;
          cy += size + lineGap;
        }
        doc.text(w, cx, cy, { lineBreak: false });
        cx += wWidth;
      }
    }
    return cy + size + lineGap;
  }

  /* ============ HEADER ============ */
  const logo = await getLogo();
  let headerX = left;
  if (logo) {
    try {
      doc.image(logo, left, 34, { fit: [50, 50], align: 'center', valign: 'center' });
      headerX = left + 62;
    } catch { /* ignore */ }
  }
  doc.font(F('Bold')).fontSize(13).fillColor(COLORS.navy)
    .text('ZUCA TREASURY FINANCIAL REPORT', headerX, 38, { width: contentWidth - (headerX - left), lineBreak: false });
  doc.font(F('Medium')).fontSize(9).fillColor(COLORS.blue)
    .text(String(narrative.scopeLabel || '').toUpperCase(), headerX, 58, { width: contentWidth - (headerX - left), lineBreak: false });
  doc.font(F('Regular')).fontSize(8).fillColor(COLORS.muted)
    .text(`Period: ${narrative.period}`, left, 92, { width: contentWidth, align: 'center', lineBreak: false });
  doc.font(F('Regular')).fontSize(7).fillColor(COLORS.muted)
    .text(`Generated ${fmtDate(new Date())}`, left, 106, { width: contentWidth, align: 'center', lineBreak: false });
  doc.moveTo(left, 118).lineTo(right, 118).strokeColor(COLORS.border).stroke();

  let y = 132;

  /* ============ SUMMARY CARDS ============ */
  const cards = [
    { label: 'OPENING', value: fmtKES(narrative.openingBalance), color: COLORS.navy },
    { label: 'INCOME', value: fmtKES(narrative.totalIn), color: COLORS.green },
    { label: 'EXPENSES', value: fmtKES(narrative.totalOut), color: COLORS.red },
    { label: 'NET CHANGE', value: `${narrative.netChange >= 0 ? '+' : '-'}${fmtKES(Math.abs(narrative.netChange))}`, color: narrative.netChange >= 0 ? COLORS.green : COLORS.red },
    { label: 'BALANCE', value: fmtKES(narrative.closingBalance), color: COLORS.navy },
  ];
  const gap = 7;
  const cw = (contentWidth - gap * 4) / 5;
  cards.forEach((c, i) => {
    const x = left + i * (cw + gap);
    doc.roundedRect(x, y, cw, 58, 5).fill(COLORS.light);
    doc.font(F('Bold')).fontSize(11).fillColor(c.color)
      .text(c.value, x + 2, y + 12, { width: cw - 4, align: 'center', lineBreak: false });
    doc.font(F('Medium')).fontSize(6.2).fillColor(COLORS.muted)
      .text(c.label, x + 2, y + 40, { width: cw - 4, align: 'center', lineBreak: false });
  });
  y += 74;

  /* ============ EXECUTIVE SUMMARY ============ */
  const execText =
    `This financial report covers ${narrative.period} for the ${narrative.scopeLabel}. ` +
    `The treasury recorded ${narrative.transactionCount} ${narrative.transactionCount === 1 ? 'transaction' : 'transactions'} during this period, ` +
    `bringing ${fmtKES(narrative.totalIn)} in income and ${fmtKES(narrative.totalOut)} in expenses, ` +
    `producing a net ${narrative.netChange >= 0 ? 'surplus' : 'deficit'} of ${fmtKES(Math.abs(narrative.netChange))}. ` +
    `The semester opened at ${fmtKES(narrative.openingBalance)} and closed at ${fmtKES(narrative.closingBalance)}. ` +
    narrative.verdict;
  const execH = doc.font(F('Regular')).fontSize(8.5).heightOfString(execText, { width: contentWidth - 24, lineGap: 2 }) + 42;
  y = ensureSpace(execH + 6, y);
  doc.roundedRect(left, y, contentWidth, execH, 6).fill(COLORS.light);
  doc.font(F('SemiBold')).fontSize(9).fillColor(COLORS.navy)
    .text('EXECUTIVE SUMMARY', left + 12, y + 10, { lineBreak: false });
  doc.font(F('Regular')).fontSize(8.5).fillColor(COLORS.text)
    .text(execText, left + 12, y + 26, { width: contentWidth - 24, lineGap: 2 });
  y += execH + 12;

  /* ============ WHERE THE MONEY CAME FROM ============ */
  const projectsWithIn = narrative.projectList.filter((p) => p.totalIn > 0);
  if (projectsWithIn.length) {
    y = sectionTitle('Where the money came from', y);
    const intro = `The treasury received ${fmtKES(narrative.totalIn)} across ${projectsWithIn.length} ${projectsWithIn.length === 1 ? 'project account' : 'project accounts'}. ` +
      projectsWithIn.map((p) => {
        const share = narrative.totalIn > 0 ? ((p.totalIn / narrative.totalIn) * 100).toFixed(1) : '0.0';
        return `${p.name} brought in ${fmtKES(p.totalIn)} (${share}% of total income) across ${p.inCats.length} ${p.inCats.length === 1 ? 'channel' : 'channels'}`;
      }).join('; ') + '.';
    y = ensureSpace(40, y);
    doc.font(F('Regular')).fontSize(8).fillColor(COLORS.text)
      .text(intro, left, y, { width: contentWidth, lineGap: 2 });
    y = doc.y + 8;

    for (const p of projectsWithIn) {
      y = ensureSpace(50, y);
      const share = narrative.totalIn > 0 ? ((p.totalIn / narrative.totalIn) * 100).toFixed(1) : '0.0';
      doc.font(F('Bold')).fontSize(9.5).fillColor(COLORS.green)
        .text(`${p.name}, ${fmtKES(p.totalIn)}`, left, y, { width: contentWidth, lineBreak: false });
      doc.font(F('Regular')).fontSize(7.5).fillColor(COLORS.muted)
        .text(`${share}% of total income · ${p.entryCount} ${p.entryCount === 1 ? 'entry' : 'entries'}`, left, y + 13, { width: contentWidth, lineBreak: false });
      y += 26;

      for (const g of p.inCats) {
        y = ensureSpace(30, y);
        doc.font(F('SemiBold')).fontSize(8.5).fillColor(COLORS.green)
          .text(`${g.category}, ${fmtKES(g.total)} (${g.entries.length} ${g.entries.length === 1 ? 'entry' : 'entries'})`, left + 10, y, { width: contentWidth - 10, lineBreak: false });
        y += 13;
        for (const e of g.entries) {
          y = ensureSpace(12, y);
          doc.font(F('Regular')).fontSize(7.5).fillColor(COLORS.text)
            .text(`• ${e.description || 'untitled'}, ${fmtKES(e.amount)}${e.reference ? ` · ref ${e.reference}` : ''}`, left + 20, y, { width: contentWidth - 20, lineBreak: false, ellipsis: true });
          y += 11;
        }
        y += 4;
      }

      y = ensureSpace(14, y);
      doc.font(F('Italic')).fontSize(7.5).fillColor(COLORS.muted)
        .text(p.verdictLine, left + 10, y, { width: contentWidth - 10, lineBreak: false });
      y += 16;
    }
  }

  /* ============ WHERE THE MONEY WENT ============ */
  const projectsWithOut = narrative.projectList.filter((p) => p.totalOut > 0);
  if (projectsWithOut.length) {
    y = sectionTitle('Where the money went', y);
    const intro = `The treasury spent ${fmtKES(narrative.totalOut)} across ${projectsWithOut.length} ${projectsWithOut.length === 1 ? 'project account' : 'project accounts'}. ` +
      projectsWithOut.map((p) => {
        const share = narrative.totalOut > 0 ? ((p.totalOut / narrative.totalOut) * 100).toFixed(1) : '0.0';
        return `${p.name} accounted for ${fmtKES(p.totalOut)} (${share}% of total expenditure) across ${p.outCats.length} ${p.outCats.length === 1 ? 'category' : 'categories'}`;
      }).join('; ') + '.';
    y = ensureSpace(40, y);
    doc.font(F('Regular')).fontSize(8).fillColor(COLORS.text)
      .text(intro, left, y, { width: contentWidth, lineGap: 2 });
    y = doc.y + 8;

    for (const p of projectsWithOut) {
      y = ensureSpace(50, y);
      const share = narrative.totalOut > 0 ? ((p.totalOut / narrative.totalOut) * 100).toFixed(1) : '0.0';
      doc.font(F('Bold')).fontSize(9.5).fillColor(COLORS.red)
        .text(`${p.name}, ${fmtKES(p.totalOut)}`, left, y, { width: contentWidth, lineBreak: false });
      doc.font(F('Regular')).fontSize(7.5).fillColor(COLORS.muted)
        .text(`${share}% of total expenditure · ${p.entryCount} ${p.entryCount === 1 ? 'entry' : 'entries'}`, left, y + 13, { width: contentWidth, lineBreak: false });
      y += 26;

      for (const g of p.outCats) {
        y = ensureSpace(30, y);
        doc.font(F('SemiBold')).fontSize(8.5).fillColor(COLORS.red)
          .text(`${g.category}, ${fmtKES(g.total)} (${g.entries.length} ${g.entries.length === 1 ? 'item' : 'items'})`, left + 10, y, { width: contentWidth - 10, lineBreak: false });
        y += 13;
        for (const e of g.entries) {
          y = ensureSpace(12, y);
          doc.font(F('Regular')).fontSize(7.5).fillColor(COLORS.text)
            .text(`• ${e.description || 'untitled'}, ${fmtKES(e.amount)}${e.reference ? ` · ref ${e.reference}` : ''}`, left + 20, y, { width: contentWidth - 20, lineBreak: false, ellipsis: true });
          y += 11;
        }
        y += 4;
      }

      y = ensureSpace(14, y);
      doc.font(F('Italic')).fontSize(7.5).fillColor(COLORS.muted)
        .text(p.verdictLine, left + 10, y, { width: contentWidth - 10, lineBreak: false });
      y += 16;
    }
  }

  /* ============ MONTH BY MONTH ============ */
  if (narrative.months.length) {
    y = sectionTitle('Month by month flow', y);
    for (const [, m] of narrative.months) {
      y = ensureSpace(14, y);
      const net = m.in - m.out;
      doc.font(F('Regular')).fontSize(8).fillColor(COLORS.text)
        .text(`${m.label}: received ${fmtKES(m.in)}, spent ${fmtKES(m.out)}, net ${net >= 0 ? '+' : '-'}${fmtKES(Math.abs(net))}`, left, y, { width: contentWidth, lineBreak: false });
      y += 13;
    }
    y += 8;
  }

  /* ============ CATEGORY TOTALS ============ */
  const inCats = Object.entries(narrative.incomeByCategory).sort((a, b) => b[1] - a[1]);
  const outCats = Object.entries(narrative.expenseByCategory).sort((a, b) => b[1] - a[1]);
  if (inCats.length || outCats.length) {
    y = sectionTitle('Category totals, all projects combined', y);
    y = ensureSpace(36, y);
    doc.font(F('Regular')).fontSize(7.5).fillColor(COLORS.muted)
      .text('A quick overview of every category across the whole period. Some categories combine money from more than one project. See "Where the money came from" and "Where the money went" above for the project level split.', left, y, { width: contentWidth, lineGap: 2 });
    y = doc.y + 6;

    if (inCats.length) {
      y = ensureSpace(20, y);
      doc.font(F('SemiBold')).fontSize(8.5).fillColor(COLORS.green).text('INCOME', left, y, { lineBreak: false });
      y += 14;
      for (const [c, v] of inCats) {
        y = ensureSpace(13, y);
        const pct = narrative.totalIn > 0 ? ` · ${((v / narrative.totalIn) * 100).toFixed(1)}%` : '';
        doc.font(F('Regular')).fontSize(8).fillColor(COLORS.text).text(`${c}`, left, y, { width: contentWidth * 0.6, lineBreak: false });
        doc.font(F('SemiBold')).fontSize(8).fillColor(COLORS.text).text(`${fmtKES(v)}${pct}`, left + contentWidth * 0.6, y, { width: contentWidth * 0.4, align: 'right', lineBreak: false });
        y += 13;
      }
      y = ensureSpace(14, y);
      doc.font(F('Bold')).fontSize(8).fillColor(COLORS.text).text('Total', left, y, { lineBreak: false });
      doc.text(fmtKES(narrative.totalIn), left + contentWidth * 0.6, y, { width: contentWidth * 0.4, align: 'right', lineBreak: false });
      y += 14;
      y += 6;
    }
    if (outCats.length) {
      y = ensureSpace(20, y);
      doc.font(F('SemiBold')).fontSize(8.5).fillColor(COLORS.red).text('EXPENSES', left, y, { lineBreak: false });
      y += 14;
      for (const [c, v] of outCats) {
        y = ensureSpace(13, y);
        const pct = narrative.totalOut > 0 ? ` · ${((v / narrative.totalOut) * 100).toFixed(1)}%` : '';
        doc.font(F('Regular')).fontSize(8).fillColor(COLORS.text).text(`${c}`, left, y, { width: contentWidth * 0.6, lineBreak: false });
        doc.font(F('SemiBold')).fontSize(8).fillColor(COLORS.text).text(`${fmtKES(v)}${pct}`, left + contentWidth * 0.6, y, { width: contentWidth * 0.4, align: 'right', lineBreak: false });
        y += 13;
      }
      y = ensureSpace(14, y);
      doc.font(F('Bold')).fontSize(8).fillColor(COLORS.text).text('Total', left, y, { lineBreak: false });
      doc.text(fmtKES(narrative.totalOut), left + contentWidth * 0.6, y, { width: contentWidth * 0.4, align: 'right', lineBreak: false });
      y += 14;
    }
  }

  /* ============ FULL LEDGER ============ */
  if (narrative.transactions.length) {
    y = sectionTitle(`Full transaction history (${narrative.transactions.length})`, y);
    y = ensureSpace(16, y);
    doc.rect(left, y, contentWidth, 14).fill(COLORS.navy);
    doc.font(F('Bold')).fontSize(6.5).fillColor(COLORS.white)
      .text('DATE', left + 4, y + 4, { width: 55, lineBreak: false });
    doc.text('DESCRIPTION', left + 64, y + 4, { width: contentWidth - 64 - 130, lineBreak: false });
    doc.text('CATEGORY', right - 130, y + 4, { width: 70, lineBreak: false });
    doc.text('AMOUNT', right - 60, y + 4, { width: 56, align: 'right', lineBreak: false });
    y += 15;

    for (const t of narrative.transactions) {
      y = ensureSpace(16, y);
      const isIn = t.type === 'IN';
      doc.rect(left, y, contentWidth, 15).fill(isIn ? COLORS.inBg : COLORS.outBg);
      doc.font(F('Regular')).fontSize(7).fillColor(COLORS.muted)
        .text(fmtShort(t.date), left + 4, y + 4, { width: 55, lineBreak: false });
      const projTag = t.project?.name ? ` · ${t.project.name}` : '';
      doc.font(F('Regular')).fontSize(7).fillColor(COLORS.text)
        .text(`${t.description || 'untitled'}${t.reference ? ` · ref ${t.reference}` : ''}${projTag}`, left + 64, y + 4, { width: contentWidth - 64 - 130, lineBreak: false, ellipsis: true });
      doc.font(F('Regular')).fontSize(6.5).fillColor(COLORS.muted)
        .text(t.category || '', right - 130, y + 4, { width: 70, lineBreak: false, ellipsis: true });
      doc.font(F('SemiBold')).fontSize(7.5).fillColor(isIn ? COLORS.green : COLORS.red)
        .text(`${isIn ? '+' : '-'} ${fmt(t.amount)}`, right - 60, y + 4, { width: 56, align: 'right', lineBreak: false });
      y += 16;
    }
  }

  /* ============ FOOTER ============ */
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    const originalBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const footerY = pageHeight - PAGE_MARGIN - 2;
    doc.moveTo(left, footerY - 6).lineTo(right, footerY - 6).lineWidth(0.6).strokeColor(COLORS.border).stroke();
    doc.font(F('Regular')).fontSize(7).fillColor(COLORS.muted)
      .text('ZUCA Portal | Zetech University Catholic Action · All amounts are in Kenyan Shillings (KES).', left, footerY, { width: 400, lineBreak: false });
    doc.text(`Page ${i + 1} of ${range.count}`, right - 100, footerY, { width: 100, align: 'right', lineBreak: false });
    doc.page.margins.bottom = originalBottom;
  }

  doc.end();
  return done;
}

module.exports = { generateTreasuryReportPDF, buildNarrative };