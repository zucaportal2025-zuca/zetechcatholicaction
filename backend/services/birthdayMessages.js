// services/birthdayMessages.js
// 35 varied public birthday messages.
// Every message preserves the two mandatory phrases:
//   "Let us all join in wishing ${fullName}"
//   "From all of us ZUCA ❤️"
// Every public message also gets the CTA link appended by buildPublicBirthdayMessage().

const BIRTHDAY_MESSAGES = [
  `Today, we celebrate another wonderful member of our ZUCA family! 🎉🎂

Let us all join in wishing {name} a beautiful birthday filled with happiness, God's blessings, and countless reasons to smile. 🌟🙏

May this new year bring you peace, growth, and success. Happy Birthday! 🎂✨

From all of us ZUCA ❤️`,

  `A special day is here, and it belongs to someone dear to our Fam! 🎂💖

Let us all join in wishing {name} a joyful and blessed birthday! 🎉🙌

May the Lord bless you abundantly and keep you smiling all year long. Happy Birthday! 🥳✨

From all of us ZUCA ❤️`,

  `Celebration time in the ZUCA family! 🎊🎈

Let us all join in wishing {name} a wonderful birthday filled with love, laughter, and God's grace. 💕🙏

Wishing you a year of growth, good health, and great achievements. Happy Birthday! 🎂🌟

From all of us ZUCA ❤️`,

  `It's a day of joy for one of our own! 🥳🎉

Let us all join in wishing {name} a happy, blessed, and memorable birthday. 🎂💫

May your new year be filled with peace, purpose, and prosperity. Happy Birthday! 🥰✨

From all of us ZUCA ❤️`,

  `Another year older, another year of grace! 🙏🎂

Let us all join in wishing {name} a blessed birthday filled with God's favour and endless joy. 🌟💖

May this year bring you closer to your dreams. Happy Birthday! 🥳🎉

From all of us ZUCA ❤️`,

  `Today we honour a special member of our Fam! 🌟💝

Let us all join in wishing {name} a beautiful birthday filled with happiness and God's love. 🎂🙏

May you continue to shine and inspire those around you. Happy Birthday! 🎉✨

From all of us ZUCA ❤️`,

  `A new chapter begins today! 📖🎂

Let us all join in wishing {name} a wonderful birthday filled with hope, health, and happiness. 🌈💖

May this year be your best one yet. Happy Birthday! 🥳🎉

From all of us ZUCA ❤️`,

  `Rejoice, for today is a day of celebration! 🎉🙌

Let us all join in wishing {name} a joyful birthday filled with blessings from above. 🌟🙏

May your heart be light and your year be bright. Happy Birthday! 🎂✨

From all of us ZUCA ❤️`,

  `Today the ZUCA family celebrates you! 🥳🎊

Let us all join in wishing {name} a happy birthday filled with love, peace, and God's grace. 💕🙏

May all your good works bear fruit this year. Happy Birthday! 🎂🌟

From all of us ZUCA ❤️`,

  `A blessed day to celebrate a blessed person! 🙏💫

Let us all join in wishing {name} a beautiful birthday filled with God's mercy and favour. 🌟💖

May this year bring you joy beyond measure. Happy Birthday! 🎂🥳

From all of us ZUCA ❤️`,

  `Special moments call for special celebrations! 🎊🎈

Let us all join in wishing {name} a happy and holy birthday filled with God's blessings. 🙏💝

May you walk in faith and joy all year long. Happy Birthday! 🎉✨

From all of us ZUCA ❤️`,

  `Today we celebrate a gift to our Fam! 🎁💖

Let us all join in wishing {name} a wonderful birthday filled with happiness and peace. 🎂🕊️

May God's love surround you always. Happy Birthday! 🥳🎉

From all of us ZUCA ❤️`,

  `A joyful day has arrived! 🌅🎉

Let us all join in wishing {name} a bright and blessed birthday. 🎂🌟

May your year be filled with laughter, love, and success. Happy Birthday! 🥰✨

From all of us ZUCA ❤️`,

  `One of our own is celebrating today! 🎂🥳

Let us all join in wishing {name} a happy birthday filled with God's grace and endless joy. 🙏💖

May this year be filled with wonderful surprises. Happy Birthday! 🎉🎊

From all of us ZUCA ❤️`,

  `The ZUCA family is full of joy today! 🥳🎈

Let us all join in wishing {name} a happy and blessed birthday. 🎂🙌

May God's light guide your path all year. Happy Birthday! 🌟✨

From all of us ZUCA ❤️`,

  `Today is a day of thanksgiving and celebration! 🙏🎉

Let us all join in wishing {name} a blessed birthday filled with God's love. 💖🌟

May this year bring you strength, peace, and joy. Happy Birthday! 🎂🥳

From all of us ZUCA ❤️`,

  `A special person deserves a special celebration! 🎉💫

Let us all join in wishing {name} a beautiful birthday filled with God's favour. 🙏💖

May your dreams take flight this year. Happy Birthday! 🎂✨

From all of us ZUCA ❤️`,

  `Today we rejoice with one of our own! 🎊🥳

Let us all join in wishing {name} a wonderful birthday filled with blessings. 🌟🙏

May you continue to grow in grace and wisdom. Happy Birthday! 🎂🎉

From all of us ZUCA ❤️`,

  `Another year of God's faithfulness! 🙌💖

Let us all join in wishing {name} a happy birthday filled with gratitude and joy. 🎂🌟

May you be blessed beyond measure. Happy Birthday! 🥳✨

From all of us ZUCA ❤️`,

  `A day made for celebration! 🎂🎉

Let us all join in wishing {name} a joyful birthday filled with love, laughter, and God's grace. 💕🙏

May this year bring you everything you have prayed for. Happy Birthday! 🥰🌟

From all of us ZUCA ❤️`,

  `Today we celebrate a treasure in our Fam! 💎🎂

Let us all join in wishing {name} a beautiful birthday filled with God's blessings. 🙏✨

May your year be filled with peace and happiness. Happy Birthday! 🎉💖

From all of us ZUCA ❤️`,

  `A blessed birthday to a blessed person! 🌟🎂

Let us all join in wishing {name} a wonderful birthday filled with God's love and grace. 💖🙏

May your heart always be full of joy. Happy Birthday! 🥳🎉

From all of us ZUCA ❤️`,

  `Today the ZUCA Fam says: Happy Birthday! 🥳🎊

Let us all join in wishing {name} a happy and blessed birthday filled with peace and joy. 🎂💫

May this year be one to remember. Happy Birthday! 🌟✨

From all of us ZUCA ❤️`,

  `Joyful moments for a joyful person! 😊🎉

Let us all join in wishing {name} a beautiful birthday filled with God's favour and happiness. 🙏💖

May you continue to be a light to others. Happy Birthday! 🎂🌟

From all of us ZUCA ❤️`,

  `Today, we give thanks for another year of life! 🙏🎂

Let us all join in wishing {name} a blessed birthday filled with God's grace. 💖✨

May your year be filled with blessings and beautiful moments. Happy Birthday! 🥳🎉

From all of us ZUCA ❤️`,

  `Celebration is in the air in the ZUCA family! 🎈🎊

Let us all join in wishing {name} a happy birthday filled with love, joy, and peace. 💕🕊️

May this year bring you closer to your goals. Happy Birthday! 🎂🌟

From all of us ZUCA ❤️`,

  `A special day for a special member! 🎂💫

Let us all join in wishing {name} a beautiful birthday filled with God's blessings and happiness. 🙏💖

May your year be filled with success and joy. Happy Birthday! 🥳🎉

From all of us ZUCA ❤️`,

  `Today we celebrate you with all our hearts! ❤️🎉

Let us all join in wishing {name} a wonderful birthday filled with God's love. 💖🙏

May you continue to inspire and bless others. Happy Birthday! 🎂✨

From all of us ZUCA ❤️`,

  `Another year of grace, another year of joy! 🎉🙌

Let us all join in wishing {name} a happy and blessed birthday. 🎂🌟

May the Lord's face shine upon you all year. Happy Birthday! 🥳💫

From all of us ZUCA ❤️`,

  `A joyful celebration for a joyful soul! 🥳🎈

Let us all join in wishing {name} a beautiful birthday filled with God's favour. 🙏💖

May this year bring you peace, health, and happiness. Happy Birthday! 🎂🎉

From all of us ZUCA ❤️`,

  `Today is a day of blessing and celebration! 🙏🎉

Let us all join in wishing {name} a blessed birthday filled with God's grace and love. 💖✨

May your year be filled with wonderful moments. Happy Birthday! 🎂🥳

From all of us ZUCA ❤️`,

  `The ZUCA family rejoices with you today! 🎊🥳

Let us all join in wishing {name} a happy birthday filled with joy, peace, and love. 💕🌟

May your year be bright and beautiful. Happy Birthday! 🎂✨

From all of us ZUCA ❤️`,

  `A wonderful day for a wonderful person! 🌟🎂

Let us all join in wishing {name} a beautiful birthday filled with God's blessings. 🙏💖

May you continue to grow in faith and joy. Happy Birthday! 🥳🎉

From all of us ZUCA ❤️`,

  `Today we honour you with love and gratitude! 🙏💝

Let us all join in wishing {name} a blessed birthday filled with God's peace. 🕊️💖

May this year bring you everything you need and more. Happy Birthday! 🎂🎉

From all of us ZUCA ❤️`,

  `A blessed and joyful birthday to one of our own! 🎂🥳

Let us all join in wishing {name} a happy birthday filled with God's love, grace, and favour. 💖🙏

May your year be filled with laughter and blessings. Happy Birthday! 🎉✨

From all of us ZUCA ❤️`,
];

