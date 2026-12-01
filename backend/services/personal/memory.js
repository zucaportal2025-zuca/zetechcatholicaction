const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const MAX_TURNS = 16;
const MAX_AGE_HOURS = 24;
const cache = new Map();
const cacheTimestamps = new Map();

function isStale(chatId) {
  const ts = cacheTimestamps.get(chatId);
  if (!ts) return true;
  return Date.now() - ts > MAX_AGE_HOURS * 60 * 60 * 1000;
}

async function getMemory(chatId) {
  if (cache.has(chatId) && !isStale(chatId)) {
    return cache.get(chatId);
  }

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
    return history;
  } catch (e) {
    console.error('memory hydrate error:', e.message);
    return [];
  }
}

async function saveMemory(chatId, userText, assistantText) {
  const history = cache.get(chatId) || [];
  history.push({ role: 'user', content: userText });
  history.push({ role: 'assistant', content: assistantText });
  while (history.length > MAX_TURNS) history.shift();
  cache.set(chatId, history);
  cacheTimestamps.set(chatId, Date.now());

  try {
    await prisma.chatHistory.create({
      data: {
        chatId,
        senderName: 'ZUCA Bot',
        senderJid: 'bot',
        text: assistantText,
        isFromMe: true
      }
    });
  } catch (e) {
    console.error('memory save error:', e.message);
  }
}

function clearMemory(chatId) {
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

setInterval(pruneCache, 60 * 60 * 1000).unref();

module.exports = { getMemory, saveMemory, clearMemory };