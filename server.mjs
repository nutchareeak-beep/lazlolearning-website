import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const dataDir = join(root, "data");
const reviewsFile = join(dataDir, "reviews.json");

const env = await loadEnv();
const port = Number(env.PORT || 4173);
const reviewChannelId = env.DISCORD_REVIEW_CHANNEL_ID || "1203963416369438722";
const serverId = env.DISCORD_SERVER_ID || "1202949030624235570";

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

await ensureStore();

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === "/api/reviews/public" && req.method === "GET") {
      const reviews = await readReviews();
      return json(res, {
        reviews: reviews
          .filter((review) => review.is_approved)
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
      });
    }

    if (url.pathname === "/api/market-quotes" && req.method === "GET") {
      const quotes = await getMarketQuotes();
      return json(res, { quotes, updated_at: new Date().toISOString() });
    }

    if (url.pathname === "/api/discord/member-count" && req.method === "GET") {
      const memberCount = await getDiscordMemberCount(env.DISCORD_BOT_TOKEN);
      return json(res, {
        member_count: memberCount,
        server_id: serverId,
        updated_at: new Date().toISOString(),
      });
    }

    if (url.pathname === "/api/admin/reviews" && req.method === "GET") {
      const reviews = await readReviews();
      return json(res, {
        reviews: reviews.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
      });
    }

    if (url.pathname === "/api/admin/reviews" && req.method === "POST") {
      const body = await readJson(req);
      const reviews = await readReviews();
      const review = normalizeReview({
        ...body,
        id: `manual_${Date.now()}`,
        discord_message_id: "",
        discord_user_id: "",
        is_approved: true,
        created_at: new Date().toISOString(),
      });
      reviews.unshift(review);
      await writeReviews(reviews);
      return json(res, { review });
    }

    const reviewMatch = url.pathname.match(/^\/api\/admin\/reviews\/([^/]+)$/);
    if (reviewMatch && req.method === "PATCH") {
      const id = decodeURIComponent(reviewMatch[1]);
      const body = await readJson(req);
      const reviews = await readReviews();
      const index = reviews.findIndex((review) => review.id === id);
      if (index === -1) return json(res, { error: "Review not found" }, 404);

      reviews[index] = normalizeReview({
        ...reviews[index],
        ...body,
        is_approved: Boolean(body.is_approved),
      });
      await writeReviews(reviews);
      return json(res, { review: reviews[index] });
    }

    if (url.pathname === "/api/admin/discord/sync" && req.method === "POST") {
      if (!env.DISCORD_BOT_TOKEN || env.DISCORD_BOT_TOKEN.includes("วาง_bot_token")) {
        return json(
          res,
          {
            error:
              "ยังไม่ได้ใส่ DISCORD_BOT_TOKEN ในไฟล์ .env จึงยังดึงรีวิวจาก Discord ไม่ได้",
          },
          400,
        );
      }

      const imported = await syncDiscordReviews(env.DISCORD_BOT_TOKEN);
      return json(res, {
        imported_count: imported.length,
        reviews: imported,
      });
    }

    return serveStatic(url.pathname, res);
  } catch (error) {
    console.error(error);
    return json(res, { error: error.message || "Server error" }, 500);
  }
}).listen(port, () => {
  console.log(`Lazlo Learning site running at http://127.0.0.1:${port}/index.html`);
  console.log(`Discord review channel: ${reviewChannelId}`);
});

async function loadEnv() {
  const envPath = join(root, ".env");
  const values = {};
  if (!existsSync(envPath)) return values;

  const content = await readFile(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const equalsIndex = trimmed.indexOf("=");
    if (equalsIndex === -1) continue;
    const key = trimmed.slice(0, equalsIndex).trim();
    const value = trimmed.slice(equalsIndex + 1).trim();
    values[key] = value.replace(/^["']|["']$/g, "");
  }
  return { ...values, ...process.env };
}

async function ensureStore() {
  await mkdir(dataDir, { recursive: true });
  if (!existsSync(reviewsFile)) {
    await writeReviews([]);
  }
}

async function readReviews() {
  await ensureStore();
  return JSON.parse(await readFile(reviewsFile, "utf8"));
}

async function writeReviews(reviews) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(reviewsFile, `${JSON.stringify(reviews, null, 2)}\n`);
}

function normalizeReview(review) {
  return {
    id: String(review.id || `review_${Date.now()}`),
    discord_message_id: String(review.discord_message_id || ""),
    discord_user_id: String(review.discord_user_id || ""),
    reviewer_name: String(review.reviewer_name || "Ninjamap Student").slice(0, 80),
    nickname: String(review.nickname || "Student").slice(0, 40),
    review_text: String(review.review_text || "").slice(0, 600),
    image_url: String(review.image_url || ""),
    result_label: String(review.result_label || "Student result").slice(0, 80),
    language: review.language === "en" ? "en" : "th",
    is_approved: Boolean(review.is_approved),
    created_at: review.created_at || new Date().toISOString(),
  };
}

async function syncDiscordReviews(token) {
  const response = await fetch(
    `https://discord.com/api/v10/channels/${reviewChannelId}/messages?limit=50`,
    {
      headers: {
        Authorization: `Bot ${token}`,
      },
    },
  );

  if (!response.ok) {
    const text = await response.text();
    if (response.status === 403 && text.includes("Missing Access")) {
      throw new Error(
        "Discord Missing Access: บอทยังมองไม่เห็นห้องรีวิว หรือยังไม่มีสิทธิ์ View Channel / Read Message History ใน channel นี้",
      );
    }
    throw new Error(`Discord sync failed (${response.status}): ${text}`);
  }

  const messages = await response.json();
  const reviews = await readReviews();
  const existingMessageIds = new Set(
    reviews.map((review) => review.discord_message_id).filter(Boolean),
  );

  const imported = [];
  for (const message of messages) {
    if (existingMessageIds.has(message.id)) continue;

    const reviewText = String(message.content || "").trim();
    const image = (message.attachments || []).find((attachment) =>
      String(attachment.content_type || "").startsWith("image/"),
    );

    if (!reviewText && !image) continue;

    const review = normalizeReview({
      id: `discord_${message.id}`,
      discord_message_id: message.id,
      discord_user_id: message.author?.id || "",
      reviewer_name: message.author?.global_name || message.author?.username || "Ninjamap Student",
      nickname: message.author?.username || "Student",
      review_text: reviewText || "Screenshot review imported from Discord.",
      image_url: image?.url || "",
      result_label: "รอตั้งผลลัพธ์",
      language: containsThai(reviewText) ? "th" : "en",
      is_approved: true,
      created_at: message.timestamp || new Date().toISOString(),
    });

    reviews.unshift(review);
    imported.push(review);
  }

  await writeReviews(reviews);
  return imported;
}

async function getMarketQuotes() {
  const symbols = [
    { id: "btc", label: "BTC", ticker: "BINANCE:BTCUSDT", decimals: 0 },
    { id: "eth", label: "ETH", ticker: "BINANCE:ETHUSDT", decimals: 0 },
    { id: "sp", label: "S&P", ticker: "SP:SPX", decimals: 0 },
    { id: "xau", label: "XAU/USD", ticker: "OANDA:XAUUSD", decimals: 2 },
  ];

  try {
    const response = await fetch("https://scanner.tradingview.com/global/scan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 LazloLearning/1.0",
      },
      body: JSON.stringify({
        symbols: { tickers: symbols.map((symbol) => symbol.ticker), query: { types: [] } },
        columns: ["close", "change", "change_abs"],
      }),
    });

    if (!response.ok) {
      throw new Error(`TradingView quotes failed (${response.status})`);
    }

    const payload = await response.json();
    const rows = new Map(
      (payload.data || []).map((row) => [row.s, row.d || []]),
    );

    return symbols.map((symbol) => {
      const row = rows.get(symbol.ticker) || [];
      const close = Number(row[0]);
      const changePercent = Number(row[1]);
      const changeAbs = Number(row[2]);
      if (!Number.isFinite(close)) throw new Error("TradingView quote missing close");

      return {
        ...symbol,
        price: close,
        change_percent: Number.isFinite(changePercent) ? changePercent : 0,
        change_abs: Number.isFinite(changeAbs) ? changeAbs : 0,
        direction: changePercent >= 0 ? "up" : "down",
        source: "TradingView",
      };
    });
  } catch (error) {
    return symbols.map((symbol, index) => ({
      ...symbol,
      price: [67420, 3512, 5241, 2338.4][index],
      change_percent: [0.42, 0.28, -0.16, 0.21][index],
      change_abs: [283.2, 9.8, -8.4, 4.9][index],
      direction: [0.42, 0.28, -0.16, 0.21][index] >= 0 ? "up" : "down",
      source: "Fallback",
    }));
  }
}

async function getDiscordMemberCount(token) {
  if (!token || token.includes("วาง_bot_token")) return null;

  try {
    const response = await fetch(
      `https://discord.com/api/v10/guilds/${serverId}?with_counts=true`,
      {
        headers: {
          Authorization: `Bot ${token}`,
        },
      },
    );

    if (!response.ok) return null;
    const guild = await response.json();
    return Number(guild.approximate_member_count || guild.member_count || 0) || null;
  } catch {
    return null;
  }
}

function containsThai(text) {
  return /[\u0E00-\u0E7F]/.test(text);
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function json(res, payload, status = 200) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

async function serveStatic(pathname, res) {
  const requested = pathname === "/" ? "/index.html" : pathname;
  const safePath = normalize(decodeURIComponent(requested)).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(root, safePath);

  if (!filePath.startsWith(root)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  if (!existsSync(filePath)) {
    res.writeHead(404);
    return res.end("Not found");
  }

  const ext = extname(filePath);
  res.writeHead(200, {
    "Content-Type": mimeTypes[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  });
  res.end(await readFile(filePath));
}
