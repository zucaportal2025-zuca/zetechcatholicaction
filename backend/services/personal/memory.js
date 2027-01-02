const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const MAX_TURNS = 16;
const MAX_AGE_HOURS = 24;
const cache = new Map();
const cacheTimestamps = new Map();

// Simple counters so you can log cache efficiency when debugging.
const stats = { hits: 0, misses: 0, hydrates: 0, saves: 0, saveErrors: 0 };

function isStale(chatId) {
  const ts = cacheTimestamps.get(chatId);
  if (!ts) return true;
  return Date.now() - ts > MAX_AGE_HOURS * 60 * 60 * 1000;
}

// Normalize the chat key so "@lid" vs "@pn" vs phone variants collapse
// to one stable id. This is the single most common cause of "0 messages".
function normalizeChatId(raw) {
  if (!raw) return '';
  let s = String(raw).trim();
  // strip WhatsApp device suffix, e.g. "12345:12@lid" -> "12345@lid"
  s = s.replace(/:\d+@/, '@');
  // strip leading + or spaces for phone-style ids
  s = s.replace(/^\+/, '');
  return s;
}

async function getMemory(rawChatId) {
  const chatId = normalizeChatId(rawChatId);
  if (!chatId) return [];

  console.log('[memory] get:', JSON.stringify(rawChatId), '→', JSON.stringify(chatId), '| cache:', cache.has(chatId));

  if (cache.has(chatId) && !isStale(chatId)) {
    stats.hits++;
    return cache.get(chatId);
  }
  stats.misses++;

  try {
    const rows = await prisma.chatHistory.findMany({
      where: { chatId },
      orderBy: { timestamp: 'desc' },
      take: MAX_TURNS,
      select: { text: true, isFromMe: true, timestamp: true }
    });

    const history = rows
      .reverse()
      .filter(r => r.text && r.text.trim().length > 0)
      .map(r => ({ role: r.isFromMe ? 'assistant' : 'user', content: r.text.trim() }));

    cache.set(chatId, history);
    cacheTimestamps.set(chatId, Date.now());
    stats.hydrates++;
    return history;
  } catch (e) {
    console.error('memory hydrate error:', e.message);
    return [];
  }
}

async function saveMemory(rawChatId, userText, assistantText) {
  const chatId = normalizeChatId(rawChatId);
  if (!chatId) return;

  console.log('[memory] save:', JSON.stringify(rawChatId), '→', JSON.stringify(chatId));

  const uText = userText && String(userText).trim();
  const aText = assistantText && String(assistantText).trim();
  if (!uText && !aText) return;

  const history = cache.get(chatId) || [];
  if (uText) history.push({ role: 'user', content: uText });
  if (aText) history.push({ role: 'assistant', content: aText });
  while (history.length > MAX_TURNS) history.shift();
  cache.set(chatId, history);
  cacheTimestamps.set(chatId, Date.now());

  const rows = [];
  if (uText) {
    rows.push({
      chatId,
      senderName: 'Member',
      senderJid: 'user',
      text: uText,
      isFromMe: false
    });
  }
  if (aText) {
    rows.push({
      chatId,
      senderName: 'ZUCA Bot',
      senderJid: 'bot',
      text: aText,
      isFromMe: true
    });
  }

  try {
    if (typeof prisma.chatHistory.createMany === 'function') {
      await prisma.chatHistory.createMany({ data: rows });
    } else {
      for (const row of rows) {
        await prisma.chatHistory.create({ data: row });
      }
    }
    stats.saves += rows.length;
  } catch (e) {
    stats.saveErrors++;
    console.error('memory save error:', e.message);
    for (const row of rows) {
      try {
        await prisma.chatHistory.create({ data: row });
        stats.saves++;
      } catch (e2) {
        stats.saveErrors++;
        console.error('memory save fallback error:', e2.message);
      }
    }
  }
}

function clearMemory(rawChatId) {
  const chatId = normalizeChatId(rawChatId);
  cache.delete(chatId);
  cacheTimestamps.delete(chatId);
}

function pruneCache() {
  const cutoff = Date.now() - MAX_AGE_HOURS * 60 * 60 * 1000;
  for (const [chatId, ts] of cacheTimestamps.entries()) {
    if (ts < cutoff) {
      cache.delete(chatId);
      cacheTimestamps.delete(chatId);
    }
  }
}

// Useful when you see "Using 0 messages" — shows cache hit rate and size.
function getMemoryStats() {
  return { ...stats, cachedChats: cache.size };
}

setInterval(pruneCache, 60 * 60 * 1000).unref();

module.exports = { getMemory, saveMemory, clearMemory, getMemoryStats, normalizeChatId };