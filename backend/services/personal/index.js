const { resolveIdentity, completeLinking, gateMessage, isLinking, cancelLinking } = require('./identity');
const { getMemory, saveMemory, clearMemory } = require('./memory');
const { buildDMPrompt, chooseModel, getModelCandidates } = require('./prompt');
const { runPersonalTool } = require('./tools');
const { chatWithGroq } = require('../deepseek/deepseekClient');
const { orgpolicy } = require('googleapis/build/src/apis/orgpolicy');


function detectForcedTool(text) {
  const t = String(text || '').toLowerCase();

  // Match treasury/treasurer and common typos: teasury, treasry, treasur, tresury, etc.
  const TREAS = '(?:treasu?r(?:er|y)?|teasu?r(?:er|y)?|tresu?r(?:er|y)?)';
  const treasuryMatch =
    text.match(new RegExp(`(?:send|give|show|download|get|fetch)?\\s*(?:me\\s+)?(?:the\\s+)?(?:my\\s+)?${TREAS}\\s+(?:report|summary|statement|pdf)(?:\\s+(?:for|of)?\\s*(.+))?`, 'i')) ||
    text.match(new RegExp(`${TREAS}\\s+(?:report|summary|statement|pdf)(?:\\s+(?:for|of)?\\s*(.+))?`, 'i'));
  if (treasuryMatch) {
    const sem = (treasuryMatch[1] || '').trim().replace(/["'*]/g, '');
    return { name: 'getTreasuryReport', args: sem ? { semester: sem } : {} };
  }

  const looksLikeReport =
    /\b(semester|attendance)\b/i.test(t) &&
    /\b(report|pdf|certificate|card)\b/i.test(t) &&
    !/treas|teas|tres/i.test(t); // never let a treasury-shaped message fall through to the attendance report

  const asksForAttendance =
    /\b(attendance|attend|nilikuwa|nimekuja)\b/i.test(t);

  const onlySemesterName =
    !looksLikeReport &&
    !asksForAttendance &&
    /^(?:send|give|get|show|download|fetch|for)?\s*(?:me\s+)?(?:the\s+)?(?:my\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december)[\s\-–—]*(january|february|march|april|may|june|july|august|september|october|november|december)?(?:\s+\d{4})?(?:\s+semester)?(?:\s+(?:report|pdf|card))?$/i.test(t.trim());

  if (looksLikeReport || asksForAttendance || onlySemesterName) {
    let sem = null;

    if (onlySemesterName) {
      sem = t
        .replace(/^(?:send|give|get|show|download|fetch)\s+(?:me\s+)?(?:the\s+)?(?:my\s+)?/i, '')
        .replace(/^for\s+/i, '')
        .trim();
    }

    if (!sem) {
      const beforeMatch = text.match(
        /^(?:my\s+)?(.+?)\s+(?:semester\s+)?(?:report|pdf|certificate|card|attendance)\s*$/i
      );
      if (beforeMatch) {
        sem = beforeMatch[1]
          .replace(/^(?:send|give|get|show|download|fetch)\s+(?:me\s+)?(?:the\s+)?(?:my\s+)?/i, '')
          .trim();
      }
    }

    if (!sem) {
      const forMatch = text.match(
        /\b(?:report|pdf|certificate|card|attendance|semester)\b[\s\S]*?\b(?:for|of|from|in)\b\s+(.+)$/i
      );
      if (forMatch) sem = forMatch[1];
    }

    if (!sem) {
      const afterMatch = text.match(
        /\b(?:report|pdf|certificate|card|attendance)\b\s+(.+)$/i
      );
      if (afterMatch) sem = afterMatch[1];
    }

    if (sem) {
      sem = sem
        .replace(/["'*]/g, '')
        .replace(/\b(report|pdf|card|certificate|please|now|semester)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
    }

    if (sem && /^(attendance|report|pdf|card|certificate|semester|my attendance|my report)$/i.test(sem.trim())) {
      sem = null;
    }

    if (sem && sem.length > 1 && !/^(report|pdf|card|certificate)$/i.test(sem)) {
      return { name: 'getSemesterReport', args: { semester: sem } };
    }
    return { name: 'getSemesterReport', args: {} };
  }

  if (/\breport\s+(card|certificate)\b/i.test(t)) {
    return { name: 'getSemesterReport', args: {} };
  }

  // Booklet request — checked first because it's specific
  const bookletMatch = text.match(/(?:send|give|show|get)\s+(?:me\s+)?(?:the\s+)?(?:mass\s+)?booklet(?:\s+(?:for|of|on)?\s*["']?(.+?)["']?\s*(?:mass|program)?)?$/i);
  // Also match "mass program for X" — no "booklet" word needed
const massProgramMatch = text.match(/(?:i\s+want|send|give|show|get)\s+(?:me\s+)?(?:the\s+)?(?:mass\s+)?program(?:\s+(?:for|of|on)?\s*["']?(.+?)["']?\s*(?:mass|program)?)?$/i);
if (massProgramMatch) {
  const query = (massProgramMatch[1] || '').trim().replace(/\*+/g, '').trim();
  if (query && query.length > 2) {
    return { name: 'sendMassBooklet', args: { query } };
  }
}

// Also match "I want mass program for X" (without leading "send")
const massProgramWantMatch = text.match(/(?:i\s+want|need)\s+(?:the\s+)?(?:mass\s+)?program\s+(?:for|of|on)\s+["']?(.+?)["']?$/i);
if (massProgramWantMatch) {
  const query = (massProgramWantMatch[1] || '').trim().replace(/\*+/g, '').trim();
  if (query && query.length > 2) {
    return { name: 'sendMassBooklet', args: { query } };
  }
}
  if (bookletMatch) {
    const query = (bookletMatch[1] || '').trim().replace(/\*+/g, '').trim();
    if (query && query.length > 2) {
      return { name: 'sendMassBooklet', args: { query } };
    }
    return { name: 'getPastMasses', args: {} };
  }

  // Also catch "booklet for X" without the leading "send/get"
  const bookletFor = text.match(/booklet\s+(?:for|of|on)\s+["']?(.+?)["']?$/i);
  if (bookletFor) {
    const query = (bookletFor[1] || '').trim().replace(/\*+/g, '').trim();
    if (query && query.length > 2) {
      return { name: 'sendMassBooklet', args: { query } };
    }
  }


  // Minutes — with title extraction
  const minutesMatch = text.match(/(?:open\s+)?minutes?\s+(?:for|of|about)\s+["']?(.+?)["']?$/i);
  if (minutesMatch) {
    const titleQuery = minutesMatch[1].trim().replace(/\*+/g, '').trim();
    return { name: 'getMyMinutes', args: { title: titleQuery } };
  }
  if (/\bminutes?\b/i.test(t) || /\bmeeting\s+(notes?|records?)\b/i.test(t)) {
    return { name: 'getMyMinutes', args: {} };
  }

  // Attendance (Now triggers the PDF generator)
  if (/\battend|mass(es)?\s+(did|i|have)|check\s*-?\s*in|nilikuwa|nimekuja\b/.test(t)) {
    return { name: 'getSemesterReport', args: {} };
  }

  // Contributions / pledges / payments
  if (/\bcontribution|pledge|nimelipa|payment|paid\b/.test(t)) {
    return { name: 'getMyContributions', args: {} };
  }

  // Profile / who am I
  if (/\b(profile|who\s+am\s+i|my\s+(details|info|account))\b/.test(t)) {
    return { name: 'getMyProfile', args: {} };
  }

  // My tasks
  if (/\b(task|action\s+item|assigned)\b/.test(t)) {
    return { name: 'getMyTasks', args: {} };
  }

    // Past masses
  if (/\b(past|previous|old|earlier)\s+(mass|masses|program|programs?)\b/i.test(t) ||
      /\b(mass|masses|program)\s+(past|previous)\b/i.test(t)) {
    return { name: 'getPastMasses', args: {} };
  }

  // Open specific mass program
  const massMatch = text.match(/(?:open|show)\s+(?:the\s+)?(?:mass\s+)?(?:program\s+)?(?:for|on|of)?\s*["']?(.+?)["']?\s*(?:mass|program)?$/i);
  if (massMatch && /\bmass|program\b/i.test(text)) {
    return { name: 'getMassProgram', args: { query: massMatch[1].trim().replace(/\*+/g, '') } };
  }

  // Semester
  if (/\bsemester|registration\b/.test(t)) {
    return { name: 'getMySemesterStatus', args: {} };
  }

  // Notifications
  if (/\bnotification|unread\b/.test(t)) {
    return { name: 'getMyNotificationCount', args: {} };
  }

  // Upcoming masses / events
  if (/\b(upcoming|next)\s+(mass|event|meeting|program)\b/.test(t)) {
    return { name: 'getUpcomingMasses', args: {} };
  }

  // Today's readings
  if (/\b(today'?s?\s+readings?|mass\s+readings?)\b/.test(t)) {
    return { name: 'getTodayReadings', args: {} };
  }

  // Announcements
  if (/\bannouncement/.test(t)) {
    return { name: 'getAnnouncements', args: { limit: 5 } };
  }

   // Hymn lyrics — support BOTH "lyrics for X" and "X lyrics"
  const hymnMatch =
    t.match(/lyrics?\s+(?:for|of)?\s*["']?([a-z0-9\u00C0-\u024F\s]{3,60})["']?/i) ||
    t.match(/^["']?([a-z0-9\u00C0-\u024F\s]{3,60})["']?\s+lyrics?$/i);
  if (hymnMatch) {
    return { name: 'getHymnLyrics', args: { query: hymnMatch[1].trim() } };
  }

  // Hymn search
  if (/\b(search\s+hymns?|find\s+hymn)\b/.test(t)) {
    return { name: 'searchHymns', args: { query: text.replace(/.*(?:search|find)\s+hymns?\s*/i, '').trim() } };
  }

  // Jumuia
  if (/\bmy\s+jumuia|which\s+jumuia\b/.test(t)) {
    return { name: 'getMyJumuia', args: {} };
  }

  // Executive team
  if (/\bexecutive\s+team|who\s+is\s+the\s+(chair|secretary|treasurer)\b/.test(t)) {
    return { name: 'getExecutiveTeam', args: {} };
  }

  // Birthday
  if (/\bbirthday\b/.test(t)) {
    return { name: 'getMyBirthdayStatus', args: {} };
  }

  return null;
}

const seenMessages = new Map();
const SEEN_TTL_MS = 5 * 60 * 1000;

const userCooldown = new Map();
const COOLDOWN_MS = 1500;

setInterval(() => {
  const cutoff = Date.now() - SEEN_TTL_MS;
  for (const [k, ts] of seenMessages.entries()) {
    if (ts < cutoff) seenMessages.delete(k);
  }
  const cooldownCutoff = Date.now() - 60 * 1000;
  for (const [k, ts] of userCooldown.entries()) {
    if (ts < cooldownCutoff) userCooldown.delete(k);
  }
}, 60 * 1000).unref();

function isDuplicate(msgId) {
  if (!msgId) return false;
  if (seenMessages.has(msgId)) return true;
  seenMessages.set(msgId, Date.now());
  return false;
}

function isRateLimited(sender) {
  const last = userCooldown.get(sender) || 0;
  if (Date.now() - last < COOLDOWN_MS) return true;
  userCooldown.set(sender, Date.now());
  return false;
}

function stripMarkdown(text) {
  if (!text) return '';
  return String(text)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/\[(.+?)\]\((.+?)\)/g, '$1: $2')
    .replace(/^[-*]\s+/gm, '- ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanReply(text, fallback = 'How can I help you today?') {
  const cleaned = stripMarkdown(text);
  if (!cleaned || cleaned.length < 2) return fallback;
  return cleaned.slice(0, 3500);
}

function wantsPrivateData(text) {
  return /\b(my|mine|me|i)\b/i.test(text) && (
    /attend|contribution|pledge|payment|profile|membership|jumuia|task|minute|semester|notification|birthday|badge|dm|game|block|balance|owe/i.test(text)
  );
}

async function safeSend(bot, to, message) {
  if (!message || !message.trim()) return;
  try {
    await bot.sendToUser(to, message);
  } catch (err) {
    console.error('[personal] send failed:', err.message);
  }
}

async function safeTyping(bot, to) {
  try {
    await bot.sock?.sendPresenceUpdate('composing', to);
  } catch (_) {}
}

async function callAI(messages, userContext, mode) {
  const candidates = getModelCandidates(mode);
  let lastErr = null;

  for (const model of candidates) {
    try {
      const result = await chatWithGroq(messages, { ...userContext, preferredModel: model });
      if (result) return result;
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || '').toLowerCase();
      const retriable = msg.includes('rate') || msg.includes('429') || msg.includes('overload') || msg.includes('timeout');
      if (!retriable) break;
    }
  }

  if (lastErr) console.error('[personal] AI error:', lastErr.message);
  return null;
}

async function handlePersonalDM(bot, from, text, msg, sender) {
  if (isDuplicate(msg?.key?.id)) return;
  if (isRateLimited(sender)) return;

  const rawText = String(text || '').trim();
  if (/^(hey\s*(zuca|zp)\s*ai\s*here)/i.test(rawText) || /I can help you with anything/i.test(rawText)) {
    return;
  }

  try {
    await safeTyping(bot, from);

    const identity = await resolveIdentity(sender, msg?.pushName, bot.sock);

    if (identity.state === 'awaiting_membership') {
      const reply = await completeLinking(identity, text);
      clearMemory(from);
      return safeSend(bot, from, reply);
    }

    if (!identity.linked) {
      const trimmed = String(text || '').trim();
      if (!trimmed) return safeSend(bot, from, gateMessage());
      const looksLikeMembership = /^[A-Z0-9#\-\s]{3,20}$/i.test(trimmed) && /\d/.test(trimmed);
      if (looksLikeMembership) {
        const reply = await completeLinking(identity, trimmed);
        return safeSend(bot, from, reply);
      }
      return safeSend(bot, from, gateMessage());
    }

    const history = await getMemory(from);
    const mode = chooseModel(identity, text, history);

    const userContext = {
      source: 'whatsapp_dm',
      linked: true,
      user: identity.user,
      phone: identity.phone,
      pushName: identity.pushName
    };

    const forced = detectForcedTool(rawText);

    if (forced) {
      console.log('[personal] forced tool:', forced.name, forced.args);

      // Tell the user we're working on it if this is a slow report tool
      const slowTools = ['getTreasuryReport', 'getSemesterReport', 'sendMassBooklet'];
      let followUpTimer = null;
      if (slowTools.includes(forced.name)) {
        await safeSend(bot, from, 'Okay, chill kidogo i Work on in right now. This can take less than a minute.');
        followUpTimer = setTimeout(() => {
          safeSend(bot, from, 'I am still working on it not long now.').catch(() => {});
        }, 45000);
      }

      const toolResult = await runPersonalTool(forced.name, forced.args || {}, identity);
      if (followUpTimer) clearTimeout(followUpTimer);

      if (toolResult?.sendDocument) {
        const doc = toolResult.sendDocument;
        console.log('[personal] sending document:', doc.fileName, doc.mimetype, doc.buffer?.length);
        const caption = toolResult.message || 'Here is your document.';
        try {
          await bot.sendDocumentToUser(from, doc.buffer, doc.fileName, doc.mimetype, caption);
        } catch (err) {
          console.error('[personal] document send failed:', err.message);
          return safeSend(bot, from, 'Could not send that file right now. Please try again.');
        }
        await saveMemory(from, text, caption);
        return;
      }

      let forcedReply = toolResult?.message || 'I could not fetch that right now.';
      if (!forcedReply || forcedReply.trim().length < 2) {
        forcedReply = 'I could not find that information. Please check the portal for details.';
      }
      forcedReply = cleanReply(forcedReply);
      await saveMemory(from, text, forcedReply);
      return safeSend(bot, from, forcedReply);
    }

    const messages = buildDMPrompt(identity, history, text);

    let ai = await callAI(messages, userContext, mode);
    if (!ai) {
      return safeSend(bot, from, 'I could not process that right now. Please try again in a moment.');
    }

    let reply = ai.content || '';

    if (ai.action?.name) {
      const slowTools = ['getTreasuryReport', 'getSemesterReport', 'sendMassBooklet'];
      if (slowTools.includes(ai.action.name)) {
        await safeSend(bot, from, 'Okay, chill kidogo i Work on it right now. This can take less than a minute.');
      }

      const toolResult = await runPersonalTool(ai.action.name, ai.action.arguments || {}, identity);

      if (toolResult?.sendDocument) {
        const doc = toolResult.sendDocument;
        console.log('[personal] sending document:', doc.fileName, doc.mimetype, doc.buffer?.length);
        const caption = toolResult.message || 'Here is your document.';
        try {
          await bot.sendDocumentToUser(from, doc.buffer, doc.fileName, doc.mimetype, caption);
        } catch (err) {
          console.error('[personal] document send failed:', err.message);
          return safeSend(bot, from, 'Could not send that file right now. Please try again.');
        }
        await saveMemory(from, text, caption);
        return;
      } else if (toolResult?.message) {
        const followUp = [
          ...messages,
          { role: 'assistant', content: `[ACTION:${ai.action.name}]${JSON.stringify(ai.action.arguments || {})}[/ACTION]` },
          { role: 'user', content: `TOOL RESULT:\n${toolResult.message}\n\nNow reply to the user naturally using only these facts. Do not mention tools or the database. Do not invent anything.` }
        ];
        const rewritten = await callAI(followUp, userContext, mode);
        reply = rewritten?.content || toolResult.message;
      }
    }

    if (!reply || reply.trim().length < 2) {
      if (wantsPrivateData(text)) {
        reply = 'I did not find that data. Please check the portal: https://www.zetechcatholicaction.com/dashboard';
      } else {
        reply = 'Give me a few minutes i will get back to you.';
      }
    }

    reply = cleanReply(reply);
    await saveMemory(from, text, reply);
    await safeSend(bot, from, reply);

  } catch (err) {
    console.error('[personal] handler error:', err.message);
    try {
      await safeSend(bot, from, 'Something went wrong. Please try again.');
    } catch (_) {}
  }
}

async function handleLinkingCancel(sender, sock) {
  try {
    const identity = await resolveIdentity(sender, null, sock);
    if (identity.state === 'awaiting_membership') {
      cancelLinking(identity.phone);
      return true;
    }
  } catch (_) {}
  return false;
}

module.exports = { handlePersonalDM, handleLinkingCancel, detectForcedTool };