/**
 * Pick a varied birthday message for a member.
 * Deterministic per (userId, year) so re-runs produce the same message,
 * and the advert + WhatsApp caption always match.
 */
function pickBirthdayMessage(fullName, userId, year) {
  let hash = 0;
  const key = `${userId || fullName}:${year}`;
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
  }
  const index = Math.abs(hash) % BIRTHDAY_MESSAGES.length;
  return BIRTHDAY_MESSAGES[index].replace(/\{name\}/g, fullName);
}

/**
 * Enforce the two mandatory phrases even if a custom admin template is used.
 * Replaces {name} and ensures both phrases are present (without duplicating).
 */
function applyMandatoryPhrases(message, fullName) {
  const required1 = `Let us all join in wishing ${fullName}`;
  const required2 = `From all of us ZUCA ❤️`;

  let result = message;

  if (!result.includes(required1)) {
    result = `${required1} a happy and blessed birthday! 🎉\n\n${result}`;
  }
  if (!result.includes(required2)) {
    result = `${result}\n\n${required2}`;
  }
  return result;
}

const BIRTHDAY_CTA = `\n\n_🎂 Want us to celebrate you too?_\n_Add your birthday here:_ https://www.zetechcatholicaction.com/profile`;

/**
 * Build the final public message.
 * - If admin set a custom template, use it (with {name} replaced) and enforce phrases.
 * - Otherwise use a varied deterministic message.
 * - Always append the CTA (unless the base already contains the profile URL).
 */
function buildPublicBirthdayMessage(fullName, userId, year, customTemplate) {
  let base;
  if (customTemplate && customTemplate.trim()) {
    const filled = customTemplate.replace(/\{name\}/g, fullName);
    base = applyMandatoryPhrases(filled, fullName);
  } else {
    base = pickBirthdayMessage(fullName, userId, year);
  }

  if (!base.includes("https://www.zetechcatholicaction.com/profile")) {
    return `${base}${BIRTHDAY_CTA}`;
  }
  return base;
}

module.exports = {
  BIRTHDAY_MESSAGES,
  pickBirthdayMessage,
  applyMandatoryPhrases,
  buildPublicBirthdayMessage,
  BIRTHDAY_CTA,
};