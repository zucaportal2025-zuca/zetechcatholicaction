// services/cronJobs.js

const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

const {
  buildPublicBirthdayMessage,
  pickBirthdayMessage,
} = require("./birthdayMessages");

// =============================================
// NAIROBI TIMEZONE HELPERS (no external deps)
// =============================================

function nairobiParts(date) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = fmt.formatToParts(date).reduce((acc, p) => {
    if (p.type !== "literal") acc[p.type] = p.value;
    return acc;
  }, {});
  return {
    year: parseInt(parts.year, 10),
    month: parseInt(parts.month, 10),
    day: parseInt(parts.day, 10),
  };
}

function getTomorrowInNairobi(now = new Date()) {
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return nairobiParts(tomorrow);
}

// Helper function to check if email type is enabled
async function isEmailTypeEnabled(type) {
  try {
    const { isEmailEnabled } = require("./mailer");
    return await isEmailEnabled(type);
  } catch (err) {
    console.log(`⚠️ Could not check email setting for ${type}, defaulting to send:`, err.message);
    return true;
  }
}

// Legacy helper kept for backwards compatibility
function getBirthdayMessage(fullName) {
  return `Today we celebrate one of our own. 🎉

Let us all join in wishing ${fullName} a happy, blessed, and cheerful birthday.

Happy Birthday, ${fullName}! 🎂✨

From all of us ZUCA ❤️`;
}

async function sendEventReminders() {
  console.log("🕐 Running semester schedule event reminders check...");

  const isEnabled = await isEmailTypeEnabled('event_reminder');
  if (!isEnabled) {
    console.log("📧 Event reminders are disabled, skipping");
    return;
  }

  const now = new Date();

  const pendingNotifications = await prisma.scheduledNotification.findMany({
    where: {
      notifyAt: { lte: now },
      isSent: false
    },
    include: {
      event: {
        include: {
          schedule: true
        }
      }
    }
  });

  if (pendingNotifications.length === 0) {
    console.log("📭 No pending event reminders");
    return;
  }

  console.log(`📢 Found ${pendingNotifications.length} pending notifications`);

  const allUsers = await prisma.user.findMany({
    select: { id: true, email: true, fullName: true }
  });

  for (const notification of pendingNotifications) {
    console.log(`📧 Processing: ${notification.title}`);

    for (const user of allUsers) {
      try {
        if (global.createAndSendNotification) {
          await global.createAndSendNotification({
            userId: user.id,
            type: "event_reminder",
            title: notification.title,
            message: notification.message,
            data: {
              eventId: notification.eventId,
              scheduleId: notification.scheduleId,
              priority: notification.priority
            }
          });
        } else {
          console.log(`⚠️ createAndSendNotification not available, only creating DB notification`);
          await prisma.notification.create({
            data: {
              userId: user.id,
              type: "event_reminder",
              title: notification.title,
              message: notification.message,
              data: {
                eventId: notification.eventId,
                scheduleId: notification.scheduleId,
                priority: notification.priority
              },
              read: false,
              createdAt: new Date()
            }
          });

          if (global.io) {
            global.io.to(user.id).emit("new_notification", {
              id: `${Date.now()}`,
              userId: user.id,
              type: "event_reminder",
              title: notification.title,
              message: notification.message,
              read: false,
              createdAt: new Date().toISOString()
            });
          }
        }
      } catch (err) {
        console.error(`Failed to send to user ${user.id}:`, err.message);
      }
    }

    await prisma.scheduledNotification.update({
      where: { id: notification.id },
      data: { isSent: true, sentAt: new Date() }
    });

    console.log(`✅ Sent "${notification.title}" to ${allUsers.length} users`);
  }
}

