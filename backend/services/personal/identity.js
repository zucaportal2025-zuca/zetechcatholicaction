const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const FRONTEND = `${process.env.NODE_ENV === 'production' ? 'https' : 'http'}://${process.env.DOMAIN || 'www.zetechcatholicaction.com'}`;

const linkingState = new Map();
const LINK_TTL_MS = 10 * 60 * 1000;

function normalizeKenyan(raw) {
  let n = String(raw || '').replace(/[^0-9]/g, '');
  if (!n) return '';
  if (n.startsWith('0')) n = '254' + n.slice(1);
  else if (n.length === 9) n = '254' + n;
  else if (n.length === 12 && !n.startsWith('254')) n = '254' + n.slice(3);
  if (n.startsWith('254') && n.length === 13) n = n.slice(0, 12);
  return n;
}

async function resolvePnFromLid(sock, jid) {
  if (!jid || !jid.includes('@lid')) return jid;
  try {
    const pn = await sock?.signalRepository?.lidMapping?.getPNForLID(jid);
    return pn || jid;
  } catch (_) {
    return jid;
  }
}

async function findUserByPhone(phone) {
  if (!phone) return null;
  const p = String(phone).replace(/[^0-9]/g, '');
  if (!p) return null;

  const variants = [
    p,                          // 254746893181
    '+' + p,                    // +254746893181
    '0' + p.slice(3),           // 0746893181
    p.slice(3),                 // 746893181
    p + '0',                    // 2547468931810 (spurious trailing zero)
    '+' + p + '0'               // +2547468931810
  ];

  const user = await prisma.user.findFirst({
    where: {
      OR: variants.map(v => ({ phone: v }))
    },
    select: {
      id: true,
      fullName: true,
      membership_number: true,
      jumuiaId: true,
      role: true,
      specialRole: true,
      email: true,
      phone: true
    }
  });

  if (user) return user;

  // Fallback: search by LID if stored anywhere on the user
  return null;
}

async function resolveIdentity(senderJid, pushName, sock) {
  const pn = await resolvePnFromLid(sock, senderJid);
  const phone = normalizeKenyan(String(pn).split('@')[0]);
    console.log('[identity] resolveIdentity — senderJid:', senderJid, '| resolved phone:', phone);
  const push = (pushName && pushName.trim()) || 'Friend';

  const st = linkingState.get(phone);
  if (st && Date.now() - st.startedAt < LINK_TTL_MS) {
    return {
      linked: false,
      user: null,
      phone,
      pushName: push,
      state: 'awaiting_membership'
    };
  }

  const user = await findUserByPhone(phone);
  if (user) {
    return { linked: true, user, phone, pushName: push, state: 'ready' };
  }

  linkingState.set(phone, { startedAt: Date.now() });
  return { linked: false, user: null, phone, pushName: push, state: 'unlinked' };
}

function gateMessage() {
  return (
    'This is a private service for registered ZUCA members.\n\n' +
    'To unlock it, reply with your membership number (e.g. Z#062).\n\n' +
    `Don't know it? Find it in your portal:\n${FRONTEND}/dashboard\n\n` +
    'Reply STOP to cancel.'
  );
}

async function completeLinking(identity, text) {
  const phone = identity.phone;
  const t = String(text || '').trim();

  if (/^(STOP|CANCEL|EXIT|QUIT|OPT\s*OUT|OPT\s*ME\s*OUT|UNSUBSCRIBE|NO|NEVERMIND|NEVER\s*MIND)$/i.test(t)) {
    linkingState.delete(phone);
    return 'Cancelled. You can message me again anytime to try linking.';
  }

  const membership = t.toUpperCase().replace(/\s+/g, '');
  if (membership.length < 3) {
    return "That doesn't look like a membership number.\n\nPlease reply with your number (e.g. Z#062), or STOP to cancel.";
  }

  const user = await prisma.user.findFirst({
    where: { membership_number: { equals: membership, mode: 'insensitive' } },
    select: {
      id: true,
      fullName: true,
      phone: true,
      membership_number: true,
      jumuiaId: true,
      role: true,
      specialRole: true
    }
  });

  if (!user) {
    return "I couldn't find that membership number.\n\nPlease double-check and try again, or reply STOP to cancel.";
  }

  const existing = normalizeKenyan(user.phone);

  if (existing === phone) {
    // Already linked — ensure DB row uses the format we expect
    linkingState.delete(phone);
    // Sync to canonical form so findUserByPhone will match next time
    try {
      await prisma.user.update({
        where: { id: user.id },
        data: { phone: phone }
      });
    } catch (e) {
      // ignore — phone may be unique-collision, but we return success below
    }
    const first = (user.fullName || 'Friend').split(' ')[0];
    return `Already linked. Welcome back, ${first}.\n\nWhat would you like to know?`;
  }

  if (existing && existing !== phone) {
    return (
      'This membership is already linked to a different phone number.\n\n' +
      'If this is your account, contact a ZUCA admin to update it.\n\n' +
      'Reply STOP to cancel.'
    );
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { phone: phone }
  });

  linkingState.delete(phone);

  const first = (user.fullName || 'Friend').split(' ')[0];
  return (
    `Linked. Welcome, ${first}.\n\n` +
    'You now have your personal ZUCA assistant. Try asking:\n\n' +
    '- How many masses did I attend this month?\n' +
    '- Show my contributions\n' +
    "- What's my membership number?\n" +
    '- What masses are coming up?\n' +
    '- Lyrics for [hymn title]\n\n' +
    'What would you like to know?'
  );
}

function isLinking(phone) {
  const st = linkingState.get(phone);
  return !!(st && Date.now() - st.startedAt < LINK_TTL_MS);
}

function cancelLinking(phone) {
  linkingState.delete(phone);
}

module.exports = {
  resolveIdentity,
  completeLinking,
  gateMessage,
  isLinking,
  cancelLinking,
  normalizeKenyan
};