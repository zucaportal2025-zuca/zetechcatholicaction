const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const FRONTEND = `${process.env.NODE_ENV === 'production' ? 'https' : 'http'}://${process.env.DOMAIN || 'www.zetechcatholicaction.com'}`;
const KENYA_TZ = 'Africa/Nairobi';

const fmt = (n) => Number(n || 0).toLocaleString('en-KE');
const d = (dt) => dt ? new Date(dt).toLocaleDateString('en-KE', { timeZone: KENYA_TZ, weekday: 'short', day: 'numeric', month: 'short' }) : 'N/A';
const trunc = (s, n = 200) => !s ? '' : s.length > n ? s.slice(0, n) + '...' : s;
const shortLabel = (title) =>
  String(title || '').replace(/\bSEMESTER\b/gi, '').replace(/\s+/g, ' ').trim();

const MEMBER_TOOLS = [
  'getMyProfile', 'getMyAttendance', 'getMyAttendanceHistory', 'getMyContributions',
  'getMyPledges', 'getMyPayments', 'getMyUpcomingEvents', 'getTodayReadings',
  'getUpcomingMasses', 'getPastMasses', 'getMassProgram',
  'searchHymns', 'getHymnLyrics', 'getHymnByReference',
  'getMyMinutes', 'getMyTasks', 'getMyJumuia', 'getAnnouncements',
  'getMyBirthdayStatus', 'getMySemesterStatus', 'getMyTicker', 'getMyFeedback',
  'getMyPrayerFavorites', 'getMyNotificationCount', 'getMyBadges',
  'getExecutiveTeam', 'getGalleryHighlights', 'getYouTubeLatest','sendMassBooklet',
  'getUpcomingMeetings', 'getAttendanceLeaderboard', 'getMyDMsSummary',
  'getMyGames', 'getMyBlocked',
  'getSemesterReport'
];

const EXEC_TOOLS = [
  'getTreasurerSummary', 'getMyExecutiveRole', 'getMyJumuiaMembers',
  'getMySemesterMembers', 'getAttendanceOverview',
  'getTreasuryReport'
];

const ALL_TOOLS = [...MEMBER_TOOLS, ...EXEC_TOOLS];

function isExec(user) {
  if (!user) return false;
  const roles = ['admin', 'chairperson', 'secretary', 'treasurer', 'choir_moderator', 'media_moderator'];
  return user.role === 'admin' || roles.includes(user.specialRole);
}
function isTreasurer(user) {
  return user && (user.specialRole === 'treasurer' || user.role === 'admin');
}
function canViewTreasury(user) {
  return user && (
    user.role === 'admin' ||
    user.specialRole === 'treasurer' ||
    user.specialRole === 'secretary'
  );
}
function isJumuiaLeader(user) {
  return user && (user.specialRole === 'jumuia_leader' || user.role === 'admin');
}

async function runPersonalTool(name, args, identity) {
  if (!ALL_TOOLS.includes(name)) {
    return { message: `Unknown action: ${name}` };
  }

  if (EXEC_TOOLS.includes(name) && !isExec(identity.user)) {
    // getTreasuryReport has its own gate (admin / treasurer / secretary)
    if (name !== 'getTreasuryReport') {
      return { message: 'That information is only available to ZUCA executive members.' };
    }
  }

  const user = identity.user;
  if (!user) {
    return { message: 'Please link your account first by sending your membership number.' };
  }

  try {
    switch (name) {
      case 'getMyProfile': {
        const full = await prisma.user.findUnique({
          where: { id: user.id },
          include: {
            homeJumuia: { select: { name: true } },
            leadingJumuia: { select: { name: true } }
          }
        });
        const exec = await prisma.executive.findFirst({
          where: { userId: user.id, isActive: true },
          include: { position: { select: { title: true } } }
        });

        let lines = [
          '*Your Profile*',
          '',
          `Name: ${full.fullName}`,
          `Membership: ${full.membership_number || 'N/A'}`,
          `Jumuia: ${full.homeJumuia?.name || 'Not assigned'}`,
          `Email: ${full.email}`,
          `Phone: ${full.phone}`
        ];
        if (exec) lines.push(`Position: ${exec.position.title}`);
        if (full.admissionNumber) lines.push(`Admission: ${full.admissionNumber}`);
        if (full.leadingJumuia) lines.push(`Leading: ${full.leadingJumuia.name}`);
        lines.push('', `Portal: ${FRONTEND}/dashboard`);
        return { message: lines.join('\n') };
      }

      case 'getMyAttendance':
      case 'getMyAttendanceHistory': {
        try {
          // 1. Get the current active semester
          const semester = await prisma.schedule.findFirst({
            where: { isActiveSemester: true }
          });

          if (!semester) {
            return { message: 'There is no active semester right now.' };
          }

          // 2. Fetch the user's attendance
          const attendanceData = await prisma.attendanceEntry.findMany({
            where: {
              userId: user.id,
              signTime: {
                gte: new Date(semester.startDate),
                lte: new Date(semester.endDate)
              }
            },
            include: {
              sheet: { select: { id: true, title: true, eventDate: true, eventTime: true, location: true } }
            },
            orderBy: { signTime: 'desc' }
          });

          // 3. Check for executive meetings
          const semesterEnd = new Date(semester.endDate);
          const wasExecutive = await prisma.executive.findFirst({
            where: { userId: user.id, assignedAt: { lte: semesterEnd } }
          });
          const attendedExecMeeting = await prisma.attendanceEntry.findFirst({
            where: { userId: user.id, sheet: { isExecutiveOnly: true } }
          });
          const isExecutive = !!(wasExecutive || attendedExecMeeting);

          const eligibleSheets = await prisma.attendanceSheet.findMany({
            where: {
              eventDate: { gte: new Date(semester.startDate), lte: new Date(semester.endDate) },
              OR: [
                { jumuiaId: null, isExecutiveOnly: false },
                { jumuiaId: user.jumuiaId, isExecutiveOnly: false },
                ...(isExecutive ? [{ isExecutiveOnly: true }] : [])
              ]
            },
            select: { id: true, title: true, eventDate: true, eventTime: true, location: true },
            orderBy: { eventDate: 'asc' }
          });

          const attendedSheetIds = new Set(attendanceData.map(e => e.sheetId));
          const allMeetings = eligibleSheets.map(sheet => {
            const entry = attendanceData.find(item => item.sheetId === sheet.id);
            return {
              ...sheet,
              attended: attendedSheetIds.has(sheet.id),
              signMethod: entry?.signMethod || 'N/A',
              signTime: entry?.signTime || null
            };
          });

          // 4. Generate the PDF using the service
          const { generateUserSemesterReport, generatePDFReport } = require('../semesterReportService');
          
          const reportData = await generateUserSemesterReport(user.id, semester, allMeetings);
          if (!reportData) throw new Error('Could not generate report data');

          const pdfBuffer = await generatePDFReport(reportData, { ...user, profileImage: user.profileImage });

          // 5. Create the personalized filename
          const safeName = (reportData.user.fullName || 'Member').trim().replace(/[^a-zA-Z0-9\s]/g, '').replace(/\s+/g, ' ');
          const safeSemester = (semester.title || 'Semester').trim().replace(/[^a-zA-Z0-9\s]/g, '').replace(/\s+/g, ' ');
          const fileName = `${safeName} ${safeSemester} Report.pdf`;

          // 6. Build a quick text summary of their recent records
          let textSummary = `Here is your Attendance Record for *${semester.title}*.\n\n`;
          textSummary += `You attended *${reportData.stats.attendedMeetings}* out of *${reportData.stats.totalMeetings}* meetings (${reportData.stats.attendanceRate}%).\n\n`;

          if (attendanceData.length > 0) {
            textSummary += `*Your Recent Records:*\n`;
            // Show the last 5 meetings they actually attended
            attendanceData.slice(0, 5).forEach(entry => {
              const dateStr = entry.sheet.eventDate ? new Date(entry.sheet.eventDate).toLocaleDateString('en-KE', { day: 'numeric', month: 'short' }) : 'N/A';
              textSummary += `- ${dateStr}: ${entry.sheet.title}\n`;
            });
            if (attendanceData.length > 5) {
              textSummary += `...and ${attendanceData.length - 5} more in the attached PDF.\n`;
            }
          } else {
            textSummary += `You have no attendance recorded for this semester yet.\n`;
          }

          // 7. Return the document and the text summary to WhatsApp  
          return {
            message: textSummary,
            sendDocument: {
              buffer: pdfBuffer,
              fileName: fileName,
              mimetype: 'application/pdf'
            }
          };

        } catch (err) {
          console.error('WhatsApp Attendance Report error:', err);
          return { message: 'Sorry, I could not generate your attendance record right now. Please try again later.' };
        }
      }

     

      case 'getMyContributions': {
        const pledges = await prisma.pledge.findMany({
          where: { userId: user.id },
          include: { contributionType: { select: { title: true, amountRequired: true, deadline: true } } },
          orderBy: { createdAt: 'desc' }
        });

        if (!pledges.length) {
          return { message: `No contributions on record.\n\nPortal: ${FRONTEND}/contributions` };
        }

        const totalPaid = pledges.reduce((s, p) => s + (p.amountPaid || 0), 0);
        const totalPending = pledges.reduce((s, p) => s + (p.pendingAmount || 0), 0);

        let lines = ['*Your Contributions*', ''];
        pledges.slice(0, 6).forEach(p => {
          lines.push(`*${p.contributionType?.title || 'Campaign'}*`);
          lines.push(`Paid: KES ${fmt(p.amountPaid)} | Pending: KES ${fmt(p.pendingAmount)}`);
          lines.push(`Status: ${p.status}`);
          lines.push('');
        });
        lines.push(`*Total Paid:* KES ${fmt(totalPaid)}`);
        if (totalPending > 0) lines.push(`*Pending:* KES ${fmt(totalPending)}`);
        lines.push('', `Portal: ${FRONTEND}/contributions`);
        return { message: lines.join('\n') };
      }

      case 'getMyPledges': {
        const pledges = await prisma.pledge.findMany({
          where: { userId: user.id, pendingAmount: { gt: 0 } },
          include: { contributionType: { select: { title: true, deadline: true } } },
          orderBy: { createdAt: 'desc' }
        });

        if (!pledges.length) return { message: 'You have no pending pledges. All commitments are settled.' };

        let lines = ['*Pending Pledges*', ''];
        pledges.forEach(p => {
          lines.push(`*${p.contributionType?.title}*`);
          lines.push(`Amount remaining: KES ${fmt(p.pendingAmount)}`);
          if (p.contributionType?.deadline) lines.push(`Deadline: ${d(p.contributionType.deadline)}`);
          lines.push('');
        });
        return { message: lines.join('\n') };
      }

      case 'getMyPayments': {
        const payments = await prisma.payment.findMany({
          where: { userId: user.id },
          orderBy: { createdAt: 'desc' },
          take: 10
        });

        if (!payments.length) return { message: 'No payments on record yet.' };

        let lines = ['*Recent Payments*', ''];
        payments.forEach(p => {
          lines.push(`KES ${fmt(p.amount)} - ${p.status}`);
          lines.push(`Date: ${d(p.createdAt)}${p.mpesaReceiptNumber ? ` | Receipt: ${p.mpesaReceiptNumber}` : ''}`);
          lines.push('');
        });
        return { message: lines.join('\n') };
      }

      case 'getMyUpcomingEvents': {
        const events = await prisma.scheduleEvent.findMany({
          where: { eventDate: { gte: new Date() }, schedule: { isPublished: true } },
          include: { schedule: { select: { title: true } } },
          orderBy: { eventDate: 'asc' },
          take: 6
        });

        if (!events.length) return { message: 'No upcoming events scheduled.' };

        let lines = ['*Upcoming Events*', ''];
        events.forEach(e => {
          lines.push(`*${e.title}*`);
          lines.push(`${d(e.eventDate)}${e.eventTime ? ' at ' + e.eventTime : ''}`);
          if (e.location) lines.push(`Location: ${e.location}`);
          lines.push('');
        });
        lines.push(`Portal: ${FRONTEND}/schedules`);
        return { message: lines.join('\n') };
      }

      case 'getTodayReadings': {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);

        const reading = await prisma.massReading.findFirst({
          where: { date: { gte: today, lt: tomorrow }, isPublished: true },
          include: { attachments: true }
        });

        if (!reading) {
          return { message: `No readings uploaded for today yet.\n\nPortal: ${FRONTEND}/mass-readings` };
        }

        let lines = [`*${reading.title}*`, reading.dateLabel, ''];
        if (reading.description) lines.push(trunc(reading.description, 300), '');
        if (reading.attachments?.length) lines.push(`Attachments: ${reading.attachments.length}`);
        lines.push('', `Full readings: ${FRONTEND}/mass-readings`);
        return { message: lines.join('\n') };
      }

      case 'getUpcomingMasses': {
        const masses = await prisma.massProgram.findMany({
          where: { date: { gte: new Date() } },
          include: {
            jumuia: { select: { name: true } },
            songs: { include: { song: { select: { title: true, reference: true } } } }
          },
          orderBy: { date: 'asc' },
          take: 5
        });

        if (!masses.length) return { message: 'No upcoming mass programs yet.' };

        let lines = ['*Upcoming Masses*', ''];
        masses.forEach(m => {
          lines.push(`*${d(m.date)}* - ${m.venue}`);
          if (m.jumuia?.name) lines.push(`Jumuia: ${m.jumuia.name}`);
          if (m.songs?.length) lines.push(`Songs planned: ${m.songs.length}`);
          lines.push('');
        });
        lines.push(`Portal: ${FRONTEND}/mass-programs`);
        return { message: lines.join('\n') };
      }


            case 'getPastMasses': {
        const masses = await prisma.massProgram.findMany({
          where: { date: { lt: new Date() } },
          include: { jumuia: { select: { name: true } } },
          orderBy: { date: 'desc' },
          take: 5
        });

        if (!masses.length) return { message: 'No past mass programs on record.' };

        const lines = ['*Past Mass Programs*', ''];
        masses.forEach(m => {
          lines.push(`*${d(m.date)}* - ${m.venue}`);
          if (m.jumuia?.name) lines.push(`Jumuia: ${m.jumuia.name}`);
          lines.push('');
        });
        lines.push('Ask "open [date] mass" to see songs.');
        return { message: lines.join('\n') };
      }

      case 'getMassProgram': {
        const query = String(args?.query || args?.date || args?.venue || '').trim();
        if (!query) return { message: 'Which mass program would you like to open? Give me a date or venue.' };

        const allMasses = await prisma.massProgram.findMany({
          include: {
            jumuia: { select: { name: true } },
            songs: { include: { song: { select: { title: true, reference: true, lyrics: true } } } }
          },
          orderBy: { date: 'desc' },
          take: 20
        });

        const q = query.toLowerCase();
        let match = allMasses.find(m =>
          d(m.date).toLowerCase().includes(q) ||
          m.venue.toLowerCase().includes(q) ||
          (m.jumuia?.name || '').toLowerCase().includes(q)
        );

        if (!match) {
          const asDate = new Date(query);
          if (!isNaN(asDate.getTime())) {
            const start = new Date(asDate); start.setHours(0, 0, 0, 0);
            const end = new Date(asDate); end.setHours(23, 59, 59, 999);
            match = allMasses.find(m => m.date >= start && m.date <= end);
          }
        }

        if (!match) return { message: `No mass program found matching "${query}".` };

        const lines = [
          `*Mass Program: ${d(match.date)}*`,
          `Venue: ${match.venue}`,
        ];
        if (match.jumuia?.name) lines.push(`Jumuia: ${match.jumuia.name}`);
        lines.push('');

        if (match.songs?.length) {
          lines.push('*Songs*');
          match.songs.forEach(s => {
            lines.push(`- ${s.type}: *${s.song.title}*${s.song.reference ? ` (${s.song.reference})` : ''}`);
          });
        } else {
          lines.push('No songs listed for this mass.');
        }

        lines.push('', `Full program: ${FRONTEND}/mass-programs`);
        return { message: lines.join('\n') };
      }

            case 'sendMassBooklet': {
        const { generateMassBooklet } = require('./booklet');
        const query = String(args?.query || args?.title || '').trim();
        if (!query) return { message: 'Which mass booklet? Give me a date, venue, or jumuia.' };

        try {
          const { buffer, fileName, program } = await generateMassBooklet(query);
          return {
            message:
          `Booklet for ${program.formattedDate || d(program.date)} (${program.venue || 'Mass'})\n\n` +
          `View the styled version online:\n` +
          `${FRONTEND}/mass-programs?program=${program.id}\n\n` +
          `Tap "Booklet with lyrics" for the full styled view.`,
            sendDocument: {
              buffer,
              fileName,
              mimetype: 'application/pdf'
            }
          };
        } catch (err) {
          return { message: err.message || 'Could not generate booklet.' };
        }
      }


           case 'getSemesterReport': {
  try {
    const allSemesters = await prisma.schedule.findMany({
      orderBy: { startDate: 'desc' },
      select: { id: true, title: true, startDate: true, endDate: true, isActiveSemester: true }
    });

    if (!allSemesters.length) {
      return { message: 'There is no semester on record yet.' };
    }

    let semester = null;
    const wanted = String(args?.semester || args?.query || '').trim().toLowerCase();

    const norm = (s) =>
      String(s || '').toLowerCase().replace(/[\s\-_]+/g, ' ').trim();

    if (wanted) {
      if (/^(this|current|the\s+current|the\s+one\s+now|now|active|the\s+active)(\s+semester)?$/.test(norm(wanted))) {
        semester = allSemesters.find(s => s.isActiveSemester) || null;
      } else if (/^(last|previous)(\s+semester)?$/.test(norm(wanted))) {
        const entries = await prisma.attendanceEntry.findMany({
          where: { userId: user.id },
          select: { signTime: true }
        });
        semester = allSemesters.find(s =>
          !s.isActiveSemester &&
          entries.some(a => a.signTime >= s.startDate && a.signTime <= s.endDate)
        ) || null;
      } else {
        const wantedNorm = norm(wanted);
        semester = allSemesters.find(s => {
          const titleNorm = norm(s.title);
          return titleNorm.includes(wantedNorm) || wantedNorm.includes(titleNorm);
        }) || null;
      }
    }

    if (!semester) {
      semester = allSemesters.find(s => s.isActiveSemester) || allSemesters[0];
    }

    const attendanceData = await prisma.attendanceEntry.findMany({
      where: {
        userId: user.id,
        signTime: { gte: new Date(semester.startDate), lte: new Date(semester.endDate) }
      },
      include: {
        sheet: { select: { id: true, title: true, eventDate: true, eventTime: true, location: true } }
      },
      orderBy: { signTime: 'desc' }
    });

    const semesterEnd = new Date(semester.endDate);
    const wasExecutive = await prisma.executive.findFirst({
      where: { userId: user.id, assignedAt: { lte: semesterEnd } }
    });
    const attendedExecMeeting = await prisma.attendanceEntry.findFirst({
      where: { userId: user.id, sheet: { isExecutiveOnly: true } }
    });
    const isExecutive = !!(wasExecutive || attendedExecMeeting);

    const eligibleSheets = await prisma.attendanceSheet.findMany({
      where: {
        eventDate: { gte: new Date(semester.startDate), lte: new Date(semester.endDate) },
        OR: [
          { jumuiaId: null, isExecutiveOnly: false },
          { jumuiaId: user.jumuiaId, isExecutiveOnly: false },
          ...(isExecutive ? [{ isExecutiveOnly: true }] : [])
        ]
      },
      select: { id: true, title: true, eventDate: true, eventTime: true, location: true },
      orderBy: { eventDate: 'asc' }
    });

    const attendedSheetIds = new Set(attendanceData.map(e => e.sheetId));
    const allMeetings = eligibleSheets.map(sheet => {
      const entry = attendanceData.find(item => item.sheetId === sheet.id);
      return {
        ...sheet,
        attended: attendedSheetIds.has(sheet.id),
        signMethod: entry?.signMethod || 'N/A',
        signTime: entry?.signTime || null
      };
    });

    const { generateUserSemesterReport, generatePDFReport } = require('../semesterReportService');
    const reportData = await generateUserSemesterReport(user.id, semester, allMeetings);
    if (!reportData) throw new Error('Could not generate report data');

    const pdfBuffer = await generatePDFReport(reportData, { ...user, profileImage: user.profileImage });

    const safeName = (reportData.user.fullName || 'Member').trim().replace(/[^a-zA-Z0-9\s]/g, '').replace(/\s+/g, ' ');
    const safeSemester = (semester.title || 'Semester').trim().replace(/[^a-zA-Z0-9\s]/g, '').replace(/\s+/g, ' ');
    const fileName = `${safeName} ${safeSemester} Report.pdf`;

    const firstName = (reportData.user.fullName || 'Member').split(' ')[0];
    let greeting = `Hello *${firstName}*, `;
    if (reportData.stats.attendanceRate >= 80) greeting += `you have done an excellent job this semester.\n\n`;
    else if (reportData.stats.attendanceRate >= 60) greeting += `great effort this semester. Keep it up.\n\n`;
    else greeting += `we hope you are doing well. Here is your update.\n\n`;

    let textSummary = greeting;
    textSummary += `Your attendance record for *${semester.title}* is ready.\n\n`;
    textSummary += `You attended *${reportData.stats.attendedMeetings}* out of *${reportData.stats.totalMeetings}* meetings, giving you an overall rate of *${reportData.stats.attendanceRate}%*.\n\n`;

    if (attendanceData.length > 0) {
      textSummary += `Here are your last 5 check-ins:\n`;
      attendanceData.slice(0, 5).forEach(entry => {
        const dateStr = entry.sheet.eventDate
          ? new Date(entry.sheet.eventDate).toLocaleDateString('en-KE', { day: 'numeric', month: 'short' })
          : 'N/A';
        textSummary += `- ${dateStr}: ${entry.sheet.title}\n`;
      });
      if (attendanceData.length > 5) {
        textSummary += `\n...and ${attendanceData.length - 5} more in the attached report.\n`;
      }
    } else {
      textSummary += `You do not have any attendance recorded for this semester yet. We look forward to seeing you soon.\n`;
    }

    const otherSemesters = [];
    for (const s of allSemesters) {
      if (s.id === semester.id) continue;
      const count = await prisma.attendanceEntry.count({
        where: {
          userId: user.id,
          signTime: { gte: new Date(s.startDate), lte: new Date(s.endDate) }
        }
      });
      if (count > 0) otherSemesters.push(s.title);
    }

    if (otherSemesters.length) {
      const listed = otherSemesters.slice(0, 4);
      const shortList = listed.map(shortLabel);
      textSummary += `\nOther semesters: *${shortList.join('*, *')}*`;
      if (otherSemesters.length > 4) textSummary += ` (+${otherSemesters.length - 4} more)`;
      textSummary += `\nReply e.g. "report ${shortList[0]}" to get one.\n`;
    }

    return {
      message: textSummary,
      sendDocument: {
        buffer: pdfBuffer,
        fileName: fileName,
        mimetype: 'application/pdf'
      }
    };

  } catch (err) {
    console.error('WhatsApp Report generation error:', err);
    return { message: 'Sorry, I could not generate your report right now. Please try again later.' };
  }
}

      case 'searchHymns': {
        const q = String(args?.query || '').trim();
        if (q.length < 2) return { message: 'Please provide a title or reference to search for.' };

        const songs = await prisma.song.findMany({
          where: {
            OR: [
              { title: { contains: q, mode: 'insensitive' } },
              { reference: { contains: q, mode: 'insensitive' } }
            ]
          },
          take: 10,
          orderBy: { title: 'asc' }
        });

        if (!songs.length) return { message: `No hymns match "${q}".` };

        let lines = [`*Hymns matching "${q}"*`, ''];
        songs.forEach((s, i) => {
          lines.push(`${i + 1}. ${s.title}${s.reference ? ` (${s.reference})` : ''}`);
        });
        lines.push('', 'Ask for lyrics by title to see the full text.');
        return { message: lines.join('\n') };
      }

      case 'getHymnLyrics': {
        const q = String(args?.query || '').trim();
        if (q.length < 2) return { message: 'Which hymn would you like the lyrics for?' };

        const song = await prisma.song.findFirst({
          where: {
            OR: [
              { title: { equals: q, mode: 'insensitive' } },
              { title: { contains: q, mode: 'insensitive' } },
              { reference: { contains: q, mode: 'insensitive' } }
            ]
          },
          orderBy: { title: 'asc' }
        });

        if (!song) return { message: `No hymn found for "${q}".` };

        const lyrics = (song.lyrics || '').replace(/<[^>]*>/g, '').trim();
        const preview = lyrics.slice(0, 1200);
        const more = lyrics.length > 1200;

        let lines = [`*${song.title}*${song.reference ? ` (${song.reference})` : ''}`, '', preview];
        if (more) lines.push('', `Full lyrics: ${FRONTEND}/hymn/${encodeURIComponent(song.title)}`);
        return { message: lines.join('\n') };
      }

      case 'getHymnByReference': {
        const ref = String(args?.reference || '').trim();
        if (ref.length < 2) return { message: 'Please provide a hymn reference.' };

        const song = await prisma.song.findFirst({
          where: { reference: { contains: ref, mode: 'insensitive' } }
        });

        if (!song) return { message: `No hymn with reference "${ref}".` };
        return { message: `*${song.title}* (${song.reference})\n\n${FRONTEND}/hymn/${encodeURIComponent(song.title)}` };
      }

    case 'getMyMinutes': {
  const query = String(args?.title || args?.query || '').trim();
  const userJumuiaId = user.jumuiaId || null;

  const where = {
    OR: [
      { jumuiaId: userJumuiaId },
      { type: 'EXECUTIVE' }
    ]
  };

  if (query) {
    where.OR = [
      { title: { contains: query, mode: 'insensitive' } },
      { jumuiaId: userJumuiaId },
      { type: 'EXECUTIVE' }
    ];
    where.title = { contains: query, mode: 'insensitive' };
  }

  const minutes = await prisma.meetingMinutes.findMany({
    where,
    orderBy: { meetingDate: 'desc' },
    take: query ? 1 : 5
  });

  if (!minutes.length) {
    return { message: query
      ? `No minutes found matching "${query}".`
      : 'No meeting minutes available for you yet.' };
  }

  if (query) {
    const m = minutes[0];
    let lines = [
      `*${m.title}*`,
      `Date: ${d(m.meetingDate)}`,
      `Type: ${m.type}`,
      `Venue: ${m.venue || 'N/A'}`
    ];
    if (m.preliminaries) lines.push('', '*Preliminaries*', trunc(m.preliminaries, 500));
    if (m.agenda) {
      const agenda = Array.isArray(m.agenda) ? m.agenda : [];
      if (agenda.length) {
        lines.push('', '*Agenda*');
        agenda.forEach((a, i) => lines.push(`${i + 1}. ${typeof a === 'string' ? a : (a.title || JSON.stringify(a))}`));
      }
    }
    if (m.sections) {
      const sections = Array.isArray(m.sections) ? m.sections : [];
      if (sections.length) {
        lines.push('', '*Discussions*');
        sections.forEach(s => {
          if (s.title) lines.push(`- ${s.title}`);
          if (s.content) lines.push(`  ${trunc(s.content, 400)}`);
        });
      }
    }
    if (m.aob) {
      const aob = Array.isArray(m.aob) ? m.aob : [];
      if (aob.length) {
        lines.push('', '*AOB*');
        aob.forEach(a => lines.push(`- ${typeof a === 'string' ? a : (a.title || JSON.stringify(a))}`));
      }
    }
    if (m.adjournment) lines.push('', '*Adjournment*', trunc(m.adjournment, 300));
    lines.push('', `Full view: ${FRONTEND}/minutes`);
    return { message: lines.join('\n') };
  }

  let lines = ['*Recent Meeting Minutes*', ''];
  minutes.forEach(m => {
    lines.push(`*${m.title}*`);
    lines.push(`${d(m.meetingDate)} | Type: ${m.type}`);
    lines.push('');
  });
  lines.push(`Ask "open minutes for [title]" to read one.`);
  lines.push(`Portal: ${FRONTEND}/minutes`);
  return { message: lines.join('\n') };
}
      

      case 'getMyJumuia': {
        const full = await prisma.user.findUnique({
          where: { id: user.id },
          include: { homeJumuia: true, leadingJumuia: true }
        });

        let lines = [];
        if (full.homeJumuia) {
          lines.push('*Your Home Jumuia*');
          lines.push(full.homeJumuia.name);
          if (full.homeJumuia.whatsappLink) lines.push(`WhatsApp: ${full.homeJumuia.whatsappLink}`);
        }
        if (full.leadingJumuia) {
          if (lines.length) lines.push('');
          lines.push('*You Lead*');
          lines.push(full.leadingJumuia.name);
        }
        if (!lines.length) lines.push('You have not been assigned to a jumuia yet.');
        lines.push('', `Portal: ${FRONTEND}/join-jumuia`);
        return { message: lines.join('\n') };
      }

      case 'getAnnouncements': {
        const q = String(args?.query || args?.search || '').trim();
        const limit = Math.min(parseInt(args?.limit) || 5, 10);
        const where = {
          published: true,
          OR: [{ jumuiaId: null }, { jumuiaId: user.jumuiaId }]
        };

        if (q) {
          where.AND = [{
            OR: [
              { title: { contains: q, mode: 'insensitive' } },
              { content: { contains: q, mode: 'insensitive' } }
            ]
          }];
        }

        const items = await prisma.announcement.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: limit
        });

        if (!items.length) {
          return { message: q ? `No announcements matching "${q}".` : 'No announcements right now.' };
        }

        let lines = [q ? `*Announcements matching "${q}"*` : '*Latest Announcements*', ''];
        items.forEach(a => {
          lines.push(`*${a.title}*`);
          lines.push(trunc(a.content, 800));
          lines.push('');
        });
        lines.push(`Portal: ${FRONTEND}/dashboard`);
        return { message: lines.join('\n') };
      }

      case 'getMyBirthdayStatus': {
        const b = await prisma.user.findUnique({
          where: { id: user.id },
          select: { birthDate: true, birthdayOptIn: true }
        });

        if (!b?.birthDate) {
          return { message: `No birthday set on your profile.\n\nUpdate it: ${FRONTEND}/profile` };
        }

        const bd = new Date(b.birthDate);
        const now = new Date();
        const next = new Date(now.getFullYear(), bd.getMonth(), bd.getDate());
        if (next < now) next.setFullYear(next.getFullYear() + 1);
        const days = Math.ceil((next - now) / (1000 * 60 * 60 * 24));

        let lines = ['*Birthday Status*', ''];
        lines.push(`Birthday: ${d(b.birthDate)}`);
        if (days === 0) lines.push('Today is your birthday. Happy birthday.');
        else lines.push(`Next birthday in ${days} day(s).`);
        lines.push(`Auto-post: ${b.birthdayOptIn ? 'Enabled' : 'Disabled'}`);
        return { message: lines.join('\n') };
      }

      case 'getMySemesterStatus': {
        const membership = await prisma.semesterMembership.findFirst({
          where: { userId: user.id },
          include: { semester: { select: { title: true, startDate: true, endDate: true, isActiveSemester: true } } },
          orderBy: { registeredAt: 'desc' }
        });

        if (!membership) {
          return { message: `No semester registration on record.\n\nRegister: ${FRONTEND}/semester-registration` };
        }

        let lines = ['*Semester Status*', ''];
        lines.push(`Semester: ${membership.semester.title}`);
        lines.push(`Period: ${d(membership.semester.startDate)} to ${d(membership.semester.endDate)}`);
        lines.push(`Status: ${membership.status.toUpperCase()}`);
        lines.push(membership.semester.isActiveSemester ? 'This semester is active.' : 'This semester is not active.');
        return { message: lines.join('\n') };
      }

      case 'getMyTicker': {
        const now = new Date();
        const tickers = await prisma.ticker.findMany({
          where: {
            active: true,
            startAt: { lte: now },
            OR: [{ endAt: null }, { endAt: { gte: now } }],
            dismissals: { none: { userId: user.id } }
          },
          orderBy: { priority: 'asc' },
          take: 3
        });

        if (!tickers.length) return { message: 'No active notices for you right now.' };

        let lines = ['*Active Notices*', ''];
        tickers.forEach(t => {
          lines.push(`*${t.title || 'Notice'}*`);
          lines.push(trunc(t.text, 200));
          lines.push('');
        });
        return { message: lines.join('\n') };
      }

      case 'getMyFeedback': {
        const fb = await prisma.feedback.findMany({
          where: { userId: user.id },
          orderBy: { createdAt: 'desc' },
          take: 5
        });

        if (!fb.length) {
          return { message: `You have not submitted any feedback yet.\n\nSubmit: ${FRONTEND}/feedback` };
        }

        let lines = ['*Your Feedback History*', ''];
        fb.forEach(f => {
          lines.push(`*${f.subject}*`);
          lines.push(`Status: ${f.status} | Submitted: ${d(f.createdAt)}`);
          lines.push('');
        });
        return { message: lines.join('\n') };
      }

      case 'getMyPrayerFavorites': {
        const favs = await prisma.userFavorite.findMany({
          where: { userId: user.id },
          include: { prayer: { select: { title: true, category: true } } },
          orderBy: { createdAt: 'desc' },
          take: 8
        });

        if (!favs.length) {
          return { message: `No saved prayers yet.\n\nExplore: ${FRONTEND}/prayer` };
        }

        let lines = ['*Your Saved Prayers*', ''];
        favs.forEach(f => {
          lines.push(`${f.prayer.title} - ${f.prayer.category}`);
        });
        lines.push('', `Portal: ${FRONTEND}/prayer`);
        return { message: lines.join('\n') };
      }

      case 'getMyNotificationCount': {
        const count = await prisma.notification.count({
          where: { userId: user.id, read: false }
        });
        return { message: `You have ${count} unread notification(s).\n\nPortal: ${FRONTEND}/dashboard` };
      }

      case 'getMyBadges': {
        const [attendance, pledges, minutes] = await Promise.all([
          prisma.attendanceEntry.count({ where: { userId: user.id } }),
          prisma.pledge.count({ where: { userId: user.id, status: 'APPROVED' } }),
          prisma.meetingMinutesView.count({ where: { userId: user.id } })
        ]);

        let lines = ['*Your Activity Summary*', ''];
        lines.push(`Attendance sessions: ${attendance}`);
        lines.push(`Approved contributions: ${pledges}`);
        lines.push(`Meeting minutes read: ${minutes}`);
        return { message: lines.join('\n') };
      }

      case 'getExecutiveTeam': {
        const execs = await prisma.executive.findMany({
          where: { isActive: true },
          include: {
            user: { select: { fullName: true } },
            position: { select: { title: true, category: true, level: true } }
          },
          orderBy: { position: { level: 'asc' } }
        });

        if (!execs.length) return { message: 'Executive team has not yet been assigned.' };

        const grouped = {};
        execs.forEach(e => {
          const cat = e.position.category || 'other';
          if (!grouped[cat]) grouped[cat] = [];
          grouped[cat].push(e);
        });

        let lines = ['*ZUCA Executive Team*', ''];
        for (const [cat, list] of Object.entries(grouped)) {
          lines.push(`*${cat.toUpperCase()}*`);
          list.forEach(e => {
            lines.push(`${e.position.title}: ${e.user.fullName}`);
          });
          lines.push('');
        }
        lines.push(`Portal: ${FRONTEND}/executive`);
        return { message: lines.join('\n') };
      }

      case 'getGalleryHighlights': {
        const media = await prisma.media.findMany({
          where: { isPublic: true },
          orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
          take: 5,
          select: { title: true, type: true }
        });

        if (!media.length) {
          return { message: `No gallery items yet.\n\nPortal: ${FRONTEND}/gallery` };
        }

        let lines = ['*Gallery Highlights*', ''];
        media.forEach(m => {
          lines.push(`${m.title} (${m.type})`);
        });
        lines.push('', `Portal: ${FRONTEND}/gallery`);
        return { message: lines.join('\n') };
      }

      case 'getYouTubeLatest': {
        try {
          const r = await fetch(`${FRONTEND.replace(/\/$/, '')}/api/public/youtube-top?limit=3`);
          const data = await r.json();
          if (!data.success || !data.videos?.length) {
            return { message: `No videos available.\n\nPortal: ${FRONTEND}/youtube` };
          }
          let lines = ['*Latest from ZUCA/TUBE*', ''];
          data.videos.forEach(v => {
            lines.push(v.title);
          });
          lines.push('', `Portal: ${FRONTEND}/youtube`);
          return { message: lines.join('\n') };
        } catch (_) {
          return { message: `Portal: ${FRONTEND}/youtube` };
        }
      }

      case 'getUpcomingMeetings': {
        const events = await prisma.scheduleEvent.findMany({
          where: {
            eventDate: { gte: new Date() },
            schedule: { isPublished: true }
          },
          orderBy: { eventDate: 'asc' },
          take: 8
        });

        const filtered = events.filter(e =>
          /meeting|executive|jumuia|agm/i.test(e.title || '') ||
          /meeting|executive|jumuia/i.test(e.groupName || '')
        );

        if (!filtered.length) return { message: 'No upcoming meetings in the schedule.' };

        let lines = ['*Upcoming Meetings*', ''];
        filtered.forEach(m => {
          lines.push(`*${m.title}*`);
          lines.push(`${d(m.eventDate)}${m.eventTime ? ' at ' + m.eventTime : ''}`);
          if (m.location) lines.push(`Location: ${m.location}`);
          lines.push('');
        });
        lines.push(`Portal: ${FRONTEND}/schedules`);
        return { message: lines.join('\n') };
      }

      case 'getAttendanceLeaderboard': {
        const entries = await prisma.attendanceEntry.groupBy({
          by: ['userId'],
          _count: { id: true },
          where: { userId: { not: null } },
          orderBy: { _count: { id: 'desc' } },
          take: 10
        });

        if (!entries.length) return { message: 'No attendance data available yet.' };

        const ids = entries.map(e => e.userId).filter(Boolean);
        const users = await prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, fullName: true }
        });
        const map = Object.fromEntries(users.map(u => [u.id, u]));

        let lines = ['*Top Attendance*', ''];
        entries.forEach((e, i) => {
          const u = map[e.userId];
          if (!u) return;
          const isMe = e.userId === user.id ? ' (you)' : '';
          lines.push(`${i + 1}. ${u.fullName} - ${e._count.id} sessions${isMe}`);
        });
        return { message: lines.join('\n') };
      }

      case 'getMyDMsSummary': {
        const convos = await prisma.conversation.findMany({
          where: { OR: [{ participant1Id: user.id }, { participant2Id: user.id }] },
          orderBy: { lastMessageAt: 'desc' },
          take: 5
        });

        if (!convos.length) {
          return { message: `No messages yet.\n\nPortal: ${FRONTEND}/messenger` };
        }

        const unread = await prisma.directMessage.count({
          where: {
            conversationId: { in: convos.map(c => c.id) },
            senderId: { not: user.id },
            isRead: false,
            isDeleted: false
          }
        });

        let lines = ['*Messages Summary*', ''];
        lines.push(`Active conversations: ${convos.length}`);
        lines.push(`Unread messages: ${unread}`);
        lines.push('', `Portal: ${FRONTEND}/messenger`);
        return { message: lines.join('\n') };
      }

      case 'getMyGames': {
        const invites = await prisma.gameInvite.count({
          where: { toUserId: user.id, status: 'pending' }
        });
        const active = await prisma.gameSession.count({
          where: {
            OR: [{ player1Id: user.id }, { player2Id: user.id }],
            status: { in: ['waiting', 'active'] }
          }
        });

        if (!invites && !active) {
          return { message: `No pending games.\n\nPortal: ${FRONTEND}/games` };
        }

        let lines = ['*Your Games*', ''];
        if (invites) lines.push(`Pending invites: ${invites}`);
        if (active) lines.push(`Active games: ${active}`);
        lines.push('', `Portal: ${FRONTEND}/games`);
        return { message: lines.join('\n') };
      }

      case 'getMyBlocked': {
        const blocked = await prisma.blockedDMUser.findMany({
          where: { blockerId: user.id },
          include: { blocked: { select: { fullName: true } } }
        });

        if (!blocked.length) return { message: 'You have not blocked anyone.' };

        let lines = ['*Blocked Users*', ''];
        blocked.forEach(b => {
          lines.push(b.blocked.fullName);
        });
        return { message: lines.join('\n') };
      }

      case 'getMyExecutiveRole': {
        const exec = await prisma.executive.findFirst({
          where: { userId: user.id, isActive: true },
          include: { position: true }
        });

        if (!exec) return { message: 'You do not currently hold an executive position.' };

        let lines = ['*Your Executive Role*', ''];
        lines.push(`Position: ${exec.position.title}`);
        lines.push(`Category: ${exec.position.category}`);
        lines.push(`Level: ${exec.position.level}`);
        if (exec.position.description) lines.push('', exec.position.description);
        lines.push('', `Portal: ${FRONTEND}/executive`);
        return { message: lines.join('\n') };
      }

      case 'getMyJumuiaMembers': {
        if (!isJumuiaLeader(user) && !isExec(user)) {
          return { message: 'Only jumuia leaders can view member lists.' };
        }

        const targetJumuia = user.assignedJumuiaId || user.jumuiaId;
        if (!targetJumuia) return { message: 'You are not assigned to a jumuia.' };

        const j = await prisma.jumuia.findUnique({
          where: { id: targetJumuia },
          include: { members: { select: { fullName: true, membership_number: true } } }
        });

        if (!j) return { message: 'Jumuia not found.' };

        let lines = [`*${j.name}*`, '', `Members: ${j.members.length}`, ''];
        j.members.slice(0, 15).forEach(m => {
          lines.push(`${m.fullName} (${m.membership_number || 'N/A'})`);
        });
        if (j.members.length > 15) lines.push(`... and ${j.members.length - 15} more`);
        lines.push('', `Portal: ${FRONTEND}/jumuia/${j.code}`);
        return { message: lines.join('\n') };
      }

      case 'getMySemesterMembers': {
        if (!isExec(user)) return { message: 'Executive-only view.' };

        const latest = await prisma.schedule.findFirst({
          where: { isActiveSemester: true },
          select: { id: true, title: true }
        });

        if (!latest) return { message: 'No active semester.' };

        const count = await prisma.semesterMembership.count({
          where: { semesterId: latest.id, status: 'active' }
        });

        return { message: `*${latest.title}*\n\nActive members registered: ${count}` };
      }

      case 'getAttendanceOverview': {
        if (!isExec(user)) return { message: 'Executive-only view.' };

        const sheets = await prisma.attendanceSheet.findMany({
          where: { isActive: true },
          include: { _count: { select: { entries: true } } },
          orderBy: { eventDate: 'desc' },
          take: 5
        });

        if (!sheets.length) return { message: 'No active attendance sheets.' };

        let lines = ['*Active Attendance Sheets*', ''];
        sheets.forEach(s => {
          lines.push(`*${s.title}*`);
          lines.push(`${d(s.eventDate)} | ${s._count.entries} checked in`);
          lines.push('');
        });
        lines.push(`Portal: ${FRONTEND}/admin/attendance`);
        return { message: lines.join('\n') };
      }

      case 'getTreasurerSummary': {
        if (!isTreasurer(user)) return { message: 'Treasurer-only view.' };

        const semester = await prisma.schedule.findFirst({
          where: { isActiveSemester: true },
          select: { id: true, title: true }
        });

        if (!semester) return { message: 'No active semester.' };

        const [income, expense, pledges, payments] = await Promise.all([
          prisma.treasurerTransaction.aggregate({
            where: { semesterId: semester.id, type: 'INCOME', deletedAt: null },
            _sum: { amount: true }
          }),
          prisma.treasurerTransaction.aggregate({
            where: { semesterId: semester.id, type: 'EXPENSE', deletedAt: null },
            _sum: { amount: true }
          }),
          prisma.pledge.aggregate({
            where: { contributionType: { semesterId: semester.id } },
            _sum: { amountPaid: true, pendingAmount: true }
          }),
          prisma.payment.count({
            where: { status: 'SUCCESS', contributionType: { semesterId: semester.id } }
          })
        ]);

        const totalIncome = income._sum.amount || 0;
        const totalExpense = expense._sum.amount || 0;

        let lines = ['*Treasurer Summary*', '', `Semester: ${semester.title}`, ''];
        lines.push(`Income: KES ${fmt(totalIncome)}`);
        lines.push(`Expenses: KES ${fmt(totalExpense)}`);
        lines.push(`Balance: KES ${fmt(totalIncome - totalExpense)}`);
        lines.push('');
        lines.push(`Pledges paid: KES ${fmt(pledges._sum.amountPaid)}`);
        lines.push(`Pledges pending: KES ${fmt(pledges._sum.pendingAmount)}`);
        lines.push(`Successful payments: ${payments}`);
        lines.push('', `Portal: ${FRONTEND}/treasurer`);
        return { message: lines.join('\n') };
      }

      case 'getTreasuryReport': {
        console.log('[getTreasuryReport] user:', user.id, '| role:', user.role, '| specialRole:', user.specialRole, '| fullName:', user.fullName);
        if (!canViewTreasury(user)) {
          return { message: 'Treasury reports are only available to the treasurer, secretary, and admin.' };
        }

        const allSemesters = await prisma.schedule.findMany({
          orderBy: { startDate: 'desc' },
          select: {
            id: true, title: true, startDate: true, endDate: true,
            isActiveSemester: true, treasuryClosedAt: true, treasuryReopenCount: true
          }
        });
        if (!allSemesters.length) return { message: 'No semester on record yet.' };

        const wanted = String(args?.semester || args?.query || '').trim();
        const norm = (s) => String(s || '')
          .toLowerCase()
          .replace(/[\s\-_]+/g, ' ')
          .replace(/\bjan\b/g, 'january').replace(/\bfeb\b/g, 'february')
          .replace(/\bmar\b/g, 'march').replace(/\bapr\b/g, 'april')
          .replace(/\bjun\b/g, 'june').replace(/\bjul\b/g, 'july')
          .replace(/\baug\b/g, 'august').replace(/\bsept?\b/g, 'september')
          .replace(/\boct\b/g, 'october').replace(/\bnov\b/g, 'november')
          .replace(/\bdec\b/g, 'december')
          .trim();

        // Token-based match: ignore years and the word "semester".
        // "may august semester" should match "MAY - AUGUST 2026 SEMESTER".
        const tokens = (s) => norm(s)
          .split(' ')
          .filter((t) => t && t !== 'semester' && !/^\d{4}$/.test(t));

        let semester = null;
        if (wanted) {
          const lw = wanted.trim().toLowerCase();
          // "this / current / the current one / now / active" → active semester
          if (/^(this|current|the\s+current|the\s+current\s+one|the\s+one\s+now|now|active|the\s+active)(\s+semester)?$/i.test(lw)) {
            semester = allSemesters.find((s) => s.isActiveSemester) || null;
          }
          // "last / previous" → most recent inactive semester
          else if (/^(last|previous)(\s+semester)?$/i.test(lw)) {
            semester = allSemesters.find((s) => !s.isActiveSemester) || null;
          } else {
            const wantedTokens = tokens(wanted);
            if (wantedTokens.length) {
              // Score each semester by how many wanted tokens it contains
              let best = null;
              let bestScore = 0;
              for (const s of allSemesters) {
                const titleTokens = tokens(s.title);
                const score = wantedTokens.filter((t) => titleTokens.includes(t)).length;
                // Require ALL wanted tokens to be present to avoid partial matches
                if (score === wantedTokens.length && score > bestScore) {
                  best = s;
                  bestScore = score;
                }
              }
              semester = best;
            }
          }
        }

        // If the user asked for a specific semester and we couldn't find it,
        // DON'T silently fall back to the active one — tell them.
        if (!semester) {
          const lw = wanted.trim().toLowerCase();
          const isAlias = /^(this|current|the\s+current|the\s+current\s+one|the\s+one\s+now|now|active|the\s+active|last|previous)(\s+semester)?$/i.test(lw);
          if (wanted && !isAlias) {
            const avail = allSemesters.map((s) => `- ${s.title}`).join('\n');
            return {
              message: `I couldn't find a semester matching "${wanted}".\n\nAvailable semesters:\n${avail}\n\nTry "Treasury report for <exact semester name>".`
            };
          }
          semester = allSemesters.find((s) => s.isActiveSemester) || allSemesters[0];
        }

        const { buildSemesterReport } = require('../treasuryReportService');
        const { generateTreasuryReportPDF } = require('../treasuryReportPDF');

        const report = await buildSemesterReport(prisma, semester.id);
        if (!report) return { message: 'Could not build the treasury report.' };

        const pdfBuffer = await generateTreasuryReportPDF(report, { semester });

        const safeSem = (semester.title || 'Semester').trim()
          .replace(/[^a-zA-Z0-9\s]/g, '').replace(/\s+/g, ' ');
        const fileName = `ZUCA Treasury Report ${safeSem}.pdf`;

        const b = report.balances || {};
        let lines = [`*ZUCA TREASURY REPORT FOR: — ${semester.title}*`, ''];
        lines.push(`Opening: KES ${fmt(b.opening)}`);
        lines.push(`Total In: KES ${fmt(b.totalIn)}`);
        lines.push(`Total Out: KES ${fmt(b.totalOut)}`);
        lines.push(`Balance: KES ${fmt(b.closing)}`);
        lines.push('');
        lines.push(`*${report.transactionCount}* transactions inclusive of *${report.projects?.length || 0}* ${report.projects?.length === 1 ? 'project' : 'projects'}.`);
        if (semester.treasuryClosedAt) {
          lines.push('');
          lines.push(`_Treasury closed${semester.treasuryReopenCount ? ` (reopened ${semester.treasuryReopenCount}x)` : ''}._`);
        }

        return {
          message: lines.join('\n'),
          sendDocument: {
            buffer: pdfBuffer,
            fileName,
            mimetype: 'application/pdf'
          }
        };
      }

      default:
        return { message: `Unknown action: ${name}` };
    }
  } catch (e) {
    console.error(`tool error [${name}]:`, e.message);
    return { message: `Could not fetch that right now. Please try again or visit ${FRONTEND}/dashboard` };
  }
}

module.exports = { runPersonalTool, ALL_TOOLS, MEMBER_TOOLS, EXEC_TOOLS };