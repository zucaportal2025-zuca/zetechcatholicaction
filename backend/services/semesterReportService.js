// backend/services/semesterReportService.js

const { PrismaClient } = require('@prisma/client');
const PDFDocument = require('pdfkit');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const {
  sendSemesterReportEmail: sendSemesterReportEmailViaMailer
} = require('./mailer');

const prisma = new PrismaClient();

// ==================== BRANDING ====================

const ZUCA_LOGO_URL =
  'https://dcxuxitorpfujfbtyhhn.supabase.co/storage/v1/object/public/profiles/profile_c2dd6c54-4576-41b1-a85d-1af90d88254a_1777067617594.jpg';

const CERTIFICATE_BG_URL =
  'https://dcxuxitorpfujfbtyhhn.supabase.co/storage/v1/object/public/certificates/ZCERT.jpeg';

// Set these in the backend environment. Do not invent or type a signature here.
const CHAIRPERSON_NAME = process.env.ZUCA_CHAIRPERSON_NAME || '';
const CHAIRPERSON_SIGNATURE_URL =
  process.env.ZUCA_CHAIRPERSON_SIGNATURE_URL || '';

// Certificate typography: Liberation Sans is metrically compatible with Arial.
// Place the supplied TTF files in backend/assets/fonts. PDFKit embeds them in
// the PDF, so recipients do not need the fonts installed on their devices.
const CERTIFICATE_FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const CERTIFICATE_REGULAR_FONT_PATH = path.join(
  CERTIFICATE_FONT_DIR,
  'LiberationSans-Regular.ttf'
);
const CERTIFICATE_BOLD_FONT_PATH = path.join(
  CERTIFICATE_FONT_DIR,
  'LiberationSans-Bold.ttf'
);

const MONTSERRAT_FONTS = {
  Thin: 'Montserrat-Thin.ttf',
  ExtraLight: 'Montserrat-ExtraLight.ttf',
  Light: 'Montserrat-Light.ttf',
  Regular: 'Montserrat-Regular.ttf',
  Medium: 'Montserrat-Medium.ttf',
  SemiBold: 'Montserrat-SemiBold.ttf',
  Bold: 'Montserrat-Bold.ttf',
  ExtraBold: 'Montserrat-ExtraBold.ttf',
  Black: 'Montserrat-Black.ttf',

  ThinItalic: 'Montserrat-ThinItalic.ttf',
  ExtraLightItalic: 'Montserrat-ExtraLightItalic.ttf',
  LightItalic: 'Montserrat-LightItalic.ttf',
  Italic: 'Montserrat-Italic.ttf',
  MediumItalic: 'Montserrat-MediumItalic.ttf',
  SemiBoldItalic: 'Montserrat-SemiBoldItalic.ttf',
  BoldItalic: 'Montserrat-BoldItalic.ttf',
  ExtraBoldItalic: 'Montserrat-ExtraBoldItalic.ttf',
  BlackItalic: 'Montserrat-BlackItalic.ttf'
};

const COLORS = {
  navy: '#172554',
  blue: '#1d4ed8',
  purple: '#6d28d9',
  lightPurple: '#ede9fe',
  green: '#059669',
  amber: '#d97706',
  red: '#dc2626',
  text: '#1e293b',
  muted: '#64748b',
  light: '#f8fafc',
  border: '#e2e8f0',
  white: '#ffffff'
};

const PAGE_MARGIN = 42;
const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;

// The supplied ZCERT.jpeg is 1055 x 1491. These helpers map its pixel
// coordinates to the A4 PDF page without changing or cropping the artwork.
const CERT_IMAGE_WIDTH = 1055;
const CERT_IMAGE_HEIGHT = 1491;
const certX = (px, pageWidth) => (px / CERT_IMAGE_WIDTH) * pageWidth;
const certY = (px, pageHeight) => (px / CERT_IMAGE_HEIGHT) * pageHeight;

// ==================== GENERAL HELPERS ====================

function formatDate(value, locale = 'en-GB') {
  if (!value) return 'N/A';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'N/A';
  return date.toLocaleDateString(locale, {
    day: '2-digit', month: 'short', year: 'numeric'
  });
}

function formatLongDate(value) {
  if (!value) return 'N/A';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'N/A';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric'
  });
}

function safeText(value, fallback = 'N/A') {
  if (value === null || value === undefined || value === '') return fallback;
  return String(value);
}

function formatSemesterPeriod(semester) {
  const start = new Date(semester.startDate);
  const end = new Date(semester.endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return safeText(semester.title, 'SEMESTER').toUpperCase();
  }
  const startText = start.toLocaleDateString('en-GB', {
    month: 'long', year: 'numeric'
  });
  const endText = end.toLocaleDateString('en-GB', {
    month: 'long', year: 'numeric'
  });
  return `${startText} – ${endText}`.toUpperCase();
}

async function downloadImage(url, timeout = 8000) {
  if (!url) return null;
  try {
    const response = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout,
      maxContentLength: 10 * 1024 * 1024,
      maxBodyLength: 10 * 1024 * 1024
    });
    return Buffer.from(response.data);
  } catch (error) {
    console.log('Could not download image:', error.message);
    return null;
  }
}

// ==================== GENERATE USER SEMESTER REPORT ====================

async function generateUserSemesterReport(userId, semester, attendanceData) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        homeJumuia: { select: { name: true } },
        executiveAssignments: {
          include: {
            position: {
              select: { id: true, title: true, category: true, level: true }
            }
          }
        },
        executiveHistory: {
          include: { position: { select: { title: true } } }
        }
      }
    });

    if (!user) return null;

    const totalMeetings = attendanceData.length;
    const attendedMeetings = attendanceData.filter(entry => entry.attended).length;
    const missedMeetings = totalMeetings - attendedMeetings;
    const attendanceRate = totalMeetings > 0
      ? (attendedMeetings / totalMeetings) * 100
      : 0;

    const currentExec = user.executiveAssignments?.[0]?.position?.title;
    const historyExec = user.executiveHistory
      ?.sort((a, b) => new Date(b.assignedAt) - new Date(a.assignedAt))?.[0]
      ?.position?.title;
    const execPosition = currentExec || historyExec || null;

    const meetings = attendanceData.map(entry => ({
      title: entry.title || 'Unknown Meeting',
      date: entry.eventDate || entry.date || entry.signTime || null,
      time: entry.eventTime || entry.time || 'TBD',
      location: entry.location || 'ZUCA',
      status: entry.attended ? 'Attended' : 'Missed',
      signMethod: entry.signMethod || 'N/A'
    }));

    const startDate = new Date(semester.startDate);
    const endDate = new Date(semester.endDate);

    return {
      user: {
        fullName: user.fullName,
        email: user.email,
        phone: user.phone || 'N/A',
        profileImage: user.profileImage || null,
        membershipNumber: user.membership_number,
        jumuia: user.homeJumuia?.name || 'N/A',
        executivePosition: execPosition
      },
      semester: {
        title: semester.title,
        startDate: semester.startDate,
        endDate: semester.endDate,
        period: `${startDate.toLocaleDateString('en-US', {
          month: 'long', year: 'numeric'
        })} - ${endDate.toLocaleDateString('en-US', {
          month: 'long', year: 'numeric'
        })}`
      },
      stats: {
        totalMeetings,
        attendedMeetings,
        missedMeetings,
        attendanceRate: Math.round(attendanceRate),
        performance:
          attendanceRate >= 80 ? 'Excellent' :
          attendanceRate >= 60 ? 'Good' :
          attendanceRate >= 40 ? 'Fair' : 'Needs Improvement'
      },
      meetings,
      generatedAt: new Date().toISOString()
    };
  } catch (error) {
    console.error('Error generating report:', error);
    return null;
  }
}

// ==================== GENERATE PDF REPORT ====================

async function generatePDFReport(reportData, userObj = null, outputPath = null) {
  return new Promise(async (resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margins: {
          top: PAGE_MARGIN,
          bottom: PAGE_MARGIN,
          left: PAGE_MARGIN,
          right: PAGE_MARGIN
        },
        bufferPages: true,
        autoFirstPage: true
      });

      const buffers = [];
      doc.on('data', chunk => buffers.push(chunk));
      doc.on('error', reject);
      doc.on('end', () => resolve(Buffer.concat(buffers)));

      // Register the Arial-compatible certificate fonts when available.
      // Built-in Helvetica is retained as a safe fallback if the font files
      // have not yet been copied into backend/assets/fonts.
      let certificateRegularFont = 'Helvetica';
      let certificateBoldFont = 'Helvetica-Bold';

      const montserratFonts = {};

Object.entries(MONTSERRAT_FONTS).forEach(([style, filename]) => {
  const fontPath = path.join(CERTIFICATE_FONT_DIR, filename);

  if (fs.existsSync(fontPath)) {
    const fontName = `Montserrat-${style}`;
    doc.registerFont(fontName, fontPath);
    montserratFonts[style] = fontName;
  }
});

      if (fs.existsSync(CERTIFICATE_REGULAR_FONT_PATH)) {
        doc.registerFont('Certificate-Regular', CERTIFICATE_REGULAR_FONT_PATH);
        certificateRegularFont = 'Certificate-Regular';
      }
      if (fs.existsSync(CERTIFICATE_BOLD_FONT_PATH)) {
        doc.registerFont('Certificate-Bold', CERTIFICATE_BOLD_FONT_PATH);
        certificateBoldFont = 'Certificate-Bold';
      }

      const pageWidth = doc.page.width;
      const pageHeight = doc.page.height;
      const contentWidth = pageWidth - PAGE_MARGIN * 2;
      const left = PAGE_MARGIN;
      const right = pageWidth - PAGE_MARGIN;
      const footerLineY = pageHeight - PAGE_MARGIN - 6;
      const footerTextY = pageHeight - PAGE_MARGIN - 2;
      const footerMetaY = pageHeight - PAGE_MARGIN + 9;
      const bottomLimit = footerLineY - 14;
      let certificatePageIndex = -1;

      function sectionHeading(title, y) {
        doc.font('Helvetica-Bold').fontSize(12).fillColor(COLORS.navy)
          .text(title.toUpperCase(), left, y, {
            width: contentWidth, lineBreak: false
          });
        doc.moveTo(left, y + 20).lineTo(right, y + 20)
          .lineWidth(0.8).strokeColor(COLORS.border).stroke();
        return y + 32;
      }

      function drawFooter(pageNumber, totalPages) {
        doc.save();
        const originalBottom = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc.moveTo(left, footerLineY).lineTo(right, footerLineY)
          .lineWidth(0.6).strokeColor(COLORS.border).stroke();
        doc.font('Helvetica').fontSize(7).fillColor(COLORS.muted)
          .text('ZUCA Portal | Zetech University Catholic Action', left,
            footerTextY, { width: 300, lineBreak: false });
        doc.text(`Page ${pageNumber} of ${totalPages}`, right - 100,
          footerTextY, { width: 100, align: 'right', lineBreak: false });
        doc.fontSize(6.5).fillColor('#94a3b8')
          .text(`Generated ${formatLongDate(reportData.generatedAt || new Date())}`,
            left, footerMetaY, { width: 300, lineBreak: false });
        doc.page.margins.bottom = originalBottom;
        doc.restore();
      }

      function addMeetingPage() {
        doc.addPage();
        doc.font('Helvetica-Bold').fontSize(17).fillColor(COLORS.navy)
          .text('MEETING DETAILS', left, 43, { lineBreak: false });
        doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted)
          .text(`${reportData.semester.title} | Complete meeting record`,
            left, 68, { lineBreak: false });
        doc.moveTo(left, 86).lineTo(right, 86).strokeColor(COLORS.border).stroke();
        return 103;
      }

      const logoBuffer = await downloadImage(ZUCA_LOGO_URL, 5000);

      // ==================== PAGE 1: REPORT HEADER ====================

      let headerX = left;
      if (logoBuffer) {
        try {
          doc.image(logoBuffer, left, 31, {
            fit: [55, 55], align: 'center', valign: 'center'
          });
          headerX = left + 68;
        } catch (error) {
          console.log('Could not render ZUCA logo:', error.message);
        }
      }

      doc.font('Helvetica-Bold').fontSize(14).fillColor(COLORS.navy)
        .text('ZETECH UNIVERSITY CATHOLIC ACTION', headerX, 39, {
          width: contentWidth - (headerX - left), lineBreak: false
        });
      doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted)
        .text('MEMBER ATTENDANCE & PARTICIPATION RECORD', headerX, 59, {
          width: contentWidth - (headerX - left), lineBreak: false
        });
      doc.moveTo(left, 94).lineTo(right, 94)
        .strokeColor(COLORS.border).lineWidth(1).stroke();
      doc.font('Helvetica-Bold').fontSize(17).fillColor(COLORS.navy)
        .text('SEMESTER ATTENDANCE REPORT', left, 108, {
          width: contentWidth, align: 'center', lineBreak: false
        });
      doc.font('Helvetica-Bold').fontSize(11).fillColor(COLORS.purple)
        .text(safeText(reportData.semester.title), left, 134, {
          width: contentWidth, align: 'center', lineBreak: false
        });
      doc.font('Helvetica').fontSize(8.5).fillColor(COLORS.muted)
        .text(`Reporting period: ${safeText(reportData.semester.period)}`,
          left, 153, { width: contentWidth, align: 'center', lineBreak: false });

      // ==================== MEMBER PROFILE CARD ====================

      const profileY = 181;
      const profileCardHeight = 125;
      doc.roundedRect(left, profileY, contentWidth, profileCardHeight, 7)
        .lineWidth(0.8).strokeColor(COLORS.border).stroke();

      const imageSize = 88;
      const imageX = left + 14;
      const imageY = profileY + 18;
      const profileUrl = userObj?.profileImage || reportData.user?.profileImage || null;
      const profileBuffer = await downloadImage(profileUrl, 10000);

      if (profileBuffer) {
        try {
          const image = doc.openImage(profileBuffer);
          const scale = Math.max(imageSize / image.width, imageSize / image.height);
          const fittedWidth = image.width * scale;
          const fittedHeight = image.height * scale;
          const fittedX = imageX + (imageSize - fittedWidth) / 2;
          const fittedY = imageY + (imageSize - fittedHeight) / 2;
          doc.save();
          doc.circle(imageX + imageSize / 2, imageY + imageSize / 2,
            imageSize / 2).fill('#f1f5f9');
          doc.circle(imageX + imageSize / 2, imageY + imageSize / 2,
            imageSize / 2).clip();
          doc.image(profileBuffer, fittedX, fittedY, {
            width: fittedWidth, height: fittedHeight
          });
          doc.restore();
          doc.circle(imageX + imageSize / 2, imageY + imageSize / 2,
            imageSize / 2).lineWidth(2).strokeColor(COLORS.border).stroke();
        } catch (error) {
          console.log('Could not render profile image:', error.message);
        }
      }

      const infoX = left + 119;
      const infoWidth = contentWidth - 132;
      doc.font('Helvetica-Bold').fontSize(13).fillColor(COLORS.navy)
        .text(safeText(reportData.user.fullName), infoX, profileY + 13,
          { width: infoWidth });

      const userInfo = [
        ['Membership Number', reportData.user.membershipNumber],
        ['Jumuia', reportData.user.jumuia],
        ['Executive Position', reportData.user.executivePosition],
        ['Email', reportData.user.email],
        ['Phone', reportData.user.phone]
      ];
      let infoY = profileY + 37;
      userInfo.forEach(([label, value]) => {
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(COLORS.muted)
          .text(`${label}:`, infoX, infoY, { width: 105, lineBreak: false });
        doc.font('Helvetica').fontSize(8).fillColor(COLORS.text)
          .text(safeText(value), infoX + 108, infoY, {
            width: infoWidth - 108, lineBreak: false
          });
        infoY += 15;
      });

      // ==================== ATTENDANCE SUMMARY ====================

      let y = sectionHeading('Attendance Summary', 326);
      const stats = [
        { label: 'TOTAL MEETINGS', value: reportData.stats.totalMeetings },
        { label: 'ATTENDED', value: reportData.stats.attendedMeetings },
        { label: 'MISSED', value: reportData.stats.missedMeetings },
        { label: 'ATTENDANCE RATE', value: `${reportData.stats.attendanceRate}%` }
      ];
      const cardGap = 9;
      const cardWidth = (contentWidth - cardGap * 3) / 4;
      const cardHeight = 67;
      stats.forEach((stat, index) => {
        const x = left + index * (cardWidth + cardGap);
        doc.roundedRect(x, y, cardWidth, cardHeight, 6).fill(COLORS.light);
        doc.font('Helvetica-Bold').fontSize(19).fillColor(COLORS.navy)
          .text(String(stat.value), x + 4, y + 12, {
            width: cardWidth - 8, align: 'center', lineBreak: false
          });
        doc.font('Helvetica-Bold').fontSize(6.5).fillColor(COLORS.muted)
          .text(stat.label, x + 3, y + 46, {
            width: cardWidth - 6, align: 'center', lineBreak: false
          });
      });

      // ==================== PERFORMANCE ASSESSMENT ====================

      y += cardHeight + 20;
      const rate = Number(reportData.stats.attendanceRate) || 0;
      let performanceColor = COLORS.red;
      let performanceLabel = 'NEEDS IMPROVEMENT';
      let performanceMessage =
        'We encourage you to strengthen your participation in ZUCA activities.';
      if (rate >= 80) {
        performanceColor = COLORS.green;
        performanceLabel = 'EXCELLENT';
        performanceMessage =
          'Outstanding commitment and participation in ZUCA activities.';
      } else if (rate >= 60) {
        performanceColor = COLORS.blue;
        performanceLabel = 'GOOD';
        performanceMessage =
          'Good participation. Continue strengthening your attendance.';
      } else if (rate >= 40) {
        performanceColor = COLORS.amber;
        performanceLabel = 'FAIR';
        performanceMessage =
          'There is room to improve your participation next semester.';
      }

      doc.roundedRect(left, y, contentWidth, 65, 7).fill(COLORS.light);
      doc.roundedRect(left, y, 5, 65, 2).fill(performanceColor);
      doc.font('Helvetica-Bold').fontSize(10).fillColor(performanceColor)
        .text(`${performanceLabel} PERFORMANCE`, left + 17, y + 11,
          { lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(9).fillColor(COLORS.navy)
        .text(`${rate}% attendance`, left + 17, y + 29, { lineBreak: false });
      doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted)
        .text(performanceMessage, left + 17, y + 45, {
          width: contentWidth - 30, lineBreak: false
        });
      y += 85;

      // ==================== MEETING DETAILS ====================

      const meetings = (reportData.meetings || []).filter(meeting =>
        meeting.title && meeting.title !== 'Unknown Meeting'
      );

      if (meetings.length > 0) {
        let tableY;
        const HEADER_HEIGHT = 34;
        if (y + 32 + HEADER_HEIGHT + 28 <= bottomLimit) {
          tableY = y + 32;
          doc.font('Helvetica-Bold').fontSize(17).fillColor(COLORS.navy)
            .text('MEETING DETAILS', left, tableY, { lineBreak: false });
          tableY += 25;
          doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted)
            .text(`${reportData.semester.title} | Complete meeting record`,
              left, tableY, { lineBreak: false });
          tableY += 18;
          doc.moveTo(left, tableY).lineTo(right, tableY)
            .strokeColor(COLORS.border).stroke();
          tableY += 17;
        } else {
          tableY = addMeetingPage();
        }

        const columnWidths = [
          contentWidth * 0.36,
          contentWidth * 0.16,
          contentWidth * 0.13,
          contentWidth * 0.20,
          contentWidth * 0.15
        ];
        const headers = ['MEETING', 'DATE', 'TIME', 'LOCATION', 'STATUS'];

        function drawTableHeader(headerY) {
          doc.roundedRect(left, headerY, contentWidth, 27, 4).fill(COLORS.navy);
          let x = left;
          headers.forEach((header, index) => {
            doc.font('Helvetica-Bold').fontSize(7).fillColor(COLORS.white)
              .text(header, x + 6, headerY + 9, {
                width: columnWidths[index] - 12, lineBreak: false
              });
            x += columnWidths[index];
          });
          return headerY + HEADER_HEIGHT;
        }

        tableY = drawTableHeader(tableY);
        meetings.forEach((meeting, index) => {
          const cells = [
            safeText(meeting.title, 'Untitled Meeting'),
            formatDate(meeting.date),
            safeText(meeting.time, 'TBD'),
            safeText(meeting.location, 'ZUCA'),
            safeText(meeting.status)
          ];
          const heights = cells.map((value, i) => doc.font('Helvetica')
            .fontSize(8).heightOfString(value, {
              width: columnWidths[i] - 12, lineGap: 1
            }));
          const rowHeight = Math.max(28, ...heights) + 12;

          if (tableY + HEADER_HEIGHT + rowHeight > bottomLimit) {
            tableY = addMeetingPage();
            tableY = drawTableHeader(tableY);
          }
          doc.rect(left, tableY, contentWidth, rowHeight)
            .fill(index % 2 === 0 ? COLORS.light : COLORS.white);
          let cellX = left;
          cells.forEach((value, columnIndex) => {
            const cellColor = columnIndex === 4
              ? (value === 'Attended' ? COLORS.green : COLORS.red)
              : COLORS.text;
            doc.font(columnIndex === 4 ? 'Helvetica-Bold' : 'Helvetica')
              .fontSize(8).fillColor(cellColor)
              .text(value, cellX + 6, tableY + 6, {
                width: columnWidths[columnIndex] - 12, lineGap: 1
              });
            cellX += columnWidths[columnIndex];
          });
          doc.moveTo(left, tableY + rowHeight).lineTo(right, tableY + rowHeight)
            .lineWidth(0.4).strokeColor(COLORS.border).stroke();
          tableY += rowHeight;
        });
      }

      // ==================== CERTIFICATE OF EXCELLENCE ====================
      // Keep the supplied certificate artwork unchanged. Only the variable
      // certificate details are drawn over the existing fields.
      // Certificates are awarded only when attendance is 80% or higher.

      if (rate >= 80) {
        doc.addPage({ size: 'A4', margins: 0 });
        certificatePageIndex = doc.bufferedPageRange().count - 1;

        const certBgBuffer = await downloadImage(CERTIFICATE_BG_URL, 12000);
        if (!certBgBuffer) {
          throw new Error(
            `Certificate background could not be downloaded: ${CERTIFICATE_BG_URL}`
          );
        }

        // A restrained indigo palette that blends with the original artwork.
        const CERT_COLORS = {
          navy: '#111B86',
          indigo: '#4217A8',
          muted: '#252B78'
        };

        // Full-page background: preserve the original artwork and proportions.
        doc.image(certBgBuffer, 0, 0, {
          width: pageWidth,
          height: pageHeight
        });

        const recipientName = safeText(reportData.user.fullName, '').trim().toUpperCase();
        const attended = Number(reportData.stats.attendedMeetings) || 0;
        const total = Number(reportData.stats.totalMeetings) || 0;
        const attendanceText = `${attended} / ${total}`;
        const semesterPeriod = formatSemesterPeriod(reportData.semester);
        const issueDate = formatLongDate(new Date());

        // Fit the larger certificate text to each field so long names and semester titles do not spill.
        function drawCertificateText({
          text,
          x,
          y,
          width,
          font = certificateRegularFont,
          fontSize = 11,
          minFontSize = 7,
          color = CERT_COLORS.navy,
          align = 'center'
        }) {
          if (text === null || text === undefined || String(text).trim() === '') {
            return;
          }

          let fittedFontSize = fontSize;
          doc.font(font);

          while (
            fittedFontSize > minFontSize &&
            doc.fontSize(fittedFontSize).widthOfString(String(text)) > width
          ) {
            fittedFontSize = Math.max(minFontSize, fittedFontSize - 0.5);
          }

          doc.font(font)
            .fontSize(fittedFontSize)
            .fillColor(color)
            .text(String(text), x, y, {
              width,
              align,
              lineBreak: false,
              ellipsis: true
            });
        }

        // 1. Recipient name: centered beneath the presentation wording.
        const recipientX = certX(95, pageWidth);
        const recipientWidth = certX(865, pageWidth) - recipientX;
        drawCertificateText({
          text: recipientName,
          x: recipientX,
          y: certY(559, pageHeight),
          width: recipientWidth,
          font: montserratFonts.Bold || certificateBoldFont,
          fontSize: 25,
          
          minFontSize: 12,
          color: "black"
        });

        // 2. Semester period: centered in the open band above the achievement.
        drawCertificateText({
          text: semesterPeriod,
          x: certX(140, pageWidth),
          y: certY(777, pageHeight),
          width: certX(775, pageWidth),
        font: montserratFonts.ExtraBold,
          fontSize: 17,
          minFontSize: 9.5,
          color: CERT_COLORS.indigo
        });

        // 3. Attendance count: place the attended/total figure on the
        // original blank between "out of" and "meetings attended".
        drawCertificateText({
          text: attendanceText,
          x: certX(342, pageWidth),
          y: certY(965, pageHeight),
          width: certX(204, pageWidth),
          font: montserratFonts.SemiBold,
          fontSize: 17,
          fontweight: 'semi-bold',
          minFontSize: 10.5,
          color: CERT_COLORS.navy
        });

        // 4. Attendance percentage: the artwork already contains the
        // "Percentage:" label and "%" symbol, so draw only the numeric value.
        drawCertificateText({
          text: String(Math.round(rate)),
          x: certX(475, pageWidth),
          y: certY(1032, pageHeight),
          width: certX(200, pageWidth),
          font: montserratFonts.BoldItalic || certificateBoldFont,
          fontSize: 18,
          minFontSize: 10,
          color: CERT_COLORS.navy
        });

        // 5. Issue date: align the date with the blank after "Presented on:".
        drawCertificateText({
          text: issueDate,
          x: certX(478, pageWidth),
          y: certY(1099, pageHeight),
          width: certX(280, pageWidth),
        font: montserratFonts.BoldItalic || certificateBoldFont,
          fontSize: 15,
          minFontSize: 9.5,
          color: CERT_COLORS.navy
        });

        // 6. Chairperson's name: use the existing Name field.
        if (CHAIRPERSON_NAME.trim()) {
          drawCertificateText({
            text: CHAIRPERSON_NAME.trim(),
            x: certX(170, pageWidth),
            y: certY(1205, pageHeight),
            width: certX(370, pageWidth),
            font: certificateBoldFont,
            fontSize: 11.5,
            minFontSize: 9,
            color: CERT_COLORS.navy
          });
        }

        // 7. Chairperson's real signature image. No synthetic signature is used.
        if (CHAIRPERSON_SIGNATURE_URL.trim()) {
          const signatureBuffer = await downloadImage(
            CHAIRPERSON_SIGNATURE_URL,
            8000
          );

          if (signatureBuffer) {
            try {
              doc.image(
                signatureBuffer,
                certX(660, pageWidth),
                certY(1190, pageHeight),
                {
                  fit: [certX(240, pageWidth), certY(48, pageHeight)],
                  align: 'center',
                  valign: 'center'
                }
              );
            } catch (error) {
              console.log(
                'Could not render chairperson signature:',
                error.message
              );
            }
          }
        }
      }

      // ==================== FOOTERS ON REPORT PAGES ONLY ====================
      // Do not stamp the report footer over the certificate background.

      const pageRange = doc.bufferedPageRange();
      const totalPages = pageRange.count;
      for (let i = 0; i < totalPages; i++) {
        if (i === certificatePageIndex) continue;
        doc.switchToPage(i);
        drawFooter(i + 1, totalPages);
      }

      doc.end();
    } catch (error) {
      console.error('PDF generation error:', error);
      reject(error);
    }
  });
}

// ==================== SEND SEMESTER REPORT EMAIL ====================

async function sendSemesterReportEmail(userId, semester) {
  try {
    const attendanceData = await prisma.attendanceEntry.findMany({
      where: {
        userId,
        signTime: {
          gte: new Date(semester.startDate),
          lte: new Date(semester.endDate)
        }
      },
      include: {
        sheet: {
          select: {
            id: true,
            title: true,
            eventDate: true,
            eventTime: true,
            location: true
          }
        }
      },
      orderBy: { signTime: 'desc' }
    });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { jumuiaId: true, profileImage: true, phone: true }
    });

    const semesterEnd = new Date(semester.endDate);
    const wasExecutive = await prisma.executive.findFirst({
      where: { userId, assignedAt: { lte: semesterEnd } }
    });

    const attendedExecMeeting = await prisma.attendanceEntry.findFirst({
      where: {
        userId,
        sheet: {
          isExecutiveOnly: true,
          eventDate: {
            gte: new Date(semester.startDate),
            lte: new Date(semester.endDate)
          }
        }
      }
    });

    const isExecutive = Boolean(wasExecutive || attendedExecMeeting);

    const eligibleMeetingScopes = [
      { jumuiaId: null, isExecutiveOnly: false },
      ...(user?.jumuiaId
        ? [{ jumuiaId: user.jumuiaId, isExecutiveOnly: false }]
        : []),
      ...(isExecutive ? [{ isExecutiveOnly: true }] : [])
    ];

    const eligibleSheets = await prisma.attendanceSheet.findMany({
      where: {
        eventDate: {
          gte: new Date(semester.startDate),
          lte: new Date(semester.endDate)
        },
        OR: eligibleMeetingScopes
      },
      select: {
        id: true,
        title: true,
        eventDate: true,
        eventTime: true,
        location: true
      },
      orderBy: { eventDate: 'asc' }
    });

    const attendedSheetIds = new Set(
      attendanceData.map(entry => entry.sheetId)
    );

    const attendanceBySheet = new Map(
      attendanceData.map(entry => [entry.sheetId, entry])
    );

    const allMeetings = eligibleSheets.map(sheet => {
      const entry = attendanceBySheet.get(sheet.id);
      return {
        ...sheet,
        attended: attendedSheetIds.has(sheet.id),
        signMethod: entry?.signMethod || 'N/A',
        signTime: entry?.signTime || null
      };
    });

    const reportData = await generateUserSemesterReport(
      userId, semester, allMeetings
    );
    if (!reportData) {
      console.log(`Could not generate report for user ${userId}`);
      return false;
    }

    const userObj = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        email: true,
        fullName: true,
        profileImage: true,
        phone: true
      }
    });
    if (!userObj) {
      console.log(`User ${userId} not found for email`);
      return false;
    }

    const pdfBuffer = await generatePDFReport(reportData, userObj);
    await sendSemesterReportEmailViaMailer(
      userObj, reportData, pdfBuffer, semester
    );

    console.log(`Semester report sent to ${userObj.email}`);
    return true;
  } catch (error) {
    console.error(`Error sending semester report to ${userId}:`, error);
    return false;
  }
}

// ==================== SEND REPORTS TO ALL ====================

async function sendSemesterReportsToAll(semester) {
  try {
    console.log(
      `Sending semester reports to all users for: ${semester.title}`
    );

    const users = await prisma.$queryRaw`
      SELECT id, email, "fullName"
      FROM "User"
      WHERE email IS NOT NULL
      AND email != ''
    `;

    console.log(`Found ${users.length} users with email addresses`);
    if (users.length === 0) {
      return { successCount: 0, failCount: 0, total: 0 };
    }

    let successCount = 0;
    let failCount = 0;
    const BATCH_SIZE = 10;

    for (let i = 0; i < users.length; i += BATCH_SIZE) {
      const batch = users.slice(i, i + BATCH_SIZE);
      console.log(
        `Processing batch ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(users.length / BATCH_SIZE)}`
      );
      const results = await Promise.allSettled(
        batch.map(user => sendSemesterReportEmail(user.id, semester))
      );
      results.forEach(result => {
        if (result.status === 'fulfilled' && result.value === true) {
          successCount++;
        } else {
          failCount++;
        }
      });
      console.log(
        `Progress: ${Math.min(i + BATCH_SIZE, users.length)}/${users.length} processed`
      );
    }

    console.log(
      `Semester reports sent: ${successCount} success, ${failCount} failed`
    );
    return { successCount, failCount, total: users.length };
  } catch (error) {
    console.error('Error sending semester reports:', error);
    return { successCount: 0, failCount: 0, total: 0 };
  }
}// ==================== GENERATE LEADER CERTIFICATE ====================

async function generateLeaderCertificate(user, positionTitle, cachedBgBuffer = null, customYear = null) {
  return new Promise(async (resolve, reject) => {
    try {
      // 1. Set to A4 PORTRAIT (because the new design is vertical)
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'portrait', 
        margins: 0,
        bufferPages: true,
        autoFirstPage: true
      });

      const buffers = [];
      doc.on('data', chunk => buffers.push(chunk));
      doc.on('error', reject);
      doc.on('end', () => resolve(Buffer.concat(buffers)));

      // A4 Portrait Dimensions in PDF points
      const pageWidth = doc.page.width;  // 595.28
      const pageHeight = doc.page.height; // 841.89

      // 2. USE CACHED IMAGE IF PROVIDED, OTHERWISE DOWNLOAD IT
      let certBgBuffer = cachedBgBuffer;
      if (!certBgBuffer) {
        const CERT_URL = 'https://dcxuxitorpfujfbtyhhn.supabase.co/storage/v1/object/public/certificates/LEADERS%20CERTIFICATE.png';
        certBgBuffer = await downloadImage(CERT_URL, 12000);
      }
      
      if (!certBgBuffer) {
        throw new Error('Could not download Leader Certificate background');
      }

      // Draw the background
      doc.image(certBgBuffer, 0, 0, { width: pageWidth, height: pageHeight });

      // 3. Map the design pixels (Assuming standard 2480x3508 A4 high-res image)
      const scaleX = pageWidth / 2480;
      const scaleY = pageHeight / 3508;

      // Helper to draw text precisely
      function drawText(text, xPx, yPx, widthPx, options = {}) {
        const {
          font = 'Times-Bold',
          fontSize = 30,
          minFontSize = 12,
          color = '#000000', // Black text
          align = 'center',
          isUppercase = false
        } = options;

        let finalText = isUppercase ? String(text).toUpperCase() : String(text);
        let fittedSize = fontSize;

        doc.font(font);
        const targetWidth = widthPx * scaleX;
        
        // Auto-shrink text if it's too long for the line
        while (fittedSize > minFontSize && doc.fontSize(fittedSize).widthOfString(finalText) > targetWidth) {
          fittedSize -= 0.5;
        }

        doc.font(font)
           .fontSize(fittedSize)
           .fillColor(color)
           .text(finalText, xPx * scaleX, yPx * scaleY, {
             width: targetWidth,
             align: align,
             lineBreak: false
           });
      }

      // ==========================================
      // MAPPING THE TEXT TO THE NEW DESIGN
      // ==========================================
      
      // 1. RECIPIENT NAME (On the first blank line)
      drawText(user.fullName, 340, 1530, 1800, {
        font: 'Times-Bold', 
        fontSize: 35,
        color: '#000000',
        isUppercase: true
      });

      // 2. POSITION / ROLE (On the second blank line, below "as:")
      drawText(positionTitle, 500, 2093, 1480, {
        font: 'Times-Italic',
        fontSize: 25,
        color: '#000000',
        isUppercase: true
      });

      // 3. YEAR (In the new blank space "for the year ______")
      const displayYear = customYear || new Date().getFullYear().toString();
      drawText(displayYear, 939, 2380, 200, {
        font: 'Times-Roman',
        fontSize: 22,
        color: '#855a0a',
        fontweight: 800,
        isUppercase: true
      });

      doc.end();
    } catch (error) {
      console.error('Leader Certificate generation error:', error);
      reject(error);
    }
  });
}

// ==================== EXPORTS ====================

module.exports = {
  generateUserSemesterReport,
  generateLeaderCertificate,

  generatePDFReport,
  sendSemesterReportEmail,
  sendSemesterReportsToAll
};
