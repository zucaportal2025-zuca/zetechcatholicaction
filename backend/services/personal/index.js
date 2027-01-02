const { resolveIdentity, completeLinking, gateMessage, isLinking, cancelLinking } = require('./identity');
const { getMemory, saveMemory, clearMemory } = require('./memory');
const { buildDMPrompt, chooseModel, getModelCandidates, classifyIntent } = require('./prompt');
const { runPersonalTool } = require('./tools');
const { chatWithGroq } = require('../deepseek/deepseekClient');

// ---------------------------------------------------------------------------
// Intent gate for forced tools.
// A tool fires ONLY on a retrieval request:
//   retrieval verb + data topic, AND not a document/planning task.
// ---------------------------------------------------------------------------
const RETRIEVE_RE = /\b(show|send|give|get|fetch|download|check|view|see|open|display|what('s| is| are)|how much|how many|report|list|summar(y|ise)|status)\b/i;
const DOC_TASK_RE  = /\b(agenda|draft|write|prepare|plan|timetable|schedule|announcement|message|document|edit|revise|compose|meeting\s+agenda|help\s+me|i\s+need\s+(the\s+)?agenda)\b/i;

function isRetrievalRequest(t) {
  return RETRIEVE_RE.test(t) && !DOC_TASK_RE.test(t);
}

function detectForcedTool(text) {
  const t = String(text || '').trim();

  const NAV_INTENT = /\b(where\s+(can|do|is|to)|how\s+do\s+i\s+(see|check|find|get\s+to)|where\s+in\s+the\s+portal|which\s+page|what\s+page|portal\s+url|link\s+to)\b/i;
  if (NAV_INTENT.test(t)) return null;

  // Never force a data tool on a document/planning task.
  if (DOC_TASK_RE.test(t) && !/\b(report|pdf|booklet|statement)\b/i.test(t)) {
    return null;
  }

  // --- Treasury (already requires a report/summary/statement/pdf noun) ---
  const TREAS = '(?:teasu?r(?:er|y)?|tresu?r(?:er|y)?|treasu?r(?:er|y)?)';
  const treasuryMatch =
    text.match(new RegExp(`(?:send|give|show|download|get|fetch)?\\s*(?:me\\s+)?(?:the\\s+)?(?:my\\s+)?${TREAS}\\s+(?:report|summary|statement|pdf)(?:\\s+(?:for|of)?\\s*(.+))?`, 'i')) ||
    text.match(new RegExp(`${TREAS}\\s+(?:report|summary|statement|pdf)(?:\\s+(?:for|of)?\\s*(.+))?`, 'i'));
  if (treasuryMatch) {
    const sem = (treasuryMatch[1] || '').trim().replace(/["'*]/g, '');
    return { name: 'getTreasuryReport', args: sem ? { semester: sem } : {} };
  }

  // --- Attendance / semester report: require a retrieval verb + explicit ask ---
  const reportNoun = /\b(report|pdf|certificate|card|statement)\b/i.test(t);

  const firstPerson = /\b(my|mine|me|i)\b/i.test(t);
  const directAsk = /\b(show|send|give|get|fetch|download|check|view|see|display)\s+(me\b|the\b|my\b)/i.test(t);

  const attendanceAsk =
    /\b(attendance|attend)\b/i.test(t) &&
    (reportNoun || (RETRIEVE_RE.test(t) && (firstPerson || directAsk)));

  const semesterReportAsk =
    /\bsemester\b/i.test(t) && reportNoun && RETRIEVE_RE.test(t) && (firstPerson || directAsk);

  if (attendanceAsk || semesterReportAsk) {
    // Only accept a real month range or YYYY as the semester — never a stray word.
    const semMatch = t.match(
      /\b((?:january|february|march|april|may|june|july|august|september|october|november|december)[\s\-–—]*(?:(?:january|february|march|april|may|june|july|august|september|october|november|december))?(?:\s+\d{4})?(?:\s+semester)?)\b/i
    );
    const sem = semMatch ? semMatch[1].trim() : null;
    return { name: 'getSemesterReport', args: sem ? { semester: sem } : {} };
  }

  // --- Everything below only fires on a clear retrieval request ---
  if (!isRetrievalRequest(t)) return null;

  // Mass booklet / program
  const bookletMatch = text.match(/(?:send|give|show|get)\s+(?:me\s+)?(?:the\s+)?(?:mass\s+)?booklet(?:\s+(?:for|of|on)?\s*["']?(.+?)["']?\s*(?:mass|program)?)?$/i);
  if (bookletMatch) {
    const query = (bookletMatch[1] || '').trim().replace(/\*+/g, '').trim();
    return query && query.length > 2
      ? { name: 'sendMassBooklet', args: { query } }
      : { name: 'getPastMasses', args: {} };
  }

  const massProgramMatch = text.match(/(?:send|give|show|get)\s+(?:me\s+)?(?:the\s+)?(?:mass\s+)?program(?:\s+(?:for|of|on)?\s*["']?(.+?)["']?\s*(?:mass|program)?)?$/i);
  if (massProgramMatch) {
    const query = (massProgramMatch[1] || '').trim().replace(/\*+/g, '').trim();
    if (query && query.length > 2) return { name: 'sendMassBooklet', args: { query } };
  }

  const minutesMatch = text.match(/(?:open|show|send|get)\s+(?:the\s+)?minutes?\s+(?:for|of|about)\s+["']?(.+?)["']?$/i);
  if (minutesMatch) {
    return { name: 'getMyMinutes', args: { title: minutesMatch[1].trim().replace(/\*+/g, '') } };
  }
  if (/\bminutes?\b/i.test(t) && RETRIEVE_RE.test(t)) {
    return { name: 'getMyMinutes', args: {} };
  }

  if (/\bcontribution|pledge|nimelipa|payment\b/i.test(t)) return { name: 'getMyContributions', args: {} };
  if (/\b(profile|who\s+am\s+i|my\s+(details|info|account))\b/i.test(t)) return { name: 'getMyProfile', args: {} };
  if (/\b(task|action\s+item|assigned)\b/i.test(t)) return { name: 'getMyTasks', args: {} };

  if (/\b(past|previous|old|earlier)\s+(mass|masses|program)\b/i.test(t) ||
      /\b(mass|masses|program)\s+(past|previous)\b/i.test(t)) {
    return { name: 'getPastMasses', args: {} };
  }

  const massMatch = text.match(/(?:open|show)\s+(?:the\s+)?(?:mass\s+)?(?:program\s+)?(?:for|on|of)?\s*["']?(.+?)["']?\s*(?:mass|program)?$/i);
  if (massMatch && /\bmass|program\b/i.test(t)) {
    return { name: 'getMassProgram', args: { query: massMatch[1].trim().replace(/\*+/g, '') } };
  }

  if (/\bsemester|registration\b/i.test(t)) return { name: 'getMySemesterStatus', args: {} };
  if (/\bnotification|unread\b/i.test(t)) return { name: 'getMyNotificationCount', args: {} };
  if (/\b(upcoming|next)\s+(mass|event|meeting|program)\b/i.test(t)) return { name: 'getUpcomingMasses', args: {} };
  if (/\b(today'?s?\s+readings?|mass\s+readings?)\b/i.test(t)) return { name: 'getTodayReadings', args: {} };
  if (/\bannouncement/i.test(t)) return { name: 'getAnnouncements', args: { limit: 5 } };

  const hymnMatch =
    t.match(/lyrics?\s+(?:for|of)?\s*["']?([a-z0-9\u00C0-\u024F\s]{3,60})["']?/i) ||
    t.match(/^["']?([a-z0-9\u00C0-\u024F\s]{3,60})["']?\s+lyrics?$/i);
  if (hymnMatch) return { name: 'getHymnLyrics', args: { query: hymnMatch[1].trim() } };

  if (/\b(search\s+hymns?|find\s+hymn)\b/i.test(t)) {
    return { name: 'searchHymns', args: { query: text.replace(/.*(?:search|find)\s+hymns?\s*/i, '').trim() } };
  }

  if (/\bmy\s+jumuia|which\s+jumuia\b/i.test(t)) return { name: 'getMyJumuia', args: {} };
  if (/\bexecutive\s+team|who\s+is\s+the\s+(chair|secretary|treasurer)\b/i.test(t)) return { name: 'getExecutiveTeam', args: {} };
  if (/\bbirthday\b/i.test(t)) return { name: 'getMyBirthdayStatus', args: {} };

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

// ---------------------------------------------------------------------------
// WhatsApp send helpers with quoted-reply support.
// `quotedMsg` is the original incoming message (msg) from Baileys; passing it
// makes the sent message show "Replying to …" on the client.
// ---------------------------------------------------------------------------
function normalizeQuoted(quotedMsg) {
  if (!quotedMsg || !quotedMsg.key) return null;
  // Baileys needs both key and message for the quote to render.
  if (!quotedMsg.message && !quotedMsg.msg) return null;
  return quotedMsg;
}

async function safeSend(bot, to, message, quotedMsg = null) {
  if (!message || !message.trim()) return;
  try {
    const quoted = normalizeQuoted(quotedMsg);
    if (quoted && typeof bot.sendMessage === 'function') {
      await bot.sendMessage(to, { text: message }, { quoted });
    } else if (quoted && bot.sock?.sendMessage) {
      await bot.sock.sendMessage(to, { text: message }, { quoted });
    } else {
      await bot.sendToUser(to, message);
    }
  } catch (err) {
    console.error('[personal] send failed:', err.message);
  }
}

async function safeSendDocument(bot, to, doc, caption, quotedMsg = null) {
  try {
    const quoted = normalizeQuoted(quotedMsg);
    if (quoted && typeof bot.sendDocument === 'function') {
      await bot.sendDocument(to, doc.buffer, doc.fileName, doc.mimetype, caption, { quoted });
    } else if (quoted && bot.sock?.sendMessage) {
      await bot.sock.sendMessage(
        to,
        {
          document: doc.buffer,
          fileName: doc.fileName,
          mimetype: doc.mimetype,
          caption
        },
        { quoted }
      );
    } else {
      await bot.sendDocumentToUser(to, doc.buffer, doc.fileName, doc.mimetype, caption);
    }
  } catch (err) {
    console.error('[personal] document send failed:', err.message);
    throw err;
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
    const chatKey = identity.phone || String(from).split('@')[0];

    if (identity.state === 'awaiting_membership') {
      const reply = await completeLinking(identity, text);
      clearMemory(chatKey);
      return safeSend(bot, from, reply, msg);
    }

    if (!identity.linked) {
      const trimmed = String(text || '').trim();
      if (!trimmed) return safeSend(bot, from, gateMessage(), msg);
      const looksLikeMembership = /^[A-Z0-9#\-\s]{3,20}$/i.test(trimmed) && /\d/.test(trimmed);
      if (looksLikeMembership) {
        const reply = await completeLinking(identity, trimmed);
        return safeSend(bot, from, reply, msg);
      }
      return safeSend(bot, from, gateMessage(), msg);
    }

    const history = await getMemory(chatKey);
    const mode = chooseModel(identity, text, history);
    const intent = classifyIntent(text);

    const userContext = {
      source: 'whatsapp_dm',
      linked: true,
      user: identity.user,
      phone: identity.phone,
      pushName: identity.pushName
    };

    // Only run the forced-tool shortcut for messages that are NOT document tasks.
    const forced = intent === 'document_task' ? null : detectForcedTool(rawText);

    if (forced) {
      console.log('[personal] forced tool:', forced.name, forced.args);

      const slowTools = ['getTreasuryReport', 'getSemesterReport', 'sendMassBooklet'];
      let followUpTimer = null;
      if (slowTools.includes(forced.name)) {
        await safeSend(bot, from, 'Okay, chill kidogo i Work on in right now. This can take less than a minute.', msg);
        followUpTimer = setTimeout(() => {
          safeSend(bot, from, 'I am still working on it not long now.', msg).catch(() => {});
        }, 45000);
      }

      const toolResult = await runPersonalTool(forced.name, forced.args || {}, identity);
      if (followUpTimer) clearTimeout(followUpTimer);

      if (toolResult?.sendDocument) {
        const doc = toolResult.sendDocument;
        console.log('[personal] sending document:', doc.fileName, doc.mimetype, doc.buffer?.length);
        const caption = toolResult.message || 'Here is your document.';
        try {
          await safeSendDocument(bot, from, doc, caption, msg);
        } catch (err) {
          return safeSend(bot, from, 'Could not send that file right now. Please try again.', msg);
        }
        await saveMemory(chatKey, text, caption);
        return;
      }

      let forcedReply = toolResult?.message || 'I could not fetch that right now.';
      if (!forcedReply || forcedReply.trim().length < 2) {
        forcedReply = 'I could not find that information. Please check the portal for details.';
      }
      forcedReply = cleanReply(forcedReply);
      await saveMemory(chatKey, text, forcedReply);
      return safeSend(bot, from, forcedReply, msg);
    }

    const messages = buildDMPrompt(identity, history, text);

    let ai = await callAI(messages, userContext, mode);
    if (!ai) {
      return safeSend(bot, from, 'I could not process that right now. Please try again in a moment.', msg);
    }

    let reply = ai.content || '';

    if (ai.action?.name) {
      const slowTools = ['getTreasuryReport', 'getSemesterReport', 'sendMassBooklet'];
      if (slowTools.includes(ai.action.name)) {
        await safeSend(bot, from, 'Okay, chill kidogo i Work on it right now. This can take less than a minute.', msg);
      }

      const toolResult = await runPersonalTool(ai.action.name, ai.action.arguments || {}, identity);

      if (toolResult?.sendDocument) {
        const doc = toolResult.sendDocument;
        console.log('[personal] sending document:', doc.fileName, doc.mimetype, doc.buffer?.length);
        const caption = toolResult.message || 'Here is your document.';
        try {
          await safeSendDocument(bot, from, doc, caption, msg);
        } catch (err) {
          return safeSend(bot, from, 'Could not send that file right now. Please try again.', msg);
        }
        await saveMemory(chatKey, text, caption);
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
    await saveMemory(chatKey, text, reply);
    await safeSend(bot, from, reply, msg);

  } catch (err) {
    console.error('[personal] handler error:', err.message);
    try {
      await safeSend(bot, from, 'Something went wrong. Please try again.', msg);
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

module.exports = {
  handlePersonalDM,
  handleLinkingCancel,
  detectForcedTool,
  isRetrievalRequest,
  safeSend,
  safeSendDocument
};