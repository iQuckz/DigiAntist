/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// worker.js - Zedlink Telegram Group Manager Cloudflare Worker (ES Module format)
// Developed for Cloudflare Workers Free Plan (No wrangler needed, copy & paste directly into Cloudflare Dashboard)

// Global in-memory storage fallback if KV is not bound
const memoryStore = new Map();
const adminCache = new Map(); // Cache for Telegram API administrators check

export default {
  async fetch(request, env, ctx) {
    // 1. Basic Health Check for GET requests
    if (request.method !== "POST") {
      return new Response(
        `<html>
          <head>
            <title>Zedlink Telegram Bot</title>
            <meta charset="utf-8">
            <style>
              body { font-family: system-ui, sans-serif; text-align: center; padding: 50px; background: #0f172a; color: #f8fafc; }
              h1 { color: #38bdf8; }
              code { background: #1e293b; padding: 4px 8px; border-radius: 4px; color: #fb7185; }
              .container { max-width: 600px; margin: 0 auto; border: 1px solid #334155; padding: 30px; border-radius: 8px; background: #1e293b; }
            </style>
          </head>
          <body>
            <div class="container">
              <h1>ربات مدیریت گروه زد‌لینک (Zedlink)</h1>
              <p>وضعیت سرویس: <strong>فعال و در حال کار ✅</strong></p>
              <p>این اسکریپت مخصوص کلادفلر ورکرز طراحی شده است.</p>
              <p>آدرس وب‌هوک شما جهت ثبت در تلگرام:</p>
              <code>${request.url}</code>
            </div>
          </body>
        </html>`,
        { headers: { "Content-Type": "text/html;charset=UTF-8" } }
      );
    }

    try {
      // Extract Bot Token
      // 1. Check if BOT_TOKEN is set in Cloudflare Environment variables
      // 2. Otherwise, check if the token is passed in the URL path (e.g. /bot123456:ABC...)
      let botToken = env.BOT_TOKEN;
      const url = new URL(request.url);
      const pathToken = url.pathname.replace(/^\//, "");
      
      if (pathToken && pathToken.startsWith("bot") && pathToken.includes(":")) {
        botToken = pathToken.replace(/^bot/, "");
      }

      if (!botToken) {
        return new Response("Error: BOT_TOKEN not found in environment or URL path.", { status: 400 });
      }

      const update = await request.json();
      await handleUpdate(update, botToken, env);
    } catch (err) {
      console.error("Error processing update:", err);
    }

    return new Response("OK", { status: 200 });
  }
};

// --- Storage Utilities ---
async function getSetting(chatId, key, defaultValue, env) {
  if (env.ZEDLINK_KV) {
    const val = await env.ZEDLINK_KV.get(`cfg_${chatId}_${key}`);
    return val !== null ? val : defaultValue;
  }
  const chatMap = memoryStore.get(chatId) || {};
  return chatMap[key] !== undefined ? chatMap[key] : defaultValue;
}

async function setSetting(chatId, key, value, env) {
  if (env.ZEDLINK_KV) {
    await env.ZEDLINK_KV.put(`cfg_${chatId}_${key}`, String(value));
    return;
  }
  if (!memoryStore.has(chatId)) {
    memoryStore.set(chatId, {});
  }
  const chatMap = memoryStore.get(chatId);
  chatMap[key] = String(value);
}

// --- Telegram API Utilities ---
async function apiCall(method, body, token) {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  return response.json();
}

async function checkIsAdmin(chatId, userId, token, env) {
  const botId = token.split(":")[0];
  if (String(userId) === String(botId)) return true; // Bot itself is admin

  const cacheKey = `${chatId}_${userId}`;
  const cached = adminCache.get(cacheKey);
  const now = Date.now();
  
  if (cached && cached.expires > now) {
    return cached.isAdmin;
  }

  // Check if they are promoted via bot /promote command
  const customAdmin = await getSetting(chatId, `custom_admin_${userId}`, "false", env);
  if (customAdmin === "true") {
    return true;
  }

  try {
    const res = await apiCall("getChatMember", { chat_id: chatId, user_id: userId }, token);
    if (res.ok && res.result) {
      const status = res.result.status;
      const isAdmin = ["creator", "administrator"].includes(status);
      adminCache.set(cacheKey, { isAdmin, expires: now + 3 * 60 * 1000 }); // Cache for 3 minutes
      return isAdmin;
    }
  } catch (e) {
    console.error("Error in checkIsAdmin:", e);
  }
  return false;
}

// Persian offensive words list for Censorship / lock_badwords
const BAD_WORDS = [
  "کص", "کون", "جنده", "کیر", "جق", "سکس", "پستون", "ممه", "لاشی", "دیوث", 
  "حرومزاده", "بیناموس", "تخم", "خواهر کصده", "مادر کصده", "مادر به خطا", 
  "اوبی", "کونی", "جنده‌خانه", "کصکش", "کونده", "پفیوز", "ساک بزن", "خایه",
  "تخم سگ", "پتیاره", "هرزه", "کسکش", "کص‌ده", "کصکش"
];

// Check if string contains Persian profanity
function hasBadWord(text) {
  if (!text) return false;
  const cleanText = text.toLowerCase().replace(/[\s_‌-]/g, "");
  return BAD_WORDS.some(word => cleanText.includes(word));
}

// --- Core Update Handler ---
async function handleUpdate(update, token, env) {
  // We only care about messages and new group joins
  const message = update.message || update.edited_message;
  if (!message) return;

  const chatId = message.chat.id;
  const chatType = message.chat.type;
  const fromUser = message.from;
  if (!fromUser) return;
  const userId = fromUser.id;

  // Only handle groups and supergroups for management
  if (chatType !== "group" && chatType !== "supergroup") {
    if (chatType === "private") {
      // Send a welcoming/help message to private chat
      await apiCall("sendMessage", {
        chat_id: chatId,
        text: `سلام ${fromUser.first_name} عزیز! 🌹\nمن ربات مدیریت گروه زد‌لینک (Zedlink) هستم.\n\nمن را به گروه خود اضافه کنید و مدیر کنید، سپس با استفاده از دستورات فارسی یا انگلیسی گروه خود را به راحتی مدیریت کنید.\n\nبرای مشاهده راهنما در گروه دستور <code>راهنما</code> یا <code>/help</code> را ارسال کنید.`,
        parse_mode: "HTML"
      }, token);
    }
    return;
  }

  // Detect if sender is admin
  const isAdmin = await checkIsAdmin(chatId, userId, token, env);

  // --- Process Welcome Message ---
  if (message.new_chat_members && message.new_chat_members.length > 0) {
    const lockService = await getSetting(chatId, "lock_service", "false", env);
    if (lockService === "true") {
      // Delete join message
      await apiCall("deleteMessage", { chat_id: chatId, message_id: message.message_id }, token);
    }

    const welcomeMsg = await getSetting(chatId, "welcome_text", "", env);
    if (welcomeMsg) {
      for (const member of message.new_chat_members) {
        let text = welcomeMsg
          .replace(/{name}/g, member.first_name)
          .replace(/{username}/g, member.username ? `@${member.username}` : "ندارد")
          .replace(/{id}/g, member.id)
          .replace(/{title}/g, message.chat.title);
        
        await apiCall("sendMessage", {
          chat_id: chatId,
          text: text,
          parse_mode: "HTML"
        }, token);
      }
    }
    return;
  }

  if (message.left_chat_member) {
    const lockService = await getSetting(chatId, "lock_service", "false", env);
    if (lockService === "true") {
      await apiCall("deleteMessage", { chat_id: chatId, message_id: message.message_id }, token);
    }
    return;
  }

  const text = message.text || message.caption || "";

  // --- Process Admin Commands ---
  if (isAdmin && text) {
    const trimmed = text.trim();
    
    // Help Command
    if (trimmed === "راهنما" || trimmed === "/help") {
      const helpText = `<b>📚 راهنمای ربات مدیریت گروه زد‌لینک (Zedlink)</b>\n\n` +
        `<b>🔒 قفل‌ها (مخصوص مدیران):</b>\n` +
        `▫️ <code>قفل لینک</code> / <code>بازکردن لینک</code>\n` +
        `▫️ <code>قفل آیدی</code> / <code>بازکردن آیدی</code>\n` +
        `▫️ <code>قفل فوروارد</code> / <code>بازکردن فوروارد</code>\n` +
        `▫️ <code>قفل استیکر</code> / <code>بازکردن استیکر</code>\n` +
        `▫️ <code>قفل ویس</code> / <code>بازکردن ویس</code>\n` +
        `▫️ <code>قفل عکس</code> / <code>بازکردن عکس</code>\n` +
        `▫️ <code>قفل فیلم</code> / <code>بازکردن فیلم</code>\n` +
        `▫️ <code>قفل فحش</code> / <code>بازکردن فحش</code>\n` +
        `▫️ <code>قفل سرویس</code> / <code>بازکردن سرویس</code> (پاکسازی پیام ورود/خروج)\n` +
        `▫️ <code>قفل گروه</code> / <code>بازکردن گروه</code> (تعطیلی کامل گروه)\n\n` +
        `<b>🛠 دستورات مدیریتی:</b>\n` +
        `▫️ <code>تنظیمات</code> : نمایش وضعیت قفل‌های گروه\n` +
        `▫️ <code>سکوت</code> : خفه کردن کاربر (باید روی پیام او ریپلای کنید)\n` +
        `▫️ <code>لغو سکوت</code> : آزاد کردن کاربر (روی ریپلای)\n` +
        `▫️ <code>اخراج</code> : اخراج کاربر از گروه (روی ریپلای)\n` +
        `▫️ <code>ارتقا</code> : ادمین کردن کاربر در ربات (روی ریپلای)\n` +
        `▫️ <code>عزل</code> : لغو ادمینی ربات (روی ریپلای)\n` +
        `▫️ <code>ثبت خوش‌آمد [متن]</code> : تنظیم متن خوش‌آمدگویی\n` +
        `▫️ <code>حذف خوش‌آمد</code> : غیرفعال کردن خوش‌آمدگویی\n\n` +
        `<i>💡 در متن خوش‌آمدگویی می‌توانید از کلمات {name} و {username} و {id} و {title} استفاده کنید.</i>`;
      
      await apiCall("sendMessage", {
        chat_id: chatId,
        text: helpText,
        parse_mode: "HTML",
        reply_to_message_id: message.message_id
      }, token);
      return;
    }

    // Settings Command
    if (trimmed === "تنظیمات" || trimmed === "/settings") {
      const lockLink = await getSetting(chatId, "lock_link", "false", env) === "true" ? "✅ قفل" : "❌ باز";
      const lockUser = await getSetting(chatId, "lock_username", "false", env) === "true" ? "✅ قفل" : "❌ باز";
      const lockFwd = await getSetting(chatId, "lock_forward", "false", env) === "true" ? "✅ قفل" : "❌ باز";
      const lockStk = await getSetting(chatId, "lock_sticker", "false", env) === "true" ? "✅ قفل" : "❌ باز";
      const lockVoi = await getSetting(chatId, "lock_voice", "false", env) === "true" ? "✅ قفل" : "❌ باز";
      const lockPho = await getSetting(chatId, "lock_photo", "false", env) === "true" ? "✅ قفل" : "❌ باز";
      const lockVid = await getSetting(chatId, "lock_video", "false", env) === "true" ? "✅ قفل" : "❌ باز";
      const lockBad = await getSetting(chatId, "lock_badwords", "false", env) === "true" ? "✅ قفل" : "❌ باز";
      const lockSvc = await getSetting(chatId, "lock_service", "false", env) === "true" ? "✅ قفل" : "❌ باز";
      const lockAll = await getSetting(chatId, "lock_all", "false", env) === "true" ? "✅ قفل" : "❌ باز";
      const welcomeStatus = await getSetting(chatId, "welcome_text", "", env) ? "✅ فعال" : "❌ غیرفعال";

      const settingsText = `<b>🛠 تنظیمات گروه ${message.chat.title}</b>\n\n` +
        `▫️ قفل لینک: <b>${lockLink}</b>\n` +
        `▫️ قفل آیدی/منشن: <b>${lockUser}</b>\n` +
        `▫️ قفل فوروارد: <b>${lockFwd}</b>\n` +
        `▫️ قفل استیکر: <b>${lockStk}</b>\n` +
        `▫️ قفل ویس/صدا: <b>${lockVoi}</b>\n` +
        `▫️ قفل عکس: <b>${lockPho}</b>\n` +
        `▫️ قفل فیلم: <b>${lockVid}</b>\n` +
        `▫️ قفل کلمات/فحش: <b>${lockBad}</b>\n` +
        `▫️ قفل ورود و خروج: <b>${lockSvc}</b>\n` +
        `▫️ قفل کامل گروه: <b>${lockAll}</b>\n` +
        `▫️ خوش‌آمدگویی: <b>${welcomeStatus}</b>\n\n` +
        `📢 برای تغییر هر مورد از دستورات راهنما استفاده کنید.`;

      await apiCall("sendMessage", {
        chat_id: chatId,
        text: settingsText,
        parse_mode: "HTML",
        reply_to_message_id: message.message_id
      }, token);
      return;
    }

    // Toggle Locks (Persian & English commands)
    const toggles = {
      "قفل لینک": { key: "lock_link", value: "true", label: "قفل لینک فعال شد 🔗🔒" },
      "بازکردن لینک": { key: "lock_link", value: "false", label: "قفل لینک غیرفعال شد 🔗🔓" },
      "/lock_link": { key: "lock_link", value: "true", label: "قفل لینک فعال شد 🔗🔒" },
      "/unlock_link": { key: "lock_link", value: "false", label: "قفل لینک غیرفعال شد 🔗🔓" },

      "قفل آیدی": { key: "lock_username", value: "true", label: "قفل آیدی/منشن فعال شد 👤🔒" },
      "بازکردن آیدی": { key: "lock_username", value: "false", label: "قفل آیدی/منشن غیرفعال شد 👤🔓" },
      "قفل منشن": { key: "lock_username", value: "true", label: "قفل آیدی/منشن فعال شد 👤🔒" },
      "بازکردن منشن": { key: "lock_username", value: "false", label: "قفل آیدی/منشن غیرفعال شد 👤🔓" },
      "/lock_username": { key: "lock_username", value: "true", label: "قفل آیدی/منشن فعال شد 👤🔒" },
      "/unlock_username": { key: "lock_username", value: "false", label: "قفل آیدی/منشن غیرفعال شد 👤🔓" },

      "قفل فوروارد": { key: "lock_forward", value: "true", label: "قفل فوروارد فعال شد ⏩🔒" },
      "بازکردن فوروارد": { key: "lock_forward", value: "false", label: "قفل فوروارد غیرفعال شد ⏩🔓" },
      "/lock_forward": { key: "lock_forward", value: "true", label: "قفل فوروارد فعال شد ⏩🔒" },
      "/unlock_forward": { key: "lock_forward", value: "false", label: "قفل فوروارد غیرفعال شد ⏩🔓" },

      "قفل استیکر": { key: "lock_sticker", value: "true", label: "قفل استیکر فعال شد 🤡🔒" },
      "بازکردن استیکر": { key: "lock_sticker", value: "false", label: "قفل استیکر غیرفعال شد 🤡🔓" },
      "/lock_sticker": { key: "lock_sticker", value: "true", label: "قفل استیکر فعال شد 🤡🔒" },
      "/unlock_sticker": { key: "lock_sticker", value: "false", label: "قفل استیکر غیرفعال شد 🤡🔓" },

      "قفل ویس": { key: "lock_voice", value: "true", label: "قفل ویس/صدا فعال شد 🎙️🔒" },
      "بازکردن ویس": { key: "lock_voice", value: "false", label: "قفل ویس/صدا غیرفعال شد 🎙️🔓" },
      "/lock_voice": { key: "lock_voice", value: "true", label: "قفل ویس/صدا فعال شد 🎙️🔒" },
      "/unlock_voice": { key: "lock_voice", value: "false", label: "قفل ویس/صدا غیرفعال شد 🎙️🔓" },

      "قفل عکس": { key: "lock_photo", value: "true", label: "قفل عکس فعال شد 🖼️🔒" },
      "بازکردن عکس": { key: "lock_photo", value: "false", label: "قفل عکس غیرفعال شد 🖼️🔓" },
      "/lock_photo": { key: "lock_photo", value: "true", label: "قفل عکس فعال شد 🖼️🔒" },
      "/unlock_photo": { key: "lock_photo", value: "false", label: "قفل عکس غیرفعال شد 🖼️🔓" },

      "قفل فیلم": { key: "lock_video", value: "true", label: "قفل فیلم فعال شد 🎥🔒" },
      "بازکردن فیلم": { key: "lock_video", value: "false", label: "قفل فیلم غیرفعال شد 🎥🔓" },
      "/lock_video": { key: "lock_video", value: "true", label: "قفل فیلم فعال شد 🎥🔒" },
      "/unlock_video": { key: "lock_video", value: "false", label: "قفل فیلم غیرفعال شد 🎥🔓" },

      "قفل فحش": { key: "lock_badwords", value: "true", label: "قفل فحش و کلمات رکیک فعال شد 🤬🔒" },
      "بازکردن فحش": { key: "lock_badwords", value: "false", label: "قفل فحش و کلمات رکیک غیرفعال شد 🤬🔓" },
      "قفل کلمات": { key: "lock_badwords", value: "true", label: "قفل فحش و کلمات رکیک فعال شد 🤬🔒" },
      "بازکردن کلمات": { key: "lock_badwords", value: "false", label: "قفل فحش و کلمات رکیک غیرفعال شد 🤬🔓" },
      "/lock_badwords": { key: "lock_badwords", value: "true", label: "قفل فحش و کلمات رکیک فعال شد 🤬🔒" },
      "/unlock_badwords": { key: "lock_badwords", value: "false", label: "قفل فحش و کلمات رکیک غیرفعال شد 🤬🔓" },

      "قفل ورود": { key: "lock_service", value: "true", label: "قفل پیام سرویس (ورود/خروج) فعال شد 🚪🔒" },
      "بازکردن ورود": { key: "lock_service", value: "false", label: "قفل پیام سرویس (ورود/خروج) غیرفعال شد 🚪🔓" },
      "قفل سرویس": { key: "lock_service", value: "true", label: "قفل پیام سرویس (ورود/خروج) فعال شد 🚪🔒" },
      "بازکردن سرویس": { key: "lock_service", value: "false", label: "قفل پیام سرویس (ورود/خروج) غیرفعال شد 🚪🔓" },
      "/lock_service": { key: "lock_service", value: "true", label: "قفل پیام سرویس (ورود/خروج) فعال شد 🚪🔒" },
      "/unlock_service": { key: "lock_service", value: "false", label: "قفل پیام سرویس (ورود/خروج) غیرفعال شد 🚪🔓" },

      "قفل گروه": { key: "lock_all", value: "true", label: "گروه با موفقیت تعطیل شد! (سکوت همگانی) 🔇🔒" },
      "بازکردن گروه": { key: "lock_all", value: "false", label: "گروه با موفقیت باز شد. 🔊🔓" },
      "/lock_group": { key: "lock_all", value: "true", label: "گروه با موفقیت تعطیل شد! (سکوت همگانی) 🔇🔒" },
      "/unlock_group": { key: "lock_all", value: "false", label: "گروه با موفقیت باز شد. 🔊🔓" }
    };

    if (toggles[trimmed]) {
      const rule = toggles[trimmed];
      await setSetting(chatId, rule.key, rule.value, env);
      await apiCall("sendMessage", {
        chat_id: chatId,
        text: `<b>${rule.label}</b>`,
        parse_mode: "HTML",
        reply_to_message_id: message.message_id
      }, token);
      return;
    }

    // Set Welcome text
    if (trimmed.startsWith("ثبت خوش‌آمد") || trimmed.startsWith("/setwelcome")) {
      const welcomeParts = text.split(/ثبت خوش‌آمد|\/setwelcome/);
      const welcomeTxt = welcomeParts[1] ? welcomeParts[1].trim() : "";
      if (!welcomeTxt) {
        await apiCall("sendMessage", {
          chat_id: chatId,
          text: "⚠️ لطفاً متن خوش‌آمدگویی را بنویسید.\nمثال:\n<code>ثبت خوش‌آمد سلام {name} عزیز به گروه خوش آمدی 🌹</code>",
          parse_mode: "HTML",
          reply_to_message_id: message.message_id
        }, token);
        return;
      }
      await setSetting(chatId, "welcome_text", welcomeTxt, env);
      await apiCall("sendMessage", {
        chat_id: chatId,
        text: "✅ متن خوش‌آمدگویی جدید با موفقیت ذخیره شد.",
        reply_to_message_id: message.message_id
      }, token);
      return;
    }

    // Delete Welcome text
    if (trimmed === "حذف خوش‌آمد" || trimmed === "/delwelcome") {
      await setSetting(chatId, "welcome_text", "", env);
      await apiCall("sendMessage", {
        chat_id: chatId,
        text: "❌ پیام خوش‌آمدگویی با موفقیت غیرفعال و حذف شد.",
        reply_to_message_id: message.message_id
      }, token);
      return;
    }

    // Reply-based action commands
    if (message.reply_to_message) {
      const targetUserId = message.reply_to_message.from.id;
      const targetUserFirstname = message.reply_to_message.from.first_name;

      // Mute (سکوت)
      if (trimmed === "سکوت" || trimmed === "/mute") {
        const isTargetAdmin = await checkIsAdmin(chatId, targetUserId, token, env);
        if (isTargetAdmin) {
          await apiCall("sendMessage", { chat_id: chatId, text: "⚠️ ادمین را نمی‌توانید در حالت سکوت قرار دهید!", reply_to_message_id: message.message_id }, token);
          return;
        }

        const res = await apiCall("restrictChatMember", {
          chat_id: chatId,
          user_id: targetUserId,
          permissions: {
            can_send_messages: false,
            can_send_media_messages: false,
            can_send_polls: false,
            can_send_other_messages: false,
            can_add_web_page_previews: false
          }
        }, token);

        if (res.ok) {
          await apiCall("sendMessage", {
            chat_id: chatId,
            text: `👤 کاربر <b>${targetUserFirstname}</b> [${targetUserId}] با موفقیت در حالت سکوت قرار گرفت. 🔇`,
            parse_mode: "HTML",
            reply_to_message_id: message.reply_to_message.message_id
          }, token);
        } else {
          await apiCall("sendMessage", { chat_id: chatId, text: "❌ خطا در برقراری محدودیت سکوت برای کاربر! (احتمالاً دسترسی‌های ربات کافی نیست)", reply_to_message_id: message.message_id }, token);
        }
        return;
      }

      // Unmute (لغو سکوت)
      if (trimmed === "لغو سکوت" || trimmed === "/unmute") {
        const res = await apiCall("restrictChatMember", {
          chat_id: chatId,
          user_id: targetUserId,
          permissions: {
            can_send_messages: true,
            can_send_media_messages: true,
            can_send_polls: true,
            can_send_other_messages: true,
            can_add_web_page_previews: true
          }
        }, token);

        if (res.ok) {
          await apiCall("sendMessage", {
            chat_id: chatId,
            text: `👤 کاربر <b>${targetUserFirstname}</b> با موفقیت از حالت سکوت خارج شد. 🔊`,
            parse_mode: "HTML",
            reply_to_message_id: message.reply_to_message.message_id
          }, token);
        } else {
          await apiCall("sendMessage", { chat_id: chatId, text: "❌ خطایی رخ داد!", reply_to_message_id: message.message_id }, token);
        }
        return;
      }

      // Kick (اخراج)
      if (trimmed === "اخراج" || trimmed === "/kick") {
        const isTargetAdmin = await checkIsAdmin(chatId, targetUserId, token, env);
        if (isTargetAdmin) {
          await apiCall("sendMessage", { chat_id: chatId, text: "⚠️ ادمین را نمی‌توانید اخراج کنید!", reply_to_message_id: message.message_id }, token);
          return;
        }

        const res = await apiCall("banChatMember", { chat_id: chatId, user_id: targetUserId }, token);
        if (res.ok) {
          // Unban immediately so they can rejoin later if invited (standard 'kick' behavior)
          await apiCall("unbanChatMember", { chat_id: chatId, user_id: targetUserId, only_if_banned: true }, token);
          await apiCall("sendMessage", {
            chat_id: chatId,
            text: `👤 کاربر <b>${targetUserFirstname}</b> [${targetUserId}] با موفقیت از گروه اخراج شد. 🚪🚪`,
            parse_mode: "HTML",
            reply_to_message_id: message.reply_to_message.message_id
          }, token);
        } else {
          await apiCall("sendMessage", { chat_id: chatId, text: "❌ ادمین کردن یا اخراج کاربر با شکست مواجه شد! بررسی کنید ربات ادمین باشد.", reply_to_message_id: message.message_id }, token);
        }
        return;
      }

      // Promote (ارتقا ادمین ربات)
      if (trimmed === "ارتقا" || trimmed === "/promote") {
        await setSetting(chatId, `custom_admin_${targetUserId}`, "true", env);
        await apiCall("sendMessage", {
          chat_id: chatId,
          text: `👤 کاربر <b>${targetUserFirstname}</b> به لیست ادمین‌های ربات اضافه شد. ⭐️`,
          parse_mode: "HTML",
          reply_to_message_id: message.reply_to_message.message_id
        }, token);
        return;
      }

      // Demote (عزل ادمین ربات)
      if (trimmed === "عزل" || trimmed === "/demote") {
        await setSetting(chatId, `custom_admin_${targetUserId}`, "false", env);
        await apiCall("sendMessage", {
          chat_id: chatId,
          text: `👤 کاربر <b>${targetUserFirstname}</b> از لیست ادمین‌های ربات حذف شد.`,
          parse_mode: "HTML",
          reply_to_message_id: message.reply_to_message.message_id
        }, token);
        return;
      }
    }
  }

  // --- Process Regular Users Controls (Moderation engine) ---
  if (!isAdmin) {
    // 1. Group Complete Lock (قفل گروه)
    const lockAll = await getSetting(chatId, "lock_all", "false", env);
    if (lockAll === "true") {
      await apiCall("deleteMessage", { chat_id: chatId, message_id: message.message_id }, token);
      return;
    }

    // 2. Link lock check (قفل لینک)
    const lockLink = await getSetting(chatId, "lock_link", "false", env);
    if (lockLink === "true") {
      let isLink = false;
      // Check for link-type entities
      if (message.entities && message.entities.some(e => e.type === "url" || e.type === "text_link")) {
        isLink = true;
      }
      if (message.caption_entities && message.caption_entities.some(e => e.type === "url" || e.type === "text_link")) {
        isLink = true;
      }
      // String matching as fallback
      if (!isLink && text) {
        const linkRegex = /(https?:\/\/)?(www\.)?[a-zA-Z0-9-]+\.[a-zA-Z]{2,}(\/[a-zA-Z0-9-_./?%&=]*)?/i;
        const tgRegex = /t\.me\//i;
        if (linkRegex.test(text) || tgRegex.test(text)) {
          isLink = true;
        }
      }

      if (isLink) {
        await apiCall("deleteMessage", { chat_id: chatId, message_id: message.message_id }, token);
        return;
      }
    }

    // 3. Username/Mention Lock (قفل آیدی و منشن)
    const lockUser = await getSetting(chatId, "lock_username", "false", env);
    if (lockUser === "true") {
      let isMention = false;
      if (message.entities && message.entities.some(e => e.type === "mention")) {
        isMention = true;
      }
      if (message.caption_entities && message.caption_entities.some(e => e.type === "mention")) {
        isMention = true;
      }
      if (!isMention && text && text.includes("@")) {
        isMention = true;
      }

      if (isMention) {
        await apiCall("deleteMessage", { chat_id: chatId, message_id: message.message_id }, token);
        return;
      }
    }

    // 4. Forward Lock (قفل فوروارد)
    const lockFwd = await getSetting(chatId, "lock_forward", "false", env);
    if (lockFwd === "true") {
      if (message.forward_date || message.forward_from || message.forward_from_chat) {
        await apiCall("deleteMessage", { chat_id: chatId, message_id: message.message_id }, token);
        return;
      }
    }

    // 5. Sticker Lock (قفل استیکر)
    const lockStk = await getSetting(chatId, "lock_sticker", "false", env);
    if (lockStk === "true" && message.sticker) {
      await apiCall("deleteMessage", { chat_id: chatId, message_id: message.message_id }, token);
      return;
    }

    // 6. Voice Lock (قفل ویس و صدا)
    const lockVoi = await getSetting(chatId, "lock_voice", "false", env);
    if (lockVoi === "true" && (message.voice || message.audio)) {
      await apiCall("deleteMessage", { chat_id: chatId, message_id: message.message_id }, token);
      return;
    }

    // 7. Photo Lock (قفل عکس)
    const lockPho = await getSetting(chatId, "lock_photo", "false", env);
    if (lockPho === "true" && message.photo) {
      await apiCall("deleteMessage", { chat_id: chatId, message_id: message.message_id }, token);
      return;
    }

    // 8. Video Lock (قفل فیلم)
    const lockVid = await getSetting(chatId, "lock_video", "false", env);
    if (lockVid === "true" && (message.video || message.video_note)) {
      await apiCall("deleteMessage", { chat_id: chatId, message_id: message.message_id }, token);
      return;
    }

    // 9. Badwords Censorship Lock (قفل فحش و کلمات رکیک)
    const lockBad = await getSetting(chatId, "lock_badwords", "false", env);
    if (lockBad === "true" && text && hasBadWord(text)) {
      await apiCall("deleteMessage", { chat_id: chatId, message_id: message.message_id }, token);
      return;
    }
  }
}