async function sendCampaignReminders() {
  console.log("💰 Running campaign deadline check...");

  const isEnabled = await isEmailTypeEnabled('campaign_reminder');
  if (!isEnabled) {
    console.log("📧 Campaign reminders are disabled, skipping");
    return;
  }

  const threeDaysFromNow = new Date();
  threeDaysFromNow.setDate(threeDaysFromNow.getDate() + 3);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const campaigns = await prisma.contributionType.findMany({
    where: {
      deadline: {
        lte: threeDaysFromNow,
        gte: today
      }
    },
    include: {
      pledges: {
        where: { pendingAmount: { gt: 0 } },
        include: { user: true }
      }
    }
  });

  for (const campaign of campaigns) {
    const daysLeft = Math.ceil((campaign.deadline - new Date()) / (1000 * 60 * 60 * 24));

    for (const pledge of campaign.pledges) {
      if (global.createAndSendNotification) {
        await global.createAndSendNotification({
          userId: pledge.user.id,
          type: "campaign_reminder",
          title: ` Campaign Deadline: ${daysLeft} days left`,
          message: `The "${campaign.title}" campaign ends in ${daysLeft} days. Your pending amount is KES ${pledge.pendingAmount.toLocaleString()}.`,
          data: { campaignId: campaign.id, daysLeft }
        });
      }
    }
    console.log(`✅ Reminders sent for campaign: ${campaign.title}`);
  }
}

async function checkNoAnnouncements() {
  console.log("📢 Checking for recent announcements...");

  const isEnabled = await isEmailTypeEnabled('announcement_new');
  if (!isEnabled) {
    console.log("📧 Announcement suggestions are disabled, skipping");
    return;
  }

  const twoWeeksAgo = new Date();
  twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14);

  const recentAnnouncement = await prisma.announcement.findFirst({
    where: { createdAt: { gte: twoWeeksAgo } }
  });

  if (!recentAnnouncement) {
    const admins = await prisma.user.findMany({
      where: { role: "admin" },
      select: { id: true, email: true, fullName: true }
    });

    for (const admin of admins) {
      if (global.createAndSendNotification) {
        await global.createAndSendNotification({
          userId: admin.id,
          type: "suggestion",
          title: "Announcement Suggestion",
          message: "No announcements have been posted in 2 weeks. Would you like me to draft one?",
          data: { action: "draft_announcement" }
        });
      }
    }
    console.log(`✅ Alert sent to ${admins.length} admins`);
  }
}

// =============================================
// BIRTHDAY EVE — PRIVATE WHATSAPP REMINDER
// =============================================

function buildEveReminderMessage(fullName) {
  const firstName = String(fullName || "").trim().split(/\s+/)[0] || fullName;

  return `Hey ${firstName}! 🎉

Your birthday is almost here! We are getting ready to celebrate you tomorrow. ❤️

Above photo is the one currently saved for your birthday celebration.

Would you like to keep this photo or change it? If you would like to use a different one, simply visit your ZUCA profile and update your birthday photo before tomorrow 6AM.

Update your birthday photo here:
https://www.zetechcatholicaction.com/profile

Get ready for your special day.

Have a blessed day ahead, don't forget! 🙏`;
}

async function processBirthdayEveReminders() {
  console.log("🎂 Running birthday-eve reminder check...");

  const now = new Date();
  const tomorrowParts = getTomorrowInNairobi(now);
  const birthdayYear = tomorrowParts.year;

  const users = await prisma.user.findMany({
    where: {
      birthdayOptIn: true,
      birthMonth: tomorrowParts.month,
      birthDay: tomorrowParts.day,
    },
    select: {
      id: true,
      fullName: true,
      phone: true,
      birthdayPhoto: true,
    },
  });

  const eligible = users.filter(
    (u) => u.birthdayPhoto && String(u.birthdayPhoto).trim() && u.phone && String(u.phone).trim()
  );

  console.log(
    `📋 Eve check: ${users.length} member(s) have a birthday tomorrow, ` +
    `${eligible.length} eligible (photo + phone)`
  );

  if (eligible.length === 0) return;

  const whatsappBot = require("./whatsapp.bot");

  for (const user of eligible) {
    const trackingTitle = `Birthday reminder: ${user.id}: ${birthdayYear}`;

    try {
      const existing = await prisma.whatsAppMessage.findFirst({
        where: {
          title: trackingTitle,
          type: "user",
          status: "sent",
        },
      });

      if (existing) {
        console.log(`⏭️ Reminder already sent for ${user.fullName} (${birthdayYear}), skipping`);
        continue;
      }

      // Wait for the bot to reconnect, up to ~60 seconds
      let waitedMs = 0;
      while ((!whatsappBot.sock || !whatsappBot.isConnected) && waitedMs < 60000) {
        await new Promise((r) => setTimeout(r, 3000));
        waitedMs += 3000;
      }

      if (!whatsappBot.sock || !whatsappBot.isConnected) {
        console.log(`⚠️ WhatsApp not connected — reminder for ${user.fullName} not sent after 60s, will retry later`);
        continue;
      }

      const message = buildEveReminderMessage(user.fullName);

      await whatsappBot.sendBirthdayImageToUser(
        user.phone,
        user.birthdayPhoto,
        message,
        trackingTitle
      );

      console.log(`✅ Eve reminder sent to ${user.fullName}`);
    } catch (err) {
      console.error(`❌ Eve reminder failed for ${user.fullName}: ${err.message}`);
    }
  }
}

// =============================================
// BIRTHDAY DAY — PUBLIC CELEBRATION
// =============================================

async function processBirthdayAdverts(options = {}) {
  console.log("🎂 Running birthday advert check...");

  const now = new Date();
  const parts = nairobiParts(now);
  const month = parts.month;
  const day = parts.day;
  const birthdayYear = parts.year;

  const settings = await prisma.birthdaySetting.findFirst();

  if (!settings) {
    console.log("⚠️ No birthday settings found — skipping birthday processing");
    return;
  }

  const where = {
    birthdayOptIn: true,
    birthMonth: month,
    birthDay: day,
    birthdayPhoto: { not: null },
  };

  // Optional: process a single user only (used by admin /process/:userId)
  if (options.onlyUserId) {
    where.id = options.onlyUserId;
  }

  const users = await prisma.user.findMany({ where });

  if (users.length === 0) {
    console.log("No birthdays today");
    return;
  }

  console.log(`Found ${users.length} birthday(s) today`);

  for (const user of users) {
    try {
      console.log(`Processing birthday for: ${user.fullName}`);

      const imageUrl = user.birthdayPhoto;
      const birthdayDescription = buildPublicBirthdayMessage(
        user.fullName,
        user.id,
        birthdayYear,
        settings.whatsAppMessage
      );

      // ---- 1. ADVERT ----
      let advert = null;
      if (settings.autoCreateAdvert && imageUrl) {
        let alreadyHasTodayAdvert = false;
        if (user.birthdayAdvertId) {
          const linked = await prisma.advertisement.findUnique({
            where: { id: user.birthdayAdvertId },
          });
          if (linked && linked.startDate) {
            const linkedParts = nairobiParts(linked.startDate);
            if (
              linkedParts.year === birthdayYear &&
              linkedParts.month === month &&
              linkedParts.day === day
            ) {
              alreadyHasTodayAdvert = true;
              advert = linked;
              console.log(`⏭️ Advert already exists for ${user.fullName}, skipping creation`);
            }
          }
        }

        if (!alreadyHasTodayAdvert) {
          advert = await prisma.advertisement.create({
            data: {
              title: `Happy Birthday, ${user.fullName}! 🎂`,
              description: birthdayDescription,
              image: imageUrl,
              startDate: new Date(),
              endDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
              active: true,
              buttonText: "Add Yours Here",
              link: "/profile",
              birthdayUser: {
                connect: { id: user.id },
              },
            },
          });

          await prisma.user.update({
            where: { id: user.id },
            data: { birthdayAdvertId: advert.id },
          });

          console.log(`✅ Advertisement created for ${user.fullName}`);
        }
      } else if (!settings.autoCreateAdvert) {
        console.log(`ℹ️ autoCreateAdvert disabled — skipping advert for ${user.fullName}`);
      }

      // ---- 2. PUSH NOTIFICATIONS ----
      if (settings.sendPushToAll) {
        const allUsers = await prisma.user.findMany({
          select: { id: true },
        });

        let sentCount = 0;
        const firstName = user.fullName.split(" ")[0];

        for (const targetUser of allUsers) {
          try {
            if (global.createAndSendNotification) {
              await global.createAndSendNotification({
                userId: targetUser.id,
                type: "birthday",
                title: `Today is ${firstName}'s Birthday! 🎉`,
                message: `Celebrate with ${user.fullName}! Check the ZUCA dashboard to wish them a happy birthday! 🎂✨`,
                data: {
                  type: "birthday",
                  birthdayUserId: user.id,
                  advertId: advert ? advert.id : null,
                },
              });
              sentCount++;
            }
          } catch (err) {
            console.error(`Push failed for ${targetUser.id}:`, err.message);
          }
        }
        console.log(`✅ Push notifications sent to ${sentCount} users`);
      }

      // ---- 3. WHATSAPP GROUP CELEBRATION ----
      if (settings.sendToWhatsApp && imageUrl) {
        try {
          const whatsappBot = require("./whatsapp.bot");

          const birthdayWhatsAppSettings = await prisma.birthdayWhatsAppSetting.findFirst();
          const selectedGroupIds = birthdayWhatsAppSettings?.selectedGroupIds || [];

          console.log(`📋 Birthday WhatsApp groups selected: ${selectedGroupIds.length}`);

          if (selectedGroupIds.length === 0) {
            console.log("⚠️ No birthday WhatsApp groups selected — skipping WhatsApp send");
          } else {
            const activeGroups = await prisma.whatsAppGroup.findMany({
              where: { groupId: { in: selectedGroupIds } },
            });

            if (activeGroups.length === 0) {
              console.log(`⚠️ None of the ${selectedGroupIds.length} selected groups exist in database`);
            } else {
              const caption = birthdayDescription;

              for (const group of activeGroups) {
                const trackingTitle = `Birthday celebration: ${user.id}: ${birthdayYear}: ${group.groupId}`;

                try {
                  const existing = await prisma.whatsAppMessage.findFirst({
                    where: {
                      title: trackingTitle,
                      type: "birthday",
                      status: "sent",
                    },
                  });

                  if (existing) {
                    console.log(`⏭️ Celebration already sent to ${group.groupName || group.groupId}, skipping`);
                    continue;
                  }

                  let waitedMs = 0;
                  while ((!whatsappBot.sock || !whatsappBot.isConnected) && waitedMs < 60000) {
                    await new Promise((r) => setTimeout(r, 3000));
                    waitedMs += 3000;
                  }

                  if (!whatsappBot.sock || !whatsappBot.isConnected) {
                    console.log(`⚠️ Bot not connected, message not sent to ${group.groupId} after 60s`);
                    continue;
                  }

                  await whatsappBot.sendBirthdayImageToGroup(
                    group.groupId,
                    imageUrl,
                    caption,
                    trackingTitle
                  );

                  console.log(`✅ WhatsApp sent to ${group.groupName || group.groupId}`);

                  await prisma.whatsAppGroup.update({
                    where: { groupId: group.groupId },
                    data: {
                      birthdayMode: true,
                      birthdayModeExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
                    },
                  });

                  console.log(`🔒 Birthday mode ON for ${group.groupName || group.groupId} (24 hours)`);
                } catch (err) {
                  console.error(`❌ Failed for ${group.groupId}: ${err.message}`);
                }
              }
            }
          }
        } catch (err) {
          console.error("WhatsApp send failed:", err.message);
        }
      }

      console.log(`✅ Birthday completed for ${user.fullName}`);
    } catch (error) {
      console.error(`❌ Birthday failed for ${user.fullName}:`, error.message);
    }
  }
}

module.exports = {
  sendEventReminders,
  sendCampaignReminders,
  checkNoAnnouncements,
  processBirthdayAdverts,
  processBirthdayEveReminders,
  nairobiParts,
  getTomorrowInNairobi,
  buildEveReminderMessage,
};