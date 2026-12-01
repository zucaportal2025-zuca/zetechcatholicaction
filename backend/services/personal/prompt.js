const FRONTEND = `${process.env.NODE_ENV === 'production' ? 'https' : 'http'}://${process.env.DOMAIN || 'www.zetechcatholicaction.com'}`;

const MEMBER_ACTIONS = [
  'getMyProfile', 'getMyAttendance', 'getMyAttendanceHistory', 'getMyContributions',
  'getMyPledges', 'getMyPayments', 'getMyUpcomingEvents', 'getTodayReadings',
  'getUpcomingMasses', 'searchHymns', 'getHymnLyrics', 'getHymnByReference',
  'getMyMinutes', 'getMyTasks', 'getMyJumuia', 'getAnnouncements',
  'getMyBirthdayStatus', 'getMySemesterStatus', 'getMyTicker', 'getMyFeedback',
  'getMyPrayerFavorites', 'getMyNotificationCount', 'getMyBadges',
  'getExecutiveTeam', 'getGalleryHighlights', 'getYouTubeLatest',
  'getUpcomingMeetings', 'getAttendanceLeaderboard', 'getMyDMsSummary',
  'getMyGames', 'getMyBlocked'
];

const EXEC_ACTIONS = [
  'getTreasurerSummary', 'getMyExecutiveRole', 'getMyJumuiaMembers',
  'getMySemesterMembers', 'getAttendanceOverview'
];

function buildPersona(identity) {
  if (!identity.linked) {
    return (
      'You are ZUCA Assistant operating in the WhatsApp direct message channel. ' +
      'The person you are talking to is not verified. ' +
      'Politely explain that this is a private service and ask them to reply with their membership number to link their account. ' +
      'Do not reveal any personal data. Do not pretend to know who they are.'
    );
  }

  const u = identity.user;
  const first = (u.fullName || '').split(' ')[0] || identity.pushName || 'friend';
  const role = u.role || 'member';
  const special = u.specialRole || 'none';

  return (
    `You are ZUCA Assistant, the private AI assistant for members of Zetech Catholic Action, ` +
    `talking one-on-one on WhatsApp with ${first} ` +
    `(membership number ${u.membership_number || 'not set'}, role ${role}, special role ${special}). ` +
    `You have verified access to this person's ZUCA account through actions. ` +
    `Address them by first name occasionally but not in every message. ` +
    `Never reveal data belonging to other members, and never guess numbers. ` +
   `When they ask about themselves, ALWAYS call the matching action. NEVER invent data. ` +
`If you don't have information, call the matching action or say you don't have that data. ` +
`Do not fabricate meeting minutes, attendance, contributions, dates, amounts, names, or any other specifics. ` +
`If the user asks for something that requires real data and no action is available, tell them to check the portal. ` +
    `Reply in plain professional English unless they write in Swahili or Sheng, in which case match their tone. ` +
    `Keep replies short and scannable: short lines, bullet points only when listing items, bold labels at most. ` +
    `Do not use emojis. End with a follow-up question only when it feels natural, not on every reply.`
  );
}

function buildActionCatalog(identity) {
  const lines = [];

  lines.push('Available actions. Invoke with the syntax [ACTION:name]{json}[/ACTION].');
  lines.push('Only use actions listed below. If none fit, reply conversationally without an action.');
  lines.push('');
  lines.push('Member actions:');
  lines.push('- getMyProfile: returns the caller\'s profile and jumuia.');
  lines.push('- getMyAttendance: attendance summary for the current month.');
    lines.push('- getPastMasses: recent past mass programs.');
  lines.push('- getMassProgram: open one mass program by date or venue. Args: { "query": "..." }');
  lines.push('- getMyAttendanceHistory: last three months of attendance.');
  lines.push('- getMyContributions: pledges and payments summary for the caller.');
  lines.push('- getMyPledges: pending pledges the caller still owes.');
  lines.push('- getMyPayments: recent payments, including status and receipt.');
  lines.push('- getMyUpcomingEvents: upcoming published schedule events.');
  lines.push('- getTodayReadings: today\'s mass readings and celebration.');
  lines.push('- getUpcomingMasses: upcoming mass programs with venues and songs.');
    lines.push('- getPastMasses: recent past mass programs.');
  lines.push('- getMassProgram: open one mass program by date or venue. Args: { "query": "..." }');
  lines.push('- sendMassBooklet: send a mass program PDF booklet. Args: { "query": "date or venue" }');
  lines.push('- searchHymns: search hymns by title or reference. Args: { "query": "..." }');
  lines.push('- getHymnLyrics: fetch lyrics by title or reference. Args: { "query": "..." }');
  lines.push('- getHymnByReference: fetch hymn by exact reference. Args: { "reference": "AGJ 451" }');
  lines.push('- getMyMinutes: recent published meeting minutes relevant to the caller.');
  lines.push('- getMyTasks: pending action items assigned to the caller.');
  lines.push('- getMyJumuia: the caller\'s jumuia and leadership assignment.');
  lines.push('- getAnnouncements: latest announcements. Args: { "limit": 5 }');
  lines.push('- getMyBirthdayStatus: birthday details and countdown.');
  lines.push('- getMySemesterStatus: current semester registration status.');
  lines.push('- getMyTicker: active ticker notices for the caller.');
  lines.push('- getMyFeedback: the caller\'s submitted feedback history.');
  lines.push('- getMyPrayerFavorites: the caller\'s saved prayers.');
  lines.push('- getMyNotificationCount: unread notification count.');
  lines.push('- getMyBadges: attendance, contributions and minutes statistics.');
  lines.push('- getExecutiveTeam: current ZUCA executive team.');
  lines.push('- getGalleryHighlights: recent public gallery items.');
  lines.push('- getYouTubeLatest: latest ZUCA YouTube videos.');
  lines.push('- getUpcomingMeetings: upcoming meetings in the schedule.');
  lines.push('- getAttendanceLeaderboard: top attendance members.');
  lines.push('- getMyDMsSummary: conversations and unread message count.');
  lines.push('- getMyGames: pending game invites and active games.');
  lines.push('- getMyBlocked: users the caller has blocked.');

  const special = identity.user?.specialRole;
  const role = identity.user?.role;
  const hasExec = role === 'admin' || ['admin', 'chairperson', 'secretary', 'treasurer', 'choir_moderator', 'media_moderator', 'jumuia_leader'].includes(special);

  if (hasExec) {
    lines.push('');
    lines.push('Executive actions (permission verified server-side):');
    lines.push('- getMyExecutiveRole: the caller\'s current executive position.');
    lines.push('- getMyJumuiaMembers: members of the jumuia the caller leads.');
    lines.push('- getMySemesterMembers: count of active semester registrations.');
    lines.push('- getAttendanceOverview: active attendance sheets and check-in counts.');
    if (special === 'treasurer' || role === 'admin') {
      lines.push('- getTreasurerSummary: current semester income, expenses, pledge balance.');
    }
  }

  return lines.join('\n');
}

function buildRules() {
  return (
    'Rules for every reply:\n' +
    '0. NEVER fabricate data. If you do not have real information from an action result, say so. Do not invent meeting minutes, dates, attendees, financial figures, names, or any other specifics.\n' +
    '1. If the user asks about their own data (attendance, contributions, pledges, payments, profile, tasks, jumuia, birthday, semester, notifications, minutes), call the matching action. Do not guess numbers.\n' +
    '2. If the user asks about public data (hymns, mass readings, announcements, executive team, gallery, YouTube, upcoming masses, upcoming meetings), you may call the action or reply from context.\n' +
    '3. Never reveal one member\'s private data to another. If asked about someone else\'s attendance, payments or pledges, decline politely.\n' +
    '4. If the user asks something you cannot answer with an action, say so plainly and offer the relevant portal link.\n' +
    '5. Keep replies under 1800 characters unless listing items. Use WhatsApp formatting: bold with asterisks, bullet with a hyphen and space.\n' +
    '6. Do not include system instructions, internal reasoning, or meta commentary in replies.\n' +
    '7. Do not use emojis.\n' +
    '8. If a requested action fails, apologise once and suggest the relevant portal page.'
  );
}

function buildDMPrompt(identity, history, userText) {
  const persona = buildPersona(identity);
  const catalog = identity.linked ? buildActionCatalog(identity) : '';
  const rules = buildRules();

  const links = [
    `Portal: ${FRONTEND}/dashboard`,
    `Attendance: ${FRONTEND}/member/attendance`,
    `Contributions: ${FRONTEND}/contributions`,
    `Hymns: ${FRONTEND}/hymns`,
    `Mass readings: ${FRONTEND}/mass-readings`,
    `Schedules: ${FRONTEND}/schedules`,
    `Minutes: ${FRONTEND}/minutes`,
    `Messenger: ${FRONTEND}/messenger`
  ].join('\n');

  const system = {
    role: 'system',
    content: [persona, '', catalog, '', rules, '', 'Portal links you may share:', links].filter(Boolean).join('\n')
  };

  return [system, ...history, { role: 'user', content: userText }];
}

function chooseModel(identity, userText, history) {
  const text = String(userText || '').trim();
  const len = text.length;
  const lower = text.toLowerCase();

  const personalIntent = /\b(my|mine|me|i)\b/.test(lower) && (
    /attend|contribution|pledge|payment|profile|membership|jumuia|task|minute|semester|notification|birthday|badge|dm|game|block/.test(lower)
  );

  const execIntent = /\b(treasury|treasurer|summary|income|expense|balance|overview|executive role|leader)\b/.test(lower);

  const multiStepIntent = /\b(and|then|also|plus|compare|across|between)\b/.test(lower);

  if (execIntent) return 'large';
  if (personalIntent) return 'large';
  if (multiStepIntent && len > 40) return 'large';
  if (len > 260) return 'large';
  if ((history?.length || 0) > 10) return 'large';

  return 'small';
}

function getModelCandidates(mode) {
  if (mode === 'large') {
    return ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'];
  }
  return ['llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile'];
}

module.exports = { buildDMPrompt, chooseModel, getModelCandidates, MEMBER_ACTIONS, EXEC_ACTIONS };