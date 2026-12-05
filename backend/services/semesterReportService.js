// backend/services/semesterReportService.js

const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const PDFDocument = require('pdfkit');
const axios = require('axios');
const {
  sendSemesterReportEmail: sendSemesterReportEmailViaMailer
} = require('./mailer');

// ==================== BRANDING ====================

const ZUCA_LOGO_URL =
  'https://dcxuxitorpfujfbtyhhn.supabase.co/storage/v1/object/public/profiles/profile_c2dd6c54-4576-41b1-a85d-1af90d88254a_1777067617594.jpg';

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

// ==================== GENERAL HELPERS ====================

function formatDate(value, locale = 'en-GB') {
  if (!value) return 'N/A';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return 'N/A';

  return date.toLocaleDateString(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function formatLongDate(value) {
  if (!value) return 'N/A';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return 'N/A';

  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
}

function safeText(value, fallback = 'N/A') {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }

  return String(value);
}

async function downloadImage(url, timeout = 8000) {
  if (!url) return null;

  try {
    const response = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout,
      maxContentLength: 10 * 1024 * 1024
    });

    return Buffer.from(response.data);
  } catch (error) {
    console.log('Could not download image:', error.message);
    return null;
  }
}

// ==================== GENERATE USER SEMESTER REPORT ====================

async function generateUserSemesterReport(
  userId,
  semester,
  attendanceData
) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        homeJumuia: {
          select: { name: true }
        },
        executiveAssignments: {
          include: {
            position: {
              select: {
                id: true,
                title: true,
                category: true,
                level: true
              }
            }
          }
        },
        executiveHistory: {
          include: {
            position: {
              select: { title: true }
            }
          }
        }
      }
    });

    if (!user) return null;

    const totalMeetings = attendanceData.length;

    const attendedMeetings = attendanceData.filter(
      entry => entry.attended
    ).length;

    const missedMeetings = totalMeetings - attendedMeetings;

    const attendanceRate = totalMeetings > 0
      ? (attendedMeetings / totalMeetings) * 100
      : 0;

    // Check current roles first, then fallback to history
    const currentExec = user.executiveAssignments?.[0]?.position?.title;
    const historyExec = user.executiveHistory?.sort((a, b) => new Date(b.assignedAt) - new Date(a.assignedAt))?.[0]?.position?.title;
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
          month: 'long',
          year: 'numeric'
        })} - ${endDate.toLocaleDateString('en-US', {
          month: 'long',
          year: 'numeric'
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
          attendanceRate >= 40 ? 'Fair' :
          'Needs Improvement'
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

async function generatePDFReport(
  reportData,
  userObj = null,
  outputPath = null
) {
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

      doc.on('end', () => {
        resolve(Buffer.concat(buffers));
      });

      const pageWidth = doc.page.width;
      const pageHeight = doc.page.height;

      const contentWidth = pageWidth - PAGE_MARGIN * 2;
      const left = PAGE_MARGIN;
      const right = pageWidth - PAGE_MARGIN;

      const footerLineY = pageHeight - PAGE_MARGIN - 6;
      const footerTextY = pageHeight - PAGE_MARGIN - 2;
      const footerMetaY = pageHeight - PAGE_MARGIN + 9;
      const bottomLimit = footerLineY - 14;

      // ==================== SHARED DRAWING HELPERS ====================

      function sectionHeading(title, y) {
        doc.font('Helvetica-Bold')
          .fontSize(12)
          .fillColor(COLORS.navy)
          .text(title.toUpperCase(), left, y, {
            width: contentWidth,
            lineBreak: false
          });

        doc.moveTo(left, y + 20)
          .lineTo(right, y + 20)
          .lineWidth(0.8)
          .strokeColor(COLORS.border)
          .stroke();

        return y + 32;
      }

      function drawFooter(pageNumber, totalPages) {
        doc.save();

        const originalBottom = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;

        doc.moveTo(left, footerLineY)
          .lineTo(right, footerLineY)
          .lineWidth(0.6)
          .strokeColor(COLORS.border)
          .stroke();

        doc.font('Helvetica')
          .fontSize(7)
          .fillColor(COLORS.muted)
          .text(
            'ZUCA Portal | Zetech University Catholic Action',
            left,
            footerTextY,
            {
              width: 300,
              lineBreak: false
            }
          );

        doc.text(
          `Page ${pageNumber} of ${totalPages}`,
          right - 100,
          footerTextY,
          {
            width: 100,
            align: 'right',
            lineBreak: false
          }
        );

        doc.fontSize(6.5)
          .fillColor('#94a3b8')
          .text(
            `Generated ${formatLongDate(reportData.generatedAt || new Date())}`,
            left,
            footerMetaY,
            {
              width: 300,
              lineBreak: false
            }
          );

        doc.page.margins.bottom = originalBottom;

        doc.restore();
      }

      function addMeetingPage() {
        doc.addPage();

        doc.font('Helvetica-Bold')
          .fontSize(17)
          .fillColor(COLORS.navy)
          .text('MEETING DETAILS', left, 43, {
            lineBreak: false
          });

        doc.font('Helvetica')
          .fontSize(8)
          .fillColor(COLORS.muted)
          .text(
            `${reportData.semester.title} | Complete meeting record`,
            left,
            68,
            {
              lineBreak: false
            }
          );

        doc.moveTo(left, 86)
          .lineTo(right, 86)
          .strokeColor(COLORS.border)
          .stroke();

        return 103;
      }

      const logoBuffer = await downloadImage(ZUCA_LOGO_URL, 5000);

      // ==================== PAGE 1: HEADER ====================

      let headerX = left;

      if (logoBuffer) {
        try {
          doc.image(logoBuffer, left, 31, {
            fit: [55, 55],
            align: 'center',
            valign: 'center'
          });

          headerX = left + 68;
        } catch (error) {
          console.log('Could not render ZUCA logo:', error.message);
        }
      }

      doc.font('Helvetica-Bold')
        .fontSize(14)
        .fillColor(COLORS.navy)
        .text(
          'ZETECH UNIVERSITY CATHOLIC ACTION',
          headerX,
          39,
          {
            width: contentWidth - (headerX - left),
            lineBreak: false
          }
        );

      doc.font('Helvetica')
        .fontSize(8)
        .fillColor(COLORS.muted)
        .text(
          'MEMBER ATTENDANCE & PARTICIPATION RECORD',
          headerX,
          59,
          {
            width: contentWidth - (headerX - left),
            lineBreak: false
          }
        );

      doc.moveTo(left, 94)
        .lineTo(right, 94)
        .strokeColor(COLORS.border)
        .lineWidth(1)
        .stroke();

      doc.font('Helvetica-Bold')
        .fontSize(17)
        .fillColor(COLORS.navy)
        .text('SEMESTER ATTENDANCE REPORT', left, 108, {
          width: contentWidth,
          align: 'center',
          lineBreak: false
        });

      doc.font('Helvetica-Bold')
        .fontSize(11)
        .fillColor(COLORS.purple)
        .text(
          safeText(reportData.semester.title),
          left,
          134,
          {
            width: contentWidth,
            align: 'center',
            lineBreak: false
          }
        );

      doc.font('Helvetica')
        .fontSize(8.5)
        .fillColor(COLORS.muted)
        .text(
          `Reporting period: ${safeText(reportData.semester.period)}`,
          left,
          153,
          {
            width: contentWidth,
            align: 'center',
            lineBreak: false
          }
        );

      // ==================== MEMBER PROFILE CARD ====================

      const profileY = 181;
      const profileCardHeight = 125;

      doc.roundedRect(
        left,
        profileY,
        contentWidth,
        profileCardHeight,
        7
      )
        .lineWidth(0.8)
        .strokeColor(COLORS.border)
        .stroke();

      const imageSize = 88;
      const imageX = left + 14;
      const imageY = profileY + 18;

      const profileUrl =
        userObj?.profileImage ||
        reportData.user?.profileImage ||
        null;

      const profileBuffer = await downloadImage(profileUrl, 10000);

      if (profileBuffer) {
        try {
          const image = doc.openImage(profileBuffer);

          const scale = Math.max(
            imageSize / image.width,
            imageSize / image.height
          );

          const fittedWidth = image.width * scale;
          const fittedHeight = image.height * scale;

          const fittedX = imageX + (imageSize - fittedWidth) / 2;
          const fittedY = imageY + (imageSize - fittedHeight) / 2;

          doc.save();

          doc.circle(
            imageX + imageSize / 2,
            imageY + imageSize / 2,
            imageSize / 2
          ).fill('#f1f5f9');

          doc.circle(
            imageX + imageSize / 2,
            imageY + imageSize / 2,
            imageSize / 2
          ).clip();

          doc.image(profileBuffer, fittedX, fittedY, {
            width: fittedWidth,
            height: fittedHeight
          });

          doc.restore();

          doc.circle(
            imageX + imageSize / 2,
            imageY + imageSize / 2,
            imageSize / 2
          )
            .lineWidth(2)
            .strokeColor(COLORS.border)
            .stroke();

        } catch (error) {
          console.log('Could not render profile image:', error.message);
        }
      }

      const infoX = left + 119;
      const infoWidth = contentWidth - 132;

      doc.font('Helvetica-Bold')
        .fontSize(13)
        .fillColor(COLORS.navy)
        .text(
          safeText(reportData.user.fullName),
          infoX,
          profileY + 13,
          {
            width: infoWidth
          }
        );

      const userInfo = [
        ['Membership Number', reportData.user.membershipNumber],
        ['Jumuia', reportData.user.jumuia],
        ['Executive Position', reportData.user.executivePosition],
        ['Email', reportData.user.email],
        ['Phone', reportData.user.phone]
      ];

      let infoY = profileY + 37;

      userInfo.forEach(([label, value]) => {
        doc.font('Helvetica-Bold')
          .fontSize(7.5)
          .fillColor(COLORS.muted)
          .text(`${label}:`, infoX, infoY, {
            width: 105,
            lineBreak: false
          });

        doc.font('Helvetica')
          .fontSize(8)
          .fillColor(COLORS.text)
          .text(
            safeText(value),
            infoX + 108,
            infoY,
            {
              width: infoWidth - 108,
              lineBreak: false
            }
          );

        infoY += 15;
      });

      // ==================== ATTENDANCE SUMMARY ====================

      let y = sectionHeading('Attendance Summary', 326);

      const STAT_VALUE_COLOR = COLORS.navy;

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

        doc.roundedRect(
          x,
          y,
          cardWidth,
          cardHeight,
          6
        ).fill(COLORS.light);

        doc.font('Helvetica-Bold')
          .fontSize(19)
          .fillColor(STAT_VALUE_COLOR)
          .text(
            String(stat.value),
            x + 4,
            y + 12,
            {
              width: cardWidth - 8,
              align: 'center',
              lineBreak: false
            }
          );

        doc.font('Helvetica-Bold')
          .fontSize(6.5)
          .fillColor(COLORS.muted)
          .text(
            stat.label,
            x + 3,
            y + 46,
            {
              width: cardWidth - 6,
              align: 'center',
              lineBreak: false
            }
          );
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

      doc.roundedRect(
        left,
        y,
        contentWidth,
        65,
        7
      ).fill(COLORS.light);

      doc.roundedRect(
        left,
        y,
        5,
        65,
        2
      ).fill(performanceColor);

      doc.font('Helvetica-Bold')
        .fontSize(10)
        .fillColor(performanceColor)
        .text(
          `${performanceLabel} PERFORMANCE`,
          left + 17,
          y + 11,
          {
            lineBreak: false
          }
        );

      doc.font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(COLORS.navy)
        .text(
          `${rate}% attendance`,
          left + 17,
          y + 29,
          {
            lineBreak: false
          }
        );

      doc.font('Helvetica')
        .fontSize(8)
        .fillColor(COLORS.muted)
        .text(
          performanceMessage,
          left + 17,
          y + 45,
          {
            width: contentWidth - 30,
            lineBreak: false
          }
        );

      y += 65 + 20;

      // ==================== MEETING DETAILS ====================

      const meetings = (reportData.meetings || []).filter(
        meeting =>
          meeting.title &&
          meeting.title !== 'Unknown Meeting'
      );

      if (meetings.length > 0) {
        let tableY;

        const HEADER_HEIGHT = 34;

        if (y + 32 + HEADER_HEIGHT + 28 <= bottomLimit) {
          tableY = y + 32;
          doc.font('Helvetica-Bold')
            .fontSize(17)
            .fillColor(COLORS.navy)
            .text('MEETING DETAILS', left, tableY, {
              lineBreak: false
            });

          tableY += 25;

          doc.font('Helvetica')
            .fontSize(8)
            .fillColor(COLORS.muted)
            .text(
              `${reportData.semester.title} | Complete meeting record`,
              left,
              tableY,
              { lineBreak: false }
            );

          tableY += 18;

          doc.moveTo(left, tableY)
            .lineTo(right, tableY)
            .strokeColor(COLORS.border)
            .stroke();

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

        const headers = [
          'MEETING',
          'DATE',
          'TIME',
          'LOCATION',
          'STATUS'
        ];

        function drawTableHeader(headerY) {
          doc.roundedRect(
            left,
            headerY,
            contentWidth,
            27,
            4
          ).fill(COLORS.navy);

          let x = left;

          headers.forEach((header, index) => {
            doc.font('Helvetica-Bold')
              .fontSize(7)
              .fillColor(COLORS.white)
              .text(
                header,
                x + 6,
                headerY + 9,
                {
                  width: columnWidths[index] - 12,
                  lineBreak: false
                }
              );

            x += columnWidths[index];
          });

          return headerY + HEADER_HEIGHT;
        }

        tableY = drawTableHeader(tableY);

        meetings.forEach((meeting, index) => {
          const title = safeText(meeting.title, 'Untitled Meeting');
          const date = formatDate(meeting.date);
          const time = safeText(meeting.time, 'TBD');
          const location = safeText(meeting.location, 'ZUCA');
          const status = safeText(meeting.status);

          const titleHeight = doc.font('Helvetica')
            .fontSize(8)
            .heightOfString(title, {
              width: columnWidths[0] - 12,
              lineGap: 1
            });

          const dateHeight = doc.heightOfString(date, {
            width: columnWidths[1] - 12
          });

          const timeHeight = doc.heightOfString(time, {
            width: columnWidths[2] - 12
          });

          const locationHeight = doc.heightOfString(location, {
            width: columnWidths[3] - 12,
            lineGap: 1
          });

          const statusHeight = doc.heightOfString(status, {
            width: columnWidths[4] - 12
          });

          const rowHeight = Math.max(
            28,
            titleHeight,
            dateHeight,
            timeHeight,
            locationHeight,
            statusHeight
          ) + 12;

          if (tableY + HEADER_HEIGHT + rowHeight > bottomLimit) {
            tableY = addMeetingPage();
            tableY = drawTableHeader(tableY);
          }

          const background =
            index % 2 === 0 ? COLORS.light : COLORS.white;

          doc.rect(
            left,
            tableY,
            contentWidth,
            rowHeight
          ).fill(background);

          const cells = [
            title,
            date,
            time,
            location,
            status
          ];

          let cellX = left;

          cells.forEach((value, columnIndex) => {
            const cellColor =
              columnIndex === 4
                ? status === 'Attended'
                  ? COLORS.green
                  : COLORS.red
                : COLORS.text;

            doc.font(
              columnIndex === 4
                ? 'Helvetica-Bold'
                : 'Helvetica'
            )
              .fontSize(8)
              .fillColor(cellColor)
              .text(
                value,
                cellX + 6,
                tableY + 6,
                {
                  width: columnWidths[columnIndex] - 12,
                  lineGap: 1
                }
              );

            cellX += columnWidths[columnIndex];
          });

          doc.moveTo(left, tableY + rowHeight)
            .lineWidth(0.4)
            .strokeColor(COLORS.border)
            .lineTo(right, tableY + rowHeight)
            .stroke();

          tableY += rowHeight;
        });
      }

      // ==================== CERTIFICATE OF EXCELLENCE ====================

      if (rate >= 80) {
        doc.addPage();

        const certMargin = 28;
        const certX = certMargin;
        const certY = certMargin;
        const certWidth = pageWidth - certMargin * 2;
        const certHeight = pageHeight - certMargin * 2;

        doc.rect(0, 0, pageWidth, pageHeight)
          .fill('#faf9ff');

        doc.rect(
          certX,
          certY,
          certWidth,
          certHeight
        )
          .lineWidth(3)
          .strokeColor(COLORS.navy)
          .stroke();

        doc.rect(
          certX + 9,
          certY + 9,
          certWidth - 18,
          certHeight - 18
        )
          .lineWidth(1)
          .strokeColor('#a78bfa')
          .stroke();

        doc.roundedRect(
          pageWidth / 2 - 35,
          72,
          70,
          5,
          2
        ).fill(COLORS.purple);

        if (logoBuffer) {
          try {
            doc.image(logoBuffer, pageWidth / 2 - 35, 95, {
              fit: [70, 55],
              align: 'center',
              valign: 'center'
            });
          } catch (error) {
            console.log('Certificate logo error:', error.message);
          }
        }

        doc.font('Helvetica-Bold')
          .fontSize(10)
          .fillColor(COLORS.purple)
          .text(
            'ZETECH UNIVERSITY',
            certX + 25,
            165,
            {
              width: certWidth - 50,
              align: 'center',
              lineBreak: false
            }
          );

        doc.font('Helvetica-Bold')
          .fontSize(23)
          .fillColor(COLORS.navy)
          .text(
            'CERTIFICATE OF EXCELLENCE',
            certX + 25,
            205,
            {
              width: certWidth - 50,
              align: 'center',
              lineBreak: false
            }
          );

        doc.font('Helvetica-Bold')
          .fontSize(11)
          .fillColor(COLORS.purple)
          .text(
            'ZETECH UNIVERSITY CATHOLIC ACTION',
            certX + 25,
            245,
            {
              width: certWidth - 50,
              align: 'center',
              lineBreak: false
            }
          );

        doc.moveTo(pageWidth / 2 - 95, 275)
          .lineTo(pageWidth / 2 + 95, 275)
          .lineWidth(1)
          .strokeColor('#c4b5fd')
          .stroke();

        doc.font('Helvetica')
          .fontSize(12)
          .fillColor(COLORS.muted)
          .text(
            'This certificate is proudly presented to',
            certX + 30,
            315,
            {
              width: certWidth - 60,
              align: 'center'
            }
          );

        doc.font('Helvetica-Bold')
          .fontSize(24)
          .fillColor(COLORS.navy)
          .text(
            safeText(reportData.user.fullName),
            certX + 35,
            365,
            {
              width: certWidth - 70,
              align: 'center'
            }
          );

        doc.moveTo(pageWidth / 2 - 120, 410)
          .lineTo(pageWidth / 2 + 120, 410)
          .lineWidth(1)
          .strokeColor('#c4b5fd')
          .stroke();

        doc.font('Helvetica')
          .fontSize(11)
          .fillColor(COLORS.text)
          .text(
            'In recognition of outstanding commitment, dedication',
            certX + 40,
            445,
            {
              width: certWidth - 80,
              align: 'center'
            }
          );

        doc.text(
          'and active participation in Zetech University Catholic Action',
          certX + 40,
          465,
          {
            width: certWidth - 80,
            align: 'center'
          }
        );

        doc.font('Helvetica-Bold')
          .fontSize(12)
          .fillColor(COLORS.navy)
          .text(
            safeText(reportData.semester.title),
            certX + 35,
            510,
            {
              width: certWidth - 70,
              align: 'center'
            }
          );

        doc.roundedRect(
          pageWidth / 2 - 130,
          550,
          260,
          92,
          9
        ).fill(COLORS.lightPurple);

        doc.font('Helvetica-Bold')
          .fontSize(28)
          .fillColor(COLORS.purple)
          .text(
            `${rate}%`,
            pageWidth / 2 - 115,
            560,
            {
              width: 230,
              align: 'center',
              lineBreak: false
            }
          );

        doc.font('Helvetica-Bold')
          .fontSize(9)
          .fillColor(COLORS.navy)
          .text(
            'ATTENDANCE ACHIEVEMENT',
            pageWidth / 2 - 115,
            600,
            {
              width: 230,
              align: 'center',
              lineBreak: false
            }
          );

        doc.font('Helvetica')
          .fontSize(9)
          .fillColor(COLORS.muted)
          .text(
            `${reportData.stats.attendedMeetings} out of ${reportData.stats.totalMeetings} meetings attended`,
            certX + 30,
            670,
            {
              width: certWidth - 60,
              align: 'center'
            }
          );

        doc.font('Helvetica')
          .fontSize(9)
          .fillColor(COLORS.muted)
          .text(
            `Presented on ${formatLongDate(new Date())}`,
            certX + 30,
            695,
            {
              width: certWidth - 60,
              align: 'center'
            }
          );

        doc.font('Helvetica-Bold')
          .fontSize(10)
          .fillColor(COLORS.navy)
          .text(
            'ZUCA | Zetech University Catholic Action',
            certX + 30,
            735,
            {
              width: certWidth - 60,
              align: 'center'
            }
          );
      }

      // ==================== FOOTERS ON ALL PAGES ====================

      const pageRange = doc.bufferedPageRange();
      const totalPages = pageRange.count;

      for (let i = 0; i < totalPages; i++) {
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
      orderBy: {
        signTime: 'desc'
      }
    });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        jumuiaId: true,
        profileImage: true,
        phone: true
      }
    });

    // FIXED: Check for past exec roles and attended exec meetings
    const semesterEnd = new Date(semester.endDate);
    const wasExecutive = await prisma.executive.findFirst({
      where: { 
        userId, 
        assignedAt: { lte: semesterEnd } 
      }
    });

    const attendedExecMeeting = await prisma.attendanceEntry.findFirst({
      where: { 
        userId, 
        sheet: { isExecutiveOnly: true } 
      }
    });

    const isExecutive = !!(wasExecutive || attendedExecMeeting);

    const eligibleSheets = await prisma.attendanceSheet.findMany({
      where: {
        eventDate: {
          gte: new Date(semester.startDate),
          lte: new Date(semester.endDate)
        },
        OR: [
          {
            jumuiaId: null,
            isExecutiveOnly: false
          },
          {
            jumuiaId: user?.jumuiaId,
            isExecutiveOnly: false
          },
          ...(isExecutive
            ? [{ isExecutiveOnly: true }]
            : [])
        ]
      },
      select: {
        id: true,
        title: true,
        eventDate: true,
        eventTime: true,
        location: true
      },
      orderBy: {
        eventDate: 'asc'
      }
    });

    const attendedSheetIds = new Set(
      attendanceData.map(entry => entry.sheetId)
    );

    const allMeetings = eligibleSheets.map(sheet => {
      const entry = attendanceData.find(
        item => item.sheetId === sheet.id
      );

      return {
        ...sheet,
        attended: attendedSheetIds.has(sheet.id),
        signMethod: entry?.signMethod || 'N/A',
        signTime: entry?.signTime || null
      };
    });

    const reportData = await generateUserSemesterReport(
      userId,
      semester,
      allMeetings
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

    const pdfBuffer = await generatePDFReport(
      reportData,
      userObj
    );

    await sendSemesterReportEmailViaMailer(
      userObj,
      reportData,
      pdfBuffer,
      semester
    );

    console.log(`Semester report sent to ${userObj.email}`);

    return true;

  } catch (error) {
    console.error(
      `Error sending semester report to ${userId}:`,
      error
    );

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
      return {
        successCount: 0,
        failCount: 0,
        total: 0
      };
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
        batch.map(user =>
          sendSemesterReportEmail(user.id, semester)
        )
      );

      results.forEach(result => {
        if (
          result.status === 'fulfilled' &&
          result.value === true
        ) {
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

    return {
      successCount,
      failCount,
      total: users.length
    };

  } catch (error) {
    console.error('Error sending semester reports:', error);

    return {
      successCount: 0,
      failCount: 0,
      total: 0
    };
  }
}

// ==================== EXPORTS ====================

module.exports = {
  generateUserSemesterReport,
  generatePDFReport,
  sendSemesterReportEmail,
  sendSemesterReportsToAll
